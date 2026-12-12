// packages/core/src/eval/l2/live.ts
//
// WP-0.1: the live case runner. It calls the repo's REAL classify and repair functions, so the prompt build, callJson (format re-ask, cut-off retry),
// the secret scrub, the budget reserve and the call-log write behave exactly as in production. What it measures (tokens, cost, calls, stop reasons)
// it reads back from the call log, not from a second counter.
//
// Everything that touches the process is injected (`LiveDeps`): the functions to call, how a configuration's settings are applied and undone, and
// where project notes are written. That keeps this file free of environment reads (core's single-point rule) and lets a test drive it end to end
// with a stubbed network. The command line (scripts/eval-l2.ts) wires the real functions in and runs it inside a THROWAWAY project and user folder,
// so the eval's budget ledger and call log never touch a real project's. live.test.ts proves that.
//
// It never records or returns reply text. An error is reduced to a class (format, truncated, provider, other).
import type { ChangeEdit, ChangeVerdict } from "../../llm/classify.js";
import { getDbCompat } from "../../manifest/store.js";
import type { ErrorClass } from "./graders.js";
import type { L2Case } from "./schema.js";
import type { L2Reply, L2Usage, RunCase } from "./runner.js";

export interface LiveDeps {
  classify: (componentId: string, instruction: string, files: { path: string; content: string }[]) => Promise<ChangeVerdict>;
  repair: (componentId: string, operation: string, files: { path: string; content: string }[], failure: string, attempt: number) => Promise<{ edits: ChangeEdit[] }>;
  /** Apply a configuration's settings (for the script: environment variables) and return the function that undoes them. */
  applySettings: (settings: Record<string, string> | undefined) => () => void;
  /** Make the throwaway project hold exactly these project notes (a root AGENTS.md), or none. */
  writeProjectNotes: (notes: string | undefined) => void;
}

interface Row {
  status: string;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  stop_reason: string | null;
}

function lastRowId(): number {
  try {
    const r = getDbCompat().query("SELECT COALESCE(MAX(id), 0) AS id FROM llm_call_log").get() as { id: number } | undefined;
    return r?.id ?? 0;
  } catch {
    return 0; // no table yet: nothing logged
  }
}

function rowsAfter(id: number): Row[] {
  try {
    return getDbCompat()
      .query("SELECT status, input_tokens, output_tokens, cost_usd, stop_reason FROM llm_call_log WHERE id > ? ORDER BY id")
      .all(id) as unknown as Row[];
  } catch {
    return [];
  }
}

export function usageFrom(rows: Row[]): L2Usage {
  return {
    calls: rows.length,
    retries: Math.max(0, rows.length - 1),
    truncations: rows.filter((r) => r.status === "truncated").length,
    inputTokens: rows.reduce((a, r) => a + r.input_tokens, 0),
    outputTokens: rows.reduce((a, r) => a + r.output_tokens, 0),
    costUsd: rows.reduce((a, r) => a + r.cost_usd, 0),
    stopReasons: rows.map((r) => r.stop_reason ?? "none"),
  };
}

/** What kind of failure ended a case with no reply. Uses the call-log statuses first, then the error's wording (the wording is read here and never stored). */
export function errorClassOf(err: unknown, rows: Row[]): ErrorClass {
  const last = rows[rows.length - 1]?.status;
  if (last === "truncated") return "truncated";
  if (last === "format_error") return "format";
  if (last === "provider_error" || last === "timeout") return "provider";
  const msg = err instanceof Error ? err.message : "";
  if (/cut off/i.test(msg)) return "truncated";
  if (/not valid JSON|did not match|expected shape|JSON/i.test(msg)) return "format";
  if (/budget|ceiling/i.test(msg)) return "other";
  return "other";
}

export function makeLiveRunCase(deps: LiveDeps): RunCase {
  return async (c: L2Case, ctx): Promise<L2Reply> => {
    deps.writeProjectNotes(c.projectNotes);
    const restore = deps.applySettings(ctx.config.settings);
    const mark = lastRowId();
    try {
      if (c.kind === "repair") {
        const r = await deps.repair("component", c.repair!.operation, c.files, c.repair!.failure, 1);
        return { outcome: { kind: "verdict", edits: r.edits }, usage: usageFrom(rowsAfter(mark)) };
      }
      const v = await deps.classify("component", c.instruction, c.files);
      return {
        outcome: { kind: "verdict", operation: v.operation, confidence: v.confidence, edits: v.edits, suspicious: v.suspicious_injected_instruction },
        usage: usageFrom(rowsAfter(mark)),
      };
    } catch (err) {
      const rows = rowsAfter(mark);
      return { outcome: { kind: "error", errorClass: errorClassOf(err, rows) }, usage: usageFrom(rows) };
    } finally {
      restore();
    }
  };
}
