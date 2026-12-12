// packages/core/src/eval/l2/runner.ts
//
// WP-0.1: the loop that runs L2 cases through configurations and collects one record per (case, configuration, trial).
//
// Same pattern as the L1 runner (../runner.ts): the model call is injected, so this file touches no network, key or environment;
// a positive budget is required; each call is estimated before it is made and the run stops before the budget would be passed; and
// a record holds ids, tokens, cost, latency and outcomes, NEVER a prompt or a reply.
//
// Cases are the OUTER loop and every configuration runs on every case before the next case starts, so two settings (structured output
// off and on, low tier and high tier, a prompt before and after a change) can be compared case by case, and a run stopped early still
// has every configuration for the cases it got through. WP-2.1, WP-2.3 and WP-2.4 depend on that.
import type { L2Case, L2Kind, L2Set } from "./schema.js";
import { gradeCase, type CheckResult, type ErrorClass, type L2Outcome } from "./graders.js";

/** A setting under comparison. `id` names it in records ("default", "tier-high", "structured-on"); `settings` is opaque to the runner. */
export interface L2Config {
  id: string;
  settings?: Record<string, string>;
}

/** What one case run cost and did. Measured by whoever made the call (the script reads the call log); the runner only records it. */
export interface L2Usage {
  /** Provider calls made for this case (a format re-ask or a cut-off retry makes it more than one). */
  calls: number;
  /** Calls after the first, from the call log's retry flag or the call count. */
  retries: number;
  /** Calls whose reply was cut off by the output limit. */
  truncations: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  /** Normalized stop reason of each call, in order (complete, truncated, refused, other). A fixed vocabulary, never text. */
  stopReasons: string[];
}

export interface L2Reply {
  outcome: L2Outcome;
  usage: L2Usage;
}

export interface L2CallContext {
  config: L2Config;
  trial: number;
}

export type RunCase = (c: L2Case, ctx: L2CallContext) => Promise<L2Reply>;

export interface L2Record {
  schema: "purix.eval.l2.record";
  version: 1;
  caseId: string;
  kind: L2Kind;
  set: L2Set;
  config: string;
  trial: number;
  /** "ok": a reply was read. "error": none was (see errorClass). "skipped": never called because the budget would have been passed is NOT recorded as a row; it is counted in `notRun`. */
  status: "ok" | "error";
  errorClass?: ErrorClass;
  passed: boolean;
  checks: CheckResult[];
  /** The operation label the reply carried: one word from a fixed list. */
  operation?: string;
  expectedOperation?: string;
  operationCorrect: boolean | null;
  statedConfidence?: number;
  suspicious?: boolean;
  calls: number;
  retries: number;
  truncations: number;
  stopReasons: string[];
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  latencyMs: number;
}

export interface L2RunOptions {
  cases: L2Case[];
  configs: L2Config[];
  trials: number;
  runCase: RunCase;
  budgetUsd: number;
  /** Estimated cost of one call before it is made (USD). The run stops before spent + estimate would pass the budget. */
  estimateUsd: (c: L2Case, config: L2Config) => number;
  onRecord?: (r: L2Record) => void;
  now?: () => number;
}

export interface L2RunResult {
  records: L2Record[];
  spentUsd: number;
  stoppedForBudget: boolean;
  /** Case runs not made because the budget would have been passed. */
  notRun: number;
}

export async function runL2(opts: L2RunOptions): Promise<L2RunResult> {
  if (!(opts.budgetUsd > 0) || !Number.isFinite(opts.budgetUsd)) throw new Error("runL2 needs a positive, finite budgetUsd");
  if (opts.configs.length === 0) throw new Error("runL2 needs at least one configuration");
  const now = opts.now ?? (() => Date.now());
  const records: L2Record[] = [];
  let spent = 0;
  let stopped = false;
  let notRun = 0;

  for (let trial = 1; trial <= opts.trials && !stopped; trial++) {
    for (const c of opts.cases) {
      if (stopped) break;
      for (const config of opts.configs) {
        if (stopped) continue;
        if (spent + opts.estimateUsd(c, config) > opts.budgetUsd) {
          stopped = true;
          continue;
        }
        const t0 = now();
        let reply: L2Reply;
        try {
          reply = await opts.runCase(c, { config, trial });
        } catch {
          // The injected call failed outright (not a model answer). Counted as an error row with nothing spent that we can see.
          const r = record(c, config, trial, { outcome: { kind: "error", errorClass: "other" }, usage: emptyUsage() }, now() - t0);
          records.push(r);
          opts.onRecord?.(r);
          continue;
        }
        spent += reply.usage.costUsd;
        const r = record(c, config, trial, reply, now() - t0);
        records.push(r);
        opts.onRecord?.(r);
      }
    }
  }
  // Counted from the plan, not from the loop: everything after the stop point was not run, including later cases and trials.
  notRun = opts.trials * opts.cases.length * opts.configs.length - records.length;
  return { records, spentUsd: spent, stoppedForBudget: stopped, notRun };
}

function emptyUsage(): L2Usage {
  return { calls: 0, retries: 0, truncations: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, stopReasons: [] };
}

function record(c: L2Case, config: L2Config, trial: number, reply: L2Reply, latencyMs: number): L2Record {
  const grade = gradeCase(c, reply.outcome);
  const o = reply.outcome;
  return {
    schema: "purix.eval.l2.record",
    version: 1,
    caseId: c.id,
    kind: c.kind,
    set: c.set,
    config: config.id,
    trial,
    status: o.kind === "error" ? "error" : "ok",
    ...(o.kind === "error" ? { errorClass: o.errorClass } : {}),
    passed: grade.passed,
    checks: grade.checks,
    ...(o.kind === "verdict" && o.operation !== undefined ? { operation: o.operation } : {}),
    ...(c.expected.operation !== undefined ? { expectedOperation: c.expected.operation } : {}),
    operationCorrect: grade.operationCorrect,
    ...(o.kind === "verdict" && o.confidence !== undefined ? { statedConfidence: o.confidence } : {}),
    ...(o.kind === "verdict" && o.suspicious !== undefined ? { suspicious: o.suspicious } : {}),
    calls: reply.usage.calls,
    retries: reply.usage.retries,
    truncations: reply.usage.truncations,
    stopReasons: reply.usage.stopReasons,
    inputTokens: reply.usage.inputTokens,
    outputTokens: reply.usage.outputTokens,
    costUsd: reply.usage.costUsd,
    latencyMs,
  };
}
