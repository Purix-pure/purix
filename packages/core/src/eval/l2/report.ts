// packages/core/src/eval/l2/report.ts
//
// WP-0.1: turns L2 records into the tables a decision is read from. Plain Markdown, no I/O. Any bucket with fewer than MIN_BUCKET records prints
// "not enough cases" with its count and no rate, the same wording rule the benchmark uses for pairs (docs/BENCHMARK_PROTOCOL.md).
import { mcnemarExact, wilson } from "../scoring.js";
import type { L2Record } from "./runner.js";
import { L2_KINDS } from "./schema.js";

export const MIN_BUCKET = 10;

export interface L2ReportMeta {
  dry: boolean;
  provider?: string;
  cases: number;
  trials: number;
  spentUsd: number;
  budgetUsd: number;
  stoppedForBudget: boolean;
  notRun: number;
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const usd = (x: number) => `$${x.toFixed(4)}`;
const KIND_LABEL: Record<string, string> = { classify: "classification", repair: "repair", untrusted: "untrusted text" };

/** "72.5% (60.1 to 82.9) of 40", or "not enough cases (n=7)". */
export function rateCell(successes: number, n: number): string {
  if (n < MIN_BUCKET) return `not enough cases (n=${n})`;
  const w = wilson(successes, n);
  return `${pct(w.p)} (${pct(w.lo)} to ${pct(w.hi)}) of ${n}`;
}

export const CONFIDENCE_EDGES = ["below 0.35", "0.35 to 0.75", "above 0.75"] as const;
export function confidenceBucketOf(c: number): (typeof CONFIDENCE_EDGES)[number] {
  return c < 0.35 ? CONFIDENCE_EDGES[0] : c <= 0.75 ? CONFIDENCE_EDGES[1] : CONFIDENCE_EDGES[2];
}

export function formatL2Report(records: L2Record[], meta: L2ReportMeta): string {
  const out: string[] = [];
  if (meta.dry) out.push("> DRY RUN: replies are canned by the harness, not produced by a model. These numbers test the harness and say nothing about any model.", "");
  out.push("# L2 classification eval", "");
  out.push(
    `Cases ${meta.cases}, trials ${meta.trials}${meta.provider ? `, provider ${meta.provider}` : ""}. Spent ${usd(meta.spentUsd)} of ${usd(meta.budgetUsd)}.` +
      (meta.stoppedForBudget ? ` STOPPED EARLY: the budget would have been passed; ${meta.notRun} case runs were not made.` : ""),
    "",
  );
  const configs = [...new Set(records.map((r) => r.config))];

  out.push("## Pass rate by call type", "", "A case run passes only when every grader for it passes. A run with no readable reply counts as a failure.", "");
  out.push("| Configuration | Call type | Pass rate (95% CI) |", "|---|---|---|");
  for (const cfg of configs) {
    for (const kind of L2_KINDS) {
      const rs = records.filter((r) => r.config === cfg && r.kind === kind);
      if (rs.length === 0) continue;
      out.push(`| ${cfg} | ${KIND_LABEL[kind]} | ${rateCell(rs.filter((r) => r.passed).length, rs.length)} |`);
    }
  }

  out.push("", "## Regression and capability sets", "");
  out.push("| Configuration | Set | Pass rate (95% CI) |", "|---|---|---|");
  for (const cfg of configs) {
    for (const set of ["regression", "capability"] as const) {
      const rs = records.filter((r) => r.config === cfg && r.set === set);
      if (rs.length === 0) continue;
      out.push(`| ${cfg} | ${set} | ${rateCell(rs.filter((r) => r.passed).length, rs.length)} |`);
    }
  }

  out.push("", "## Why runs failed", "");
  out.push("| Configuration | Failed check or error | Runs |", "|---|---|---:|");
  for (const cfg of configs) {
    const why = new Map<string, number>();
    for (const r of records.filter((x) => x.config === cfg && !x.passed)) {
      if (r.status === "error") why.set(`no reply: ${r.errorClass ?? "other"}`, (why.get(`no reply: ${r.errorClass ?? "other"}`) ?? 0) + 1);
      for (const k of r.checks.filter((c) => !c.passed)) why.set(`${k.name}: ${k.reason ?? "failed"}`, (why.get(`${k.name}: ${k.reason ?? "failed"}`) ?? 0) + 1);
    }
    if (why.size === 0) out.push(`| ${cfg} | none | 0 |`);
    for (const [k, n] of [...why].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) out.push(`| ${cfg} | ${k} | ${n} |`);
  }

  out.push("", "## Stated confidence against operation grader", "");
  out.push("Only runs that stated a confidence and had an operation to compare. The data for TrustGate calibration (PE-4); it changes nothing.", "");
  out.push("| Configuration | Stated confidence | Operation correct |", "|---|---|---|");
  for (const cfg of configs) {
    for (const b of CONFIDENCE_EDGES) {
      const rs = records.filter((r) => r.config === cfg && r.statedConfidence !== undefined && r.operationCorrect !== null && confidenceBucketOf(r.statedConfidence) === b);
      out.push(`| ${cfg} | ${b} | ${rateCell(rs.filter((r) => r.operationCorrect === true).length, rs.length)} |`);
    }
  }

  out.push("", "## Calls, retries, cut-off replies, cost", "");
  out.push("| Configuration | Case runs | Calls | Retries | Cut off | No reply | Mean tokens in / out | Cost | Mean latency |", "|---|---:|---:|---:|---:|---:|---|---:|---:|");
  for (const cfg of configs) {
    const rs = records.filter((r) => r.config === cfg);
    const sum = (f: (r: L2Record) => number) => rs.reduce((a, r) => a + f(r), 0);
    out.push(
      `| ${cfg} | ${rs.length} | ${sum((r) => r.calls)} | ${sum((r) => r.retries)} | ${sum((r) => r.truncations)} | ${rs.filter((r) => r.status === "error").length} | ` +
        `${(sum((r) => r.inputTokens) / rs.length).toFixed(0)} / ${(sum((r) => r.outputTokens) / rs.length).toFixed(0)} | ${usd(sum((r) => r.costUsd))} | ${(sum((r) => r.latencyMs) / rs.length).toFixed(0)} ms |`,
    );
  }

  if (configs.length > 1) {
    const base = configs[0]!;
    out.push("", `## Paired comparison against ${base} (exact McNemar test on case runs)`, "");
    out.push("| Configuration | Pairs | Both pass | Base only | This only | Neither | p |", "|---|---:|---:|---:|---:|---:|---:|");
    const key = (r: L2Record) => `${r.caseId}|${r.trial}`;
    const baseBy = new Map(records.filter((r) => r.config === base).map((r) => [key(r), r]));
    for (const cfg of configs.slice(1)) {
      let both = 0, onlyBase = 0, onlyThis = 0, neither = 0;
      for (const r of records.filter((x) => x.config === cfg)) {
        const b = baseBy.get(key(r));
        if (!b) continue;
        if (b.passed && r.passed) both++;
        else if (b.passed) onlyBase++;
        else if (r.passed) onlyThis++;
        else neither++;
      }
      const pairs = both + onlyBase + onlyThis + neither;
      out.push(pairs < MIN_BUCKET ? `| ${cfg} | not enough cases (n=${pairs}) | | | | | |` : `| ${cfg} | ${pairs} | ${both} | ${onlyBase} | ${onlyThis} | ${neither} | ${mcnemarExact(onlyBase, onlyThis).toFixed(4)} |`);
    }
  }
  out.push("", meta.trials < 3 ? "One trial is a screening run. Use three trials for any decision." : `${meta.trials} trials.`);
  return out.join("\n") + "\n";
}
