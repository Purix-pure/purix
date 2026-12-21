// src/hooks/stop_guard.ts
//
// Session C2: an agent must not be able to end its turn while the last check failed, or while files changed after the last
// passing check. This file holds the whole rule; run.ts only calls it from the Stop event.
//
// Three parts:
//   1. STOP_SUPPORT: which agent's end-of-turn hook can refuse to let the turn end, and how we know.
//   2. decideStop(): a pure function. Events, the project's files and the guard's memory go in; a verdict comes out.
//   3. evaluateStop(): reads the store read-only, keeps the refusal counter in one small file, and returns the answer.
//
// What counts as "the last check" (read this before changing it):
//   The events since the last hand-off to the person (or, when there has been none, the last STOP_LOOKBACK_MS) are walked in order.
//   - A `verification_failure` marks the check as failed. A later `verification_pass` clears it (the repair loop passed).
//   - A `change_landed` of kind create, modify or ingest is a landed, checked change. Its receipt carries `covered_files`
//     (state/fresh.ts). The receipts of every such change in the window are joined (a later landing of the same path wins)
//     and tested with the one freshness definition.
//   - A pass that never landed (waiting for approval, or denied) changed no file, so it gives nothing to be stale about.
//   If nothing in the window is a check, the guard has nothing to say and allows without writing anything.
//
// Failure policy: the same as the rest of the Stop path. Any failure to read the store or the guard file is an ALLOW with a
// visible note (see run.ts), never a block, so a bug here cannot trap an agent. The counter below is the second safety: after
// `maxRefusals` identical refusals the guard stops refusing and hands the decision to the person.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { dataDrivenEnv } from "../platform/env.js";
import { writeFileAtomic } from "../platform/atomic_write.js";
import { resolveSharedStateDir } from "../state/git_common_dir.js";
import { checkFreshness, projectStateFromDisk, readCoveredFiles, type Fingerprints, type ProjectState } from "../state/fresh.js";
import { allowAnswer, type HookAgent, type HookAnswer } from "./protocol.js";

// ---------- 1. which agents can refuse the end of a turn ----------

export interface StopSupport {
  /** True only where the agent's own documentation says a hook can keep the turn going. Everything else is report-only. */
  canBlock: boolean;
  /** "confirmed": read in the agent's own documentation. "partly": documented in part, the rest not checked. "not checked": nothing read. */
  evidence: "confirmed" | "partly" | "not checked";
  /** True when `purix hooks install` writes a Stop (end-of-turn) hook for this agent today. Read from hooks/install.ts. */
  installed: boolean;
  /** One line: how the refusal is sent, or why none is. */
  how: string;
}

export const STOP_SUPPORT: Readonly<Record<HookAgent, StopSupport>> = {
  "claude-code": {
    canBlock: true, evidence: "confirmed", installed: true,
    how: "Stop hook; exit code 2 prevents Claude from stopping and sends stderr back to it (code.claude.com/docs/en/hooks, 'Exit code 2 behavior per event'). Claude Code also sets stop_hook_active when it is already continuing.",
  },
  codex: {
    canBlock: true, evidence: "partly", installed: true,
    how: "Stop hook; a {\"decision\":\"block\",\"reason\":...} answer continues the turn (OpenAI Codex hooks documentation, read through search results, and an openai/codex issue that reports a blocking Stop hook looping). Exit code 2 on Stop is what the existing drift check already sends; not checked against the Codex documentation. Both are sent.",
  },
  cursor: {
    canBlock: false, evidence: "not checked", installed: false,
    how: "Purix installs no end-of-turn hook for Cursor (hooks/install.ts lists preToolUse and beforeShellExecution only). Cursor's own stop hook was not read.",
  },
  gemini: {
    canBlock: false, evidence: "not checked", installed: false,
    how: "Purix installs only BeforeTool for Gemini CLI. Whether an after-agent hook can force a retry was not read in Gemini CLI's documentation.",
  },
  antigravity: {
    canBlock: false, evidence: "not checked", installed: false,
    how: "Purix installs only PreToolUse for Antigravity. Its end-of-turn behaviour was not read.",
  },
  opencode: {
    canBlock: false, evidence: "not checked", installed: false,
    how: "The Purix plugin hooks tool.execute.before only. OpenCode's plugin events for the end of a turn were not read.",
  },
};

export function canBlockAtStop(agent: HookAgent): boolean {
  return STOP_SUPPORT[agent].canBlock;
}

export const REPORT_ONLY_PREFIX = "Purix: cannot block on this agent, reported only.";

// ---------- 2. the decision ----------

/** How many identical refusals in a row before the guard hands the decision to the person. PROVISIONAL: the plan's suggestion, not a measurement. */
export const DEFAULT_MAX_STOP_REFUSALS = 3;
/** The first time (no earlier allowed stop on record) only events this recent are looked at, so an old receipt cannot block a new session. PROVISIONAL: my choice. */
export const STOP_LOOKBACK_MS = 6 * 60 * 60 * 1000;

/** `PURIX_STOP_MAX_REFUSALS`, a whole number from 1 to 20; anything else gives the default. */
export function maxStopRefusals(): number {
  const raw = dataDrivenEnv("PURIX_STOP_MAX_REFUSALS");
  const n = raw === undefined || raw.trim() === "" ? NaN : Number(raw.trim());
  return Number.isInteger(n) && n >= 1 && n <= 20 ? n : DEFAULT_MAX_STOP_REFUSALS;
}

export interface StopEvent {
  kind: "verification_pass" | "verification_failure" | "change_landed";
  timestamp: string;
  componentId: string | null;
  detail: Record<string, unknown>;
}

export interface StopGuardState {
  /** Refusals in a row for the same reason. */
  refusals: number;
  /** When the guard last handed a refusal to the person and let the turn end. Events at or before this time are settled. A clean allow does not move it. */
  allowedAt: string | null;
  /** The reason of the last refusal, so a different problem starts a fresh count. */
  lastKey: string | null;
}

export const EMPTY_GUARD: StopGuardState = { refusals: 0, allowedAt: null, lastKey: null };

export type StopWhy = "check-failed" | "changed" | "missing" | "no-fingerprint";

export interface StopDecision {
  action: "allow" | "refuse" | "handoff";
  why?: StopWhy;
  files?: string[];
  /** For "refuse": addressed to the agent. For "handoff": addressed to the person. */
  message?: string;
  /** What to write back to the guard file; null means write nothing. */
  next: StopGuardState | null;
}

export interface DecideInput {
  events: readonly StopEvent[];
  state: ProjectState;
  guard: StopGuardState;
  now: Date;
  maxRefusals: number;
}

const CHECKED_KINDS = new Set(["create", "modify", "ingest"]);

function plainStage(detail: Record<string, unknown>): string {
  const s = detail["stage"];
  return typeof s === "string" && /^[a-z0-9_]{1,40}$/.test(s) ? ` (stage: ${s})` : "";
}

function shortList(files: string[]): string {
  const shown = files.slice(0, 3).join(", ");
  return files.length > 3 ? `${shown} and ${files.length - 3} more` : shown;
}

function refusalText(why: StopWhy, files: string[], stage: string): string {
  switch (why) {
    case "check-failed":
      return `the last Purix check on this project failed${stage}, so this work is not finished. Fix what failed and run the check again, or tell the person that it still fails.`;
    case "changed":
      return `${files.length === 1 ? "a file" : `${files.length} files`} changed after the last passing check (${shortList(files)}), so that pass no longer describes the project. Run the check again before finishing.`;
    case "missing":
      return `a file the last passing check covered is gone or cannot be read (${shortList(files)}), so that pass no longer describes the project. Run the check again before finishing.`;
    case "no-fingerprint":
      return "the last passing check has no file fingerprint, so Purix cannot tell whether files changed since. Run the check again before finishing.";
  }
}

export function decideStop(input: DecideInput): StopDecision {
  const { guard, now, maxRefusals } = input;
  const since = guard.allowedAt ?? new Date(now.getTime() - STOP_LOOKBACK_MS).toISOString();
  const window = input.events.filter((e) => e.timestamp > since && (e.kind !== "change_landed" || (typeof e.detail["kind"] === "string" && CHECKED_KINDS.has(e.detail["kind"] as string))));
  if (window.length === 0) return { action: "allow", next: null };

  let failed: StopEvent | null = null;
  let landed = false;
  const covered: Fingerprints = {};
  const unknown = new Set<string>();
  for (const e of window) {
    if (e.kind === "verification_failure") failed = e;
    else if (e.kind === "verification_pass") failed = null;
    else {
      landed = true;
      const fp = readCoveredFiles({ covered_files: e.detail["covered_files"] });
      const key = e.componentId ?? "?";
      if (fp === null) unknown.add(key);
      else {
        unknown.delete(key);
        Object.assign(covered, fp);
      }
    }
  }

  let why: StopWhy | null = null;
  let files: string[] = [];
  let stage = "";
  if (failed) {
    why = "check-failed";
    stage = plainStage(failed.detail);
  } else if (landed) {
    if (unknown.size > 0) why = "no-fingerprint";
    else {
      const v = checkFreshness({ covered_files: covered }, input.state);
      if (!v.fresh) {
        why = v.reason;
        if (v.reason !== "no-fingerprint") files = v.files;
      }
    }
  }

  const stamp = now.toISOString();
  // A clean allow does NOT settle the receipts it judged: a file edited after this stop must still make the next stop refuse. Only a
  // hand-off (below) settles events. The counter resets, so a later problem starts at one.
  if (why === null) return { action: "allow", next: guard.refusals === 0 && guard.lastKey === null ? null : { refusals: 0, allowedAt: guard.allowedAt, lastKey: null } };

  const key = `${why}|${files.join(",")}`;
  const count = guard.lastKey === key ? guard.refusals : 0;
  if (count >= maxRefusals) {
    return {
      action: "handoff", why, files,
      message: `Purix stopped this agent from finishing ${maxRefusals} times in a row for the same reason and is now letting it end. The decision is yours: ${refusalText(why, files, stage)} \`purix check\` shows the current state.`,
      next: { refusals: 0, allowedAt: stamp, lastKey: null },
    };
  }
  return {
    action: "refuse", why, files,
    message: `Purix is not letting this turn end (${count + 1} of ${maxRefusals}): ${refusalText(why, files, stage)}`,
    next: { refusals: count + 1, allowedAt: guard.allowedAt, lastKey: key },
  };
}

// ---------- 3. reading the store, keeping the counter, answering ----------

const GUARD_FILE = "stop_guard.json";

function guardPath(root: string): string {
  return join(resolveSharedStateDir(root), GUARD_FILE);
}

/** Never throws: an unreadable or odd file is an empty guard (the safe side: the next refusal count starts at zero). */
export function readStopGuard(root: string): StopGuardState {
  try {
    const raw = JSON.parse(readFileSync(guardPath(root), "utf8")) as Record<string, unknown>;
    const refusals = typeof raw["refusals"] === "number" && Number.isInteger(raw["refusals"]) && raw["refusals"] >= 0 ? raw["refusals"] : 0;
    const allowedAt = typeof raw["allowedAt"] === "string" ? raw["allowedAt"] : null;
    const lastKey = typeof raw["lastKey"] === "string" ? raw["lastKey"] : null;
    return { refusals, allowedAt, lastKey };
  } catch {
    return { ...EMPTY_GUARD };
  }
}

function writeStopGuard(root: string, g: StopGuardState): void {
  try {
    writeFileAtomic(guardPath(root), JSON.stringify(g) + "\n");
  } catch {
    /* the counter is a safety, not a record: a failed write means the next Stop counts from the file as it was */
  }
}

/** Read-only, like the rest of the hook: no table is created, nothing is migrated. A store without an events table has no events. */
export function readStopEvents(root: string, sinceIso: string): StopEvent[] {
  const dbPath = join(resolveSharedStateDir(root), "manifest.db");
  if (!existsSync(dbPath)) return [];
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    let rows: { timestamp: string; kind: string; component_id: string | null; detail: string }[] = [];
    try {
      rows = db
        .prepare("SELECT timestamp, kind, component_id, detail FROM events WHERE kind IN ('verification_pass', 'verification_failure', 'change_landed') AND timestamp > ? ORDER BY timestamp ASC, rowid ASC")
        .all(sinceIso) as typeof rows;
    } catch (err) {
      if (!(err instanceof Error && /no such table/i.test(err.message))) throw err;
    }
    return rows.map((r) => {
      let detail: Record<string, unknown> = {};
      try { detail = JSON.parse(r.detail) as Record<string, unknown>; } catch { /* unreadable detail counts as no detail */ }
      return { kind: r.kind as StopEvent["kind"], timestamp: r.timestamp, componentId: r.component_id, detail };
    });
  } finally {
    try { db?.close(); } catch { /* best-effort */ }
  }
}

export interface StopOutcome {
  decision: StopDecision;
  /** The hook answer, or null when the guard has nothing to say and the caller carries on with its other checks. */
  answer: HookAnswer | null;
  /** Set when the guard let the turn end after refusing, so the caller can attach it to whatever answer it gives next. */
  handoffNote: string | null;
}

/** The refusal in the form each agent understands. Only agents with canBlock reach this. */
function refusalAnswer(agent: HookAgent, message: string): HookAnswer {
  if (agent === "codex") {
    // Both forms: the documented JSON block, and exit 2 with stderr (what the existing drift check sends on Codex).
    return { exitCode: 2, stdout: JSON.stringify({ decision: "block", reason: message }), stderr: message };
  }
  return { exitCode: 2, stdout: "", stderr: message };
}

export function evaluateStop(agent: HookAgent, root: string, now: Date = new Date()): StopOutcome {
  const guard = readStopGuard(root);
  const since = guard.allowedAt ?? new Date(now.getTime() - STOP_LOOKBACK_MS).toISOString();
  const events = readStopEvents(root, since);
  const blocks = canBlockAtStop(agent);
  // A report-only agent never blocked anything, so another agent's refusal count must not turn its report into a hand-off.
  const decision = decideStop({ events, state: projectStateFromDisk(root), guard: blocks ? guard : { ...guard, refusals: 0, lastKey: null }, now, maxRefusals: maxStopRefusals() });

  if (!blocks) {
    // Report only: say so plainly, and do not touch the counter or the guard file, because nothing was blocked.
    if (decision.action === "allow") return { decision, answer: null, handoffNote: null };
    const note = `${REPORT_ONLY_PREFIX} ${decision.message!.replace(/^Purix is not letting this turn end \(\d+ of \d+\): /, "")}`;
    return { decision, answer: { ...allowAnswer(agent), stderr: note }, handoffNote: null };
  }

  if (decision.next) writeStopGuard(root, decision.next);
  if (decision.action === "refuse") return { decision, answer: refusalAnswer(agent, decision.message!), handoffNote: null };
  if (decision.action === "handoff") return { decision, answer: null, handoffNote: decision.message! };
  return { decision, answer: null, handoffNote: null };
}

/** Adds the hand-off note to an allow answer so the person sees it: stderr, and the universal systemMessage field where the agent reads one. */
export function withHandoffNote(agent: HookAgent, answer: HookAnswer, note: string): HookAnswer {
  const stderr = answer.stderr ? `${answer.stderr}\n${note}` : note;
  if (agent === "claude-code" || agent === "codex") {
    if (answer.stdout === "") return { ...answer, stdout: JSON.stringify({ systemMessage: note }), stderr };
  }
  return { ...answer, stderr };
}
