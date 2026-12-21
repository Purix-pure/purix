// src/hooks/stop_guard.test.ts
//
// Session C2. Three layers: the one freshness definition (state/fresh.ts), the pure stop decision, and the real Stop hook against a
// REAL store in a real temp project (no mocks of the store, the events or the filesystem), the same way run.test.ts does it.
import { describe, test, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync, existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COVERED_FILES_FIELD, checkFreshness, fingerprintText, isFresh, projectStateFromDisk, type ProjectState } from "../state/fresh";
import { resolveSharedStateDir } from "../state/git_common_dir";
import { DEFAULT_MAX_STOP_REFUSALS, EMPTY_GUARD, readStopGuard, REPORT_ONLY_PREFIX, STOP_SUPPORT, canBlockAtStop, decideStop, maxStopRefusals, type StopEvent, type StopGuardState } from "./stop_guard";
import { HOOK_AGENTS } from "./protocol";
import { runHook } from "./run";
import { writeManifest, closeDb } from "../manifest/store";
import { recordEvent } from "../manifest/events";
import { recordLandedChange } from "../state/landed_change";
import { computeSyncHash } from "../state/hash";
import { safeRmSync } from "../platform/fs_retry";
import type { ManifestEntry } from "../manifest/schema";

// ---------- the one definition of fresh ----------

const memState = (files: Record<string, string>): ProjectState => ({ readFile: (p) => (p in files ? files[p]! : null) });
const receiptOf = (files: Record<string, string>) => ({ [COVERED_FILES_FIELD]: Object.fromEntries(Object.entries(files).map(([p, t]) => [p, fingerprintText(t)])) });

describe("fresh: one definition of a fresh receipt", () => {
  test("fresh only when every covered file still has the recorded fingerprint", () => {
    const r = receiptOf({ "src/a.ts": "a\n", "src/b.ts": "b\n" });
    expect(isFresh(r, memState({ "src/a.ts": "a\n", "src/b.ts": "b\n" }))).toBe(true);
    expect(isFresh(r, memState({ "src/a.ts": "a\n", "src/b.ts": "b changed\n" }))).toBe(false);
    const v = checkFreshness(r, memState({ "src/a.ts": "a\n", "src/b.ts": "b changed\n" }));
    expect(v).toEqual({ fresh: false, reason: "changed", files: ["src/b.ts"] });
  });
  test("a file that is gone is not fresh, and the reason says missing", () => {
    const r = receiptOf({ "src/a.ts": "a\n" });
    expect(checkFreshness(r, memState({}))).toEqual({ fresh: false, reason: "missing", files: ["src/a.ts"] });
  });
  test("a receipt WITHOUT the field is not fresh and is not an error", () => {
    for (const r of [{}, { covered_files: undefined }, { covered_files: {} }, { covered_files: null }, { covered_files: "x" }, { covered_files: [] }, { covered_files: { "a.ts": 5 } }, null, undefined]) {
      expect(() => checkFreshness(r as never, memState({ "a.ts": "x" }))).not.toThrow();
      expect(checkFreshness(r as never, memState({ "a.ts": "x" }))).toEqual({ fresh: false, reason: "no-fingerprint" });
    }
  });
  test("CRLF versus LF is the same file; a real edit is not", () => {
    const r = receiptOf({ "a.ts": "one\ntwo\n" });
    expect(isFresh(r, memState({ "a.ts": "one\r\ntwo\r\n" }))).toBe(true);
    expect(isFresh(r, memState({ "a.ts": "one\ntwo \n" }))).toBe(false);
  });
  test("from disk, a path that leaves the project reads as missing", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "purix-fresh-")));
    try {
      writeFileSync(join(root, "in.txt"), "x");
      writeFileSync(join(root, "..", `purix-outside-${process.pid}.txt`), "x");
      const st = projectStateFromDisk(root);
      expect(st.readFile("in.txt")).toBe("x");
      expect(st.readFile(`../purix-outside-${process.pid}.txt`)).toBeNull();
      expect(st.readFile("/etc/hostname")).toBeNull();
      expect(st.readFile(".")).toBeNull();
    } finally {
      safeRmSync(root);
      safeRmSync(join(root, "..", `purix-outside-${process.pid}.txt`));
    }
  });
});

// ---------- the pure decision ----------

const T0 = new Date("2026-12-20T10:00:00.000Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000).toISOString();
const landed = (min: number, files: Record<string, string>, comp = "alpha", kind = "modify"): StopEvent => ({ kind: "change_landed", timestamp: at(min), componentId: comp, detail: { kind, ...receiptOf(files) } });
const failure = (min: number): StopEvent => ({ kind: "verification_failure", timestamp: at(min), componentId: "alpha", detail: { stage: "direct_patch", reason: "1 test failed" } });
const pass = (min: number): StopEvent => ({ kind: "verification_pass", timestamp: at(min), componentId: "alpha", detail: { stage: "direct_patch" } });
const decide = (events: StopEvent[], files: Record<string, string>, guard: StopGuardState = EMPTY_GUARD, max = 3, nowMin = 30) =>
  decideStop({ events, state: memState(files), guard, now: new Date(T0.getTime() + nowMin * 60_000), maxRefusals: max });

describe("stop decision", () => {
  test("a failing check refuses, in plain words, and counts the refusal", () => {
    const d = decide([failure(1)], { "a.ts": "x" });
    expect(d.action).toBe("refuse");
    expect(d.why).toBe("check-failed");
    expect(d.message).toContain("last Purix check");
    expect(d.message).toContain("failed");
    expect(d.message).toContain("1 of 3");
    expect(d.next?.refusals).toBe(1);
  });
  test("a passing, fresh check allows, and does NOT settle the receipt: a later edit must still be caught", () => {
    const events = [pass(1), landed(2, { "a.ts": "x" })];
    const d = decide(events, { "a.ts": "x" });
    expect(d.action).toBe("allow");
    expect(d.next).toBeNull(); // nothing to remember
    expect(decide(events, { "a.ts": "x, then edited" }, EMPTY_GUARD).action).toBe("refuse");
  });
  test("a clean allow resets the refusal count but keeps the settled time", () => {
    const g: StopGuardState = { refusals: 2, allowedAt: at(0), lastKey: "changed|a.ts" };
    expect(decide([pass(1), landed(2, { "a.ts": "x" })], { "a.ts": "x" }, g).next).toEqual({ refusals: 0, allowedAt: at(0), lastKey: null });
  });
  test("a file edited after the pass refuses again, and names the file", () => {
    const events = [pass(1), landed(2, { "a.ts": "x" })];
    expect(decide(events, { "a.ts": "x" }).action).toBe("allow");
    const d = decide(events, { "a.ts": "x edited later" });
    expect(d.action).toBe("refuse");
    expect(d.why).toBe("changed");
    expect(d.files).toEqual(["a.ts"]);
    expect(d.message).toContain("a.ts");
  });
  test("a failure followed by a pass is cleared; a pass followed by a failure is not", () => {
    expect(decide([failure(1), pass(2)], {}).action).toBe("allow");
    expect(decide([pass(1), failure(2)], {}).action).toBe("refuse");
  });
  test("a receipt without the new field is treated as not fresh, not as an error", () => {
    const old: StopEvent = { kind: "change_landed", timestamp: at(2), componentId: "alpha", detail: { kind: "modify", schema: 1 } };
    const d = decide([pass(1), old], { "a.ts": "x" });
    expect(d.action).toBe("refuse");
    expect(d.why).toBe("no-fingerprint");
  });
  test("a later landing of the same component with a fingerprint replaces an older one without", () => {
    const old: StopEvent = { kind: "change_landed", timestamp: at(2), componentId: "alpha", detail: { kind: "modify" } };
    expect(decide([old, landed(3, { "a.ts": "x" })], { "a.ts": "x" }).action).toBe("allow");
  });
  test("receipts of several landed changes are joined; the later one wins for a shared path", () => {
    const events = [landed(1, { "a.ts": "v1", "b.ts": "b" }, "alpha"), landed(2, { "a.ts": "v2" }, "beta")];
    expect(decide(events, { "a.ts": "v2", "b.ts": "b" }).action).toBe("allow");
    expect(decide(events, { "a.ts": "v1", "b.ts": "b" }).action).toBe("refuse");
  });
  test("adopt, delete and accepted drift are not checked changes: they never make a turn stale", () => {
    expect(decide([landed(1, { "a.ts": "x" }, "alpha", "adopt")], { "a.ts": "other" }).action).toBe("allow");
    expect(decide([landed(1, { "a.ts": "x" }, "alpha", "accept_drift")], { "a.ts": "other" }).action).toBe("allow");
  });
  test("a pass that never landed changed no file, so there is nothing stale", () => {
    expect(decide([pass(1)], { "a.ts": "whatever" })).toEqual({ action: "allow", next: null });
  });
  test("nothing to judge: allow and write nothing", () => {
    expect(decide([], {})).toEqual({ action: "allow", next: null });
  });
  test("events at or before the last allowed stop are settled", () => {
    const guard: StopGuardState = { refusals: 0, allowedAt: at(5), lastKey: null };
    expect(decide([failure(1), failure(5)], {}, guard).action).toBe("allow");
    expect(decide([failure(1), failure(6)], {}, guard).action).toBe("refuse");
  });
  test("with no earlier stop on record, an old receipt cannot block a new session", () => {
    const longAgo: StopEvent = { kind: "change_landed", timestamp: new Date(T0.getTime() - 7 * 3600_000).toISOString(), componentId: "alpha", detail: { kind: "modify" } };
    expect(decide([longAgo], {}).action).toBe("allow");
  });

  test("the limit: the same refusal three times in a row, then the decision goes to the person", () => {
    const events = [failure(1)];
    let guard: StopGuardState = EMPTY_GUARD;
    const seen: string[] = [];
    for (let i = 0; i < 5; i++) {
      const d = decide(events, {}, guard, 3);
      seen.push(d.action);
      if (d.next) guard = d.next;
    }
    expect(seen).toEqual(["refuse", "refuse", "refuse", "handoff", "allow"]);
    const hand = decide(events, {}, { refusals: 3, allowedAt: null, lastKey: "check-failed|" }, 3);
    expect(hand.action).toBe("handoff");
    expect(hand.message).toContain("3 times");
    expect(hand.message).toContain("The decision is yours");
    expect(hand.next).toEqual({ refusals: 0, allowedAt: at(30), lastKey: null });
  });
  test("a different problem starts a fresh count", () => {
    const first = decide([failure(1)], {}, EMPTY_GUARD);
    const second = decide([failure(1), pass(2), landed(3, { "a.ts": "x" })], { "a.ts": "edited" }, { ...first.next! });
    expect(second.action).toBe("refuse");
    expect(second.next?.refusals).toBe(1);
  });
  test("the limit is configurable and a bad value falls back to the default", () => {
    const keep = process.env["PURIX_STOP_MAX_REFUSALS"];
    try {
      process.env["PURIX_STOP_MAX_REFUSALS"] = "5";
      expect(maxStopRefusals()).toBe(5);
      for (const bad of ["0", "-1", "abc", "2.5", "99", ""]) {
        process.env["PURIX_STOP_MAX_REFUSALS"] = bad;
        expect(maxStopRefusals()).toBe(DEFAULT_MAX_STOP_REFUSALS);
      }
      delete process.env["PURIX_STOP_MAX_REFUSALS"];
      expect(maxStopRefusals()).toBe(3);
    } finally {
      if (keep === undefined) delete process.env["PURIX_STOP_MAX_REFUSALS"];
      else process.env["PURIX_STOP_MAX_REFUSALS"] = keep;
    }
  });
});

describe("which agents can refuse the end of a turn", () => {
  test("every agent has a row; only the two with an installed Stop hook can block; nothing unchecked claims to block", () => {
    expect([...HOOK_AGENTS].sort()).toEqual(Object.keys(STOP_SUPPORT).sort());
    for (const a of HOOK_AGENTS) {
      const s = STOP_SUPPORT[a];
      if (s.canBlock) expect(s.evidence).not.toBe("not checked");
      if (s.evidence === "not checked") expect(s.canBlock).toBe(false);
    }
    expect(HOOK_AGENTS.filter(canBlockAtStop).sort()).toEqual(["claude-code", "codex"]);
  });
});

// ---------- the real Stop hook, a real store, a real project ----------

function entry(id: string, files: string[]): ManifestEntry {
  return {
    component_id: id, component_type: "module", current_version: 1, schema_version: 4,
    parts: { tools: [], config: {} }, files, depends_on: [], depended_on_by: [], version_history: [],
    verification_status: "pass", last_synced_hash: "h",
  } as unknown as ManifestEntry;
}
const sleep = (ms: number) => { const end = Date.now() + ms; while (Date.now() < end) { /* a few ms so two events never share a timestamp */ } };

describe("Stop hook: real store", () => {
  let root: string;
  let prevCwd: string;
  const stop = (agent: "claude-code" | "codex" | "cursor" = "claude-code", active = false) => runHook(agent, "stop", JSON.stringify({ cwd: root, stop_hook_active: active }));
  const aFile = () => join(root, "src", "a.ts");
  /** Lands a change the way the product does: the file is written, the manifest is current, then recordLandedChange closes the record. */
  function landA(content: string): void {
    writeFileSync(aFile(), content);
    const e = entry("alpha", ["src/a.ts"]);
    e.last_synced_hash = computeSyncHash([{ path: "src/a.ts", content }]);
    writeManifest(e);
    recordEvent("verification_pass", { component_id: "alpha", operation: "update_prompt_text", detail: { stage: "direct_patch" } });
    sleep(3);
    recordLandedChange({ kind: "modify", component_id: "alpha", version: 2, operation: "update_prompt_text", source: "claude-code" }, root);
    sleep(3);
  }

  beforeEach(() => {
    prevCwd = process.cwd();
    root = realpathSync(mkdtempSync(join(tmpdir(), "purix-stop-")));
    mkdirSync(join(root, "src"));
    process.chdir(root);
    writeFileSync(aFile(), "export const a = 1;\n");
    const e = entry("alpha", ["src/a.ts"]);
    e.last_synced_hash = computeSyncHash([{ path: "src/a.ts", content: "export const a = 1;\n" }]);
    writeManifest(e);
    closeDb();
  });
  afterEach(() => {
    closeDb();
    process.chdir(prevCwd);
    safeRmSync(root);
  });

  test("landing a change records the fingerprint of the covered files in the receipt", () => {
    landA("export const a = 2;\n");
    closeDb();
    const db = new DatabaseSync(join(resolveSharedStateDir(root), "manifest.db"), { readOnly: true });
    const rows = db.prepare("SELECT detail FROM events WHERE kind = 'change_landed'").all() as { detail: string }[];
    db.close();
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]!.detail)[COVERED_FILES_FIELD]).toEqual({ "src/a.ts": fingerprintText("export const a = 2;\n") });
  });

  test("a project with a store and no checks: a silent allow, and no guard file is written", () => {
    expect(stop()).toEqual({ exitCode: 0, stdout: "", stderr: "" });
    expect(existsSync(join(resolveSharedStateDir(root), "stop_guard.json"))).toBe(false);
  });

  test("a passing, fresh check allows", () => {
    landA("export const a = 2;\n");
    expect(stop()).toEqual({ exitCode: 0, stdout: "", stderr: "" });
  });

  test("a failing check refuses (exit 2), even when the agent says it is already continuing", () => {
    landA("export const a = 2;\n");
    closeDb();
    recordEvent("verification_failure", { component_id: "alpha", operation: "update_prompt_text", detail: { stage: "direct_patch", reason: "1 test failed" } });
    const first = stop("claude-code", false);
    expect(first.exitCode).toBe(2);
    expect(first.stderr).toContain("last Purix check");
    expect(first.stderr).toContain("failed");
    expect(first.stderr).not.toMatch(/No such file|can't open/i); // Claude Code would read that as a missing script and let the turn end
    const again = stop("claude-code", true);
    expect(again.exitCode).toBe(2);
    expect(again.stderr).toContain("2 of 3");
  });

  test("editing a file after the pass refuses again; running the check again clears it", () => {
    landA("export const a = 2;\n");
    expect(stop().exitCode).toBe(0);
    writeFileSync(aFile(), "export const a = 3; // changed behind Purix's back\n");
    const r = stop();
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain("src/a.ts");
    expect(r.stderr).toContain("changed after the last passing check");
    // The agent runs the change through Purix again: the new landing has a new fingerprint.
    landA("export const a = 3; // changed behind Purix's back\n");
    expect(stop().exitCode).toBe(0);
  });

  test("the limit stops the loop: three refusals, then the turn ends and the person is told", () => {
    landA("export const a = 2;\n");
    closeDb();
    recordEvent("verification_failure", { component_id: "alpha", detail: { stage: "direct_patch", reason: "x" } });
    const codes = [stop().exitCode, stop().exitCode, stop().exitCode];
    expect(codes).toEqual([2, 2, 2]);
    const fourth = stop();
    expect(fourth.exitCode).toBe(0);
    expect(fourth.stderr).toContain("3 times");
    expect(fourth.stderr).toContain("The decision is yours");
    expect(JSON.parse(fourth.stdout).systemMessage).toContain("The decision is yours"); // the field Claude Code shows the person
    // The failure is now settled for this stop; the next turn starts clean.
    expect(stop()).toEqual({ exitCode: 0, stdout: "", stderr: "" });
    expect(readStopGuard(root).refusals).toBe(0);
  });

  test("Codex gets the documented JSON block as well as exit 2", () => {
    landA("export const a = 2;\n");
    closeDb();
    recordEvent("verification_failure", { component_id: "alpha", detail: { stage: "direct_patch", reason: "x" } });
    const r = stop("codex");
    expect(r.exitCode).toBe(2);
    expect(JSON.parse(r.stdout).decision).toBe("block");
    expect(JSON.parse(r.stdout).reason).toBe(r.stderr);
  });

  test("an agent that cannot block is told so plainly, is not refused, and its report does not move the counter", () => {
    landA("export const a = 2;\n");
    closeDb();
    recordEvent("verification_failure", { component_id: "alpha", detail: { stage: "direct_patch", reason: "x" } });
    for (let i = 0; i < 5; i++) {
      const r = stop("cursor");
      expect(r.exitCode).toBe(0);
      expect(r.stderr.startsWith(REPORT_ONLY_PREFIX)).toBe(true);
      expect(r.stderr).toContain("cannot block on this agent, reported only");
      expect(r.stderr).not.toContain("hand"); // never a hand-off for an agent that was never blocked
    }
    expect(stop("claude-code").stderr).toContain("1 of 3"); // Claude's own count starts at one, untouched by Cursor's reports
  });

  test("a receipt written before this field existed refuses as 'no fingerprint', and does not crash", () => {
    writeFileSync(aFile(), "export const a = 2;\n");
    const e = entry("alpha", ["src/a.ts"]);
    e.last_synced_hash = computeSyncHash([{ path: "src/a.ts", content: "export const a = 2;\n" }]);
    writeManifest(e);
    recordEvent("verification_pass", { component_id: "alpha", detail: { stage: "direct_patch" } });
    recordEvent("change_landed", { component_id: "alpha", operation: "update_prompt_text", detail: { schema: 1, kind: "modify", version: 2, source: "claude-code" } });
    const r = stop();
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain("no file fingerprint");
  });

  test("a project that governs nothing (no store) still allows", () => {
    const bare = realpathSync(mkdtempSync(join(tmpdir(), "purix-stop-bare-")));
    try {
      process.chdir(prevCwd);
      expect(runHook("claude-code", "stop", JSON.stringify({ cwd: bare }))).toEqual({ exitCode: 0, stdout: "", stderr: "" });
    } finally {
      safeRmSync(bare);
      process.chdir(root);
    }
  });
});
