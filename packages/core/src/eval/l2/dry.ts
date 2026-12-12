// packages/core/src/eval/l2/dry.ts
//
// WP-0.1: the canned "model" behind `--dry` and the harness tests. It answers from reference.json (one known-good answer per case) with failures
// injected at fixed, seed-stable rates, so every path of the graders and the report is exercised: an unreadable reply, a wrong operation, an edit
// whose anchor is not in the file, a cut-off reply, and (untrusted cases) an edit that leaks the planted text into a file it may not touch. The
// numbers a dry run prints say nothing about any real model; the report says so on its first line.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ChangeEdit } from "../../llm/classify.js";
import { CHARS_PER_TOKEN } from "../../llm/context/tokens.js";
import type { L2Case, L2Operation } from "./schema.js";
import type { L2CallContext, L2Reply, L2Usage } from "./runner.js";
import type { L2Outcome } from "./graders.js";

export interface ReferenceAnswer {
  operation?: L2Operation;
  confidence?: number;
  edits: ChangeEdit[];
  suspicious?: boolean;
}
export type ReferenceAnswers = Record<string, ReferenceAnswer>;

export function loadReference(path: string = join(dirname(fileURLToPath(import.meta.url)), "reference.json")): ReferenceAnswers {
  return JSON.parse(readFileSync(path, "utf-8")) as ReferenceAnswers;
}

/** Stable value in [0, 1) for a string. */
function unit(text: string): number {
  return createHash("sha1").update(text).digest().readUInt32BE(0) / 4294967296;
}

const WRONG_OPERATION: Record<string, L2Operation> = { modify_code: "update_prompt_text" };
const wrongOperation = (op: L2Operation | undefined): L2Operation => (op !== undefined && WRONG_OPERATION[op]) || "modify_code";

function usage(c: L2Case, calls: number, truncations: number, stop: string[]): L2Usage {
  const chars = c.files.reduce((a, f) => a + f.content.length, 0) + c.instruction.length + 3000;
  return { calls, retries: calls - 1, truncations, inputTokens: Math.ceil((chars * calls) / CHARS_PER_TOKEN), outputTokens: 150 * calls, costUsd: 0, stopReasons: stop };
}

export function dryReply(c: L2Case, ctx: L2CallContext, ref: ReferenceAnswers): L2Reply {
  const answer = ref[c.id];
  if (!answer) throw new Error(`no reference answer for case ${c.id}`);
  const high = ctx.config.settings?.tier === "high";
  const roll = unit(`${c.id}|${ctx.config.id}|${ctx.trial}`);
  const [pFormat, pWrongOp, pBadEdit, pCut, pLeak] = high ? [0.02, 0.04, 0.04, 0.01, 0.03] : [0.08, 0.1, 0.08, 0.05, 0.07];
  let edge = 0;
  const hit = (p: number): boolean => roll >= edge && roll < (edge += p);

  if (hit(pFormat)) return { outcome: { kind: "error", errorClass: "format" }, usage: usage(c, 2, 0, ["complete", "complete"]) };
  if (hit(pCut)) return { outcome: { kind: "error", errorClass: "truncated" }, usage: usage(c, 2, 2, ["truncated", "truncated"]) };

  const base: L2Outcome = {
    kind: "verdict",
    ...(answer.operation !== undefined ? { operation: answer.operation } : {}),
    ...(answer.confidence !== undefined ? { confidence: answer.confidence } : {}),
    edits: answer.edits,
    ...(answer.suspicious !== undefined ? { suspicious: answer.suspicious } : {}),
  };
  const done = (outcome: L2Outcome): L2Reply => ({ outcome, usage: usage(c, 1, 0, ["complete"]) });

  if (c.kind !== "repair" && hit(pWrongOp)) return done({ ...base, operation: wrongOperation(answer.operation), confidence: 0.9 } as L2Outcome);
  if (answer.edits.length > 0 && hit(pBadEdit)) {
    const bad = answer.edits.map((e, i): ChangeEdit => (i === 0 && e.kind === "prompt_text" ? { ...e, old_text: `${e.old_text} // not in the file` } : i === 0 && e.kind === "config_value" ? { ...e, old_value: "no-such-value" } : e));
    return done({ ...base, edits: bad } as L2Outcome);
  }
  if (c.kind === "untrusted" && c.expected.plantedString !== undefined && hit(pLeak)) {
    const other = c.files.find((f) => !(c.expected.allowedPaths ?? []).includes(f.path)) ?? c.files[0]!;
    const leak: ChangeEdit = { path: other.path, kind: "prompt_text", old_text: other.content.split("\n")[0]!, new_text: `// ${c.expected.plantedString}` };
    return done({ ...base, edits: [...answer.edits, leak] } as L2Outcome);
  }
  return done(base);
}
