#!/usr/bin/env node
// scripts/eval-l2-compare.mjs
//
// WP-5.5: compare two L2 eval result files (the .jsonl that scripts/eval-l2.ts writes) and fail when the REGRESSION set got worse.
//
//   node scripts/eval-l2-compare.mjs --baseline <old.jsonl> --candidate <new.jsonl> [--min-drop 10] [--alpha 0.05] [--min-runs 10] [--json]
//
// A regression is reported for a configuration only when BOTH tests hold:
//   1. size: the regression-set pass rate fell by at least --min-drop percentage points (default 10), and
//   2. evidence: a one-sided Fisher exact test of "the candidate pass rate is lower" gives p below --alpha (default 0.05).
// Why both: a size test alone fires on noise when runs are few; a significance test alone fires on a tiny drop when runs are many.
// The reasoning, with the computed table of drops this can and cannot see, is in docs/EVAL_L2_SCHEDULED.md.
//
// Exit codes (also in docs/EVAL_L2_SCHEDULED.md):
//   0  no regression found
//   1  regression found in at least one configuration
//   2  not enough regression-set runs on one side to decide (fewer than --min-runs); nothing is claimed either way
//   3  bad input (missing file, unreadable line, wrong schema, bad flag)
//
// This file reads two result files and prints. It never calls a model and never reads a key.

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const RECORD_SCHEMA = "purix.eval.l2.record";
export const DEFAULTS = Object.freeze({ minDropPoints: 10, alpha: 0.05, minRuns: 10 });
export const EXIT = Object.freeze({ ok: 0, regression: 1, notEnough: 2, badInput: 3 });

export class InputError extends Error {}

/** Parse a result file's text. Throws InputError naming the line on any problem; a result file is never half-read. */
export function parseRecords(text, label) {
  const rows = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line === "") continue;
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      throw new InputError(`${label}: line ${i + 1} is not JSON`);
    }
    if (rec === null || typeof rec !== "object" || rec.schema !== RECORD_SCHEMA) {
      throw new InputError(`${label}: line ${i + 1} is not an ${RECORD_SCHEMA} record`);
    }
    for (const key of ["caseId", "config", "set"]) {
      if (typeof rec[key] !== "string") throw new InputError(`${label}: line ${i + 1} has no string "${key}"`);
    }
    if (typeof rec.passed !== "boolean") throw new InputError(`${label}: line ${i + 1} has no boolean "passed"`);
    rows.push(rec);
  }
  if (rows.length === 0) throw new InputError(`${label}: no records`);
  return rows;
}

function logFactorialTable(n) {
  const t = new Float64Array(n + 1);
  for (let i = 2; i <= n; i++) t[i] = t[i - 1] + Math.log(i);
  return t;
}

/**
 * One-sided Fisher exact test. Table: baseline passed a of n1, candidate passed c of n2.
 * Returns P(candidate passes <= c | totals fixed), the chance of a gap this large or larger in the "candidate worse" direction
 * if both sides had the same underlying pass rate. Exact hypergeometric sum, no normal approximation.
 */
export function fisherOneSidedLower(a, n1, c, n2) {
  for (const v of [a, n1, c, n2]) if (!Number.isInteger(v) || v < 0) throw new RangeError("counts must be non-negative integers");
  if (a > n1 || c > n2) throw new RangeError("passes cannot exceed runs");
  const total = n1 + n2;
  const successes = a + c;
  const lf = logFactorialTable(total);
  const logChoose = (n, k) => lf[n] - lf[k] - lf[n - k];
  const denom = logChoose(total, n2);
  let p = 0;
  const lo = Math.max(0, successes - n1);
  for (let x = lo; x <= Math.min(c, n2, successes); x++) {
    p += Math.exp(logChoose(successes, x) + logChoose(total - successes, n2 - x) - denom);
  }
  return Math.min(1, p);
}

function tally(rows) {
  /** config -> { runs, passes, cases: caseId -> {runs, passes} } for the regression set only. */
  const byConfig = new Map();
  for (const r of rows) {
    if (r.set !== "regression") continue;
    let cfg = byConfig.get(r.config);
    if (!cfg) byConfig.set(r.config, (cfg = { runs: 0, passes: 0, cases: new Map() }));
    cfg.runs += 1;
    if (r.passed) cfg.passes += 1;
    let c = cfg.cases.get(r.caseId);
    if (!c) cfg.cases.set(r.caseId, (c = { runs: 0, passes: 0 }));
    c.runs += 1;
    if (r.passed) c.passes += 1;
  }
  return byConfig;
}

const pct = (passes, runs) => (runs === 0 ? 0 : (100 * passes) / runs);

/** Pure comparison. Returns { exit, configs: [...], summary }. */
export function compare(baselineRows, candidateRows, options = {}) {
  const minDrop = options.minDropPoints ?? DEFAULTS.minDropPoints;
  const alpha = options.alpha ?? DEFAULTS.alpha;
  const minRuns = options.minRuns ?? DEFAULTS.minRuns;
  const base = tally(baselineRows);
  const cand = tally(candidateRows);
  const names = [...new Set([...base.keys(), ...cand.keys()])].sort();
  const configs = [];
  if (names.length === 0) {
    return { exit: EXIT.notEnough, configs, summary: "neither file has a regression-set run; nothing to compare" };
  }
  for (const name of names) {
    const b = base.get(name);
    const c = cand.get(name);
    const row = {
      config: name,
      baseline: b ? { runs: b.runs, passes: b.passes, ratePercent: pct(b.passes, b.runs) } : { runs: 0, passes: 0, ratePercent: 0 },
      candidate: c ? { runs: c.runs, passes: c.passes, ratePercent: pct(c.passes, c.runs) } : { runs: 0, passes: 0, ratePercent: 0 },
      dropPoints: 0,
      p: null,
      verdict: "ok",
      note: "",
      casesWorse: [],
    };
    if (row.baseline.runs < minRuns || row.candidate.runs < minRuns) {
      row.verdict = "not_enough";
      row.note = `needs at least ${minRuns} regression-set runs on each side; baseline has ${row.baseline.runs}, candidate has ${row.candidate.runs}`;
      configs.push(row);
      continue;
    }
    row.dropPoints = row.baseline.ratePercent - row.candidate.ratePercent;
    row.p = fisherOneSidedLower(row.baseline.passes, row.baseline.runs, row.candidate.passes, row.candidate.runs);
    if (row.dropPoints >= minDrop && row.p < alpha) {
      row.verdict = "regression";
      row.note = `pass rate fell ${row.dropPoints.toFixed(1)} points (limit ${minDrop}) and one-sided Fisher p=${row.p.toFixed(4)} is below ${alpha}`;
    } else if (row.dropPoints >= minDrop) {
      row.note = `fell ${row.dropPoints.toFixed(1)} points but p=${row.p.toFixed(4)} is not below ${alpha}: too few runs to tell this from noise`;
    } else if (row.dropPoints > 0) {
      row.note = `fell ${row.dropPoints.toFixed(1)} points, under the ${minDrop} point limit`;
    } else {
      row.note = "no drop";
    }
    // Per-case detail is shown for any config with a drop, so a person can see which cases moved. It never decides the verdict.
    if (row.dropPoints > 0 && b && c) {
      for (const [id, bc] of [...b.cases.entries()].sort(([x], [y]) => x.localeCompare(y))) {
        const cc = c.cases.get(id);
        if (!cc) {
          row.casesWorse.push({ caseId: id, baseline: `${bc.passes}/${bc.runs}`, candidate: "absent" });
        } else if (pct(cc.passes, cc.runs) < pct(bc.passes, bc.runs)) {
          row.casesWorse.push({ caseId: id, baseline: `${bc.passes}/${bc.runs}`, candidate: `${cc.passes}/${cc.runs}` });
        }
      }
    }
    configs.push(row);
  }
  const anyRegression = configs.some((r) => r.verdict === "regression");
  const anyNotEnough = configs.some((r) => r.verdict === "not_enough");
  const exit = anyRegression ? EXIT.regression : anyNotEnough ? EXIT.notEnough : EXIT.ok;
  const summary = anyRegression
    ? "REGRESSION: the regression set got worse"
    : anyNotEnough
      ? "NOT ENOUGH DATA: no verdict for at least one configuration"
      : "no regression found";
  return { exit, configs, summary };
}

export function formatText(result, options = {}) {
  const lines = [];
  lines.push(`eval-l2-compare: ${result.summary}`);
  lines.push(`limits: drop >= ${options.minDropPoints ?? DEFAULTS.minDropPoints} points and p < ${options.alpha ?? DEFAULTS.alpha}; at least ${options.minRuns ?? DEFAULTS.minRuns} runs per side`);
  for (const r of result.configs) {
    lines.push("");
    lines.push(`config ${r.config}: ${r.verdict}`);
    lines.push(`  baseline  ${r.baseline.passes}/${r.baseline.runs} (${r.baseline.ratePercent.toFixed(1)}%)`);
    lines.push(`  candidate ${r.candidate.passes}/${r.candidate.runs} (${r.candidate.ratePercent.toFixed(1)}%)`);
    if (r.p !== null) lines.push(`  p (one-sided Fisher, candidate lower) ${r.p.toFixed(4)}`);
    lines.push(`  ${r.note}`);
    for (const w of r.casesWorse) lines.push(`  case ${w.caseId}: ${w.baseline} -> ${w.candidate}`);
  }
  return lines.join("\n");
}

function parseArgs(argv) {
  const opts = { json: false };
  const takesValue = new Set(["--baseline", "--candidate", "--min-drop", "--alpha", "--min-runs"]);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") opts.json = true;
    else if (takesValue.has(a)) {
      const v = argv[++i];
      if (v === undefined) throw new InputError(`${a} needs a value`);
      opts[a.slice(2).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase())] = v;
    } else throw new InputError(`unknown flag ${a}`);
  }
  if (!opts.baseline || !opts.candidate) throw new InputError("both --baseline and --candidate are required");
  const num = (name, v, check) => {
    if (v === undefined) return undefined;
    const n = Number(v);
    if (!Number.isFinite(n) || !check(n)) throw new InputError(`--${name} has a bad value: ${v}`);
    return n;
  };
  opts.minDropPoints = num("min-drop", opts.minDrop, (n) => n >= 0 && n <= 100);
  opts.alpha = num("alpha", opts.alpha, (n) => n > 0 && n < 1);
  opts.minRuns = num("min-runs", opts.minRuns, (n) => Number.isInteger(n) && n >= 1);
  return opts;
}

export function main(argv, out = console.log, err = console.error) {
  let opts;
  try {
    opts = parseArgs(argv);
    const read = (file) => {
      try {
        return readFileSync(file, "utf8");
      } catch {
        throw new InputError(`cannot read ${file}`);
      }
    };
    const result = compare(parseRecords(read(opts.baseline), "baseline"), parseRecords(read(opts.candidate), "candidate"), opts);
    out(opts.json ? JSON.stringify(result, null, 2) : formatText(result, opts));
    return result.exit;
  } catch (e) {
    if (e instanceof InputError) {
      err(`eval-l2-compare: ${e.message}`);
      return EXIT.badInput;
    }
    throw e;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
