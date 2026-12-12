#!/usr/bin/env node
// scripts/eval-l2-regression-candidates.mjs
//
// WP-0.4 step 3 helper: from a decision run's .jsonl, list the case ids that passed on EVERY trial of one configuration. Those are the cases the plan
// moves into the `regression` set (change `"set": "capability"` to `"set": "regression"` in the case file by hand, then review the diff).
//
//   node scripts/eval-l2-regression-candidates.mjs --file <run.jsonl> --trials 3 [--config <name>]
//
// It only reads and prints. A case counts only when it has exactly one row for each trial 1..N, every one with passed true; a case with a missing
// trial (the run stopped at the budget) or a trial that ended in an error is not listed. The reading of a result file is the one in
// eval-l2-compare.mjs, so the two scripts agree on what a record is.
//
// Exit codes: 0 listed (possibly none), 3 bad input.

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { InputError, parseRecords } from "./eval-l2-compare.mjs";

/** Pure: returns { config, trials, passedAll: [caseId], notPassedAll: [{caseId, passes, runs}] }. */
export function regressionCandidates(rows, { trials, config } = {}) {
  if (!Number.isInteger(trials) || trials < 1) throw new InputError("--trials must be a whole number of at least 1");
  const configs = [...new Set(rows.map((r) => r.config))].sort();
  let chosen = config;
  if (chosen === undefined) {
    if (configs.length !== 1) throw new InputError(`the file has ${configs.length} configurations (${configs.join(", ")}); name one with --config`);
    chosen = configs[0];
  } else if (!configs.includes(chosen)) {
    throw new InputError(`no configuration named ${chosen} in the file (it has: ${configs.join(", ")})`);
  }
  const byCase = new Map();
  for (const r of rows) {
    if (r.config !== chosen) continue;
    let c = byCase.get(r.caseId);
    if (!c) byCase.set(r.caseId, (c = new Map()));
    c.set(r.trial, [...(c.get(r.trial) ?? []), r.passed]);
  }
  const passedAll = [];
  const notPassedAll = [];
  for (const [caseId, perTrial] of [...byCase.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    let complete = true;
    let passes = 0;
    let runs = 0;
    for (let t = 1; t <= trials; t++) {
      const got = perTrial.get(t);
      if (!got || got.length !== 1) complete = false;
      else {
        runs += 1;
        if (got[0] === true) passes += 1;
      }
    }
    if (complete && passes === trials) passedAll.push(caseId);
    else notPassedAll.push({ caseId, passes, runs });
  }
  return { config: chosen, trials, passedAll, notPassedAll };
}

export function main(argv, out = console.log, err = console.error) {
  try {
    const opts = {};
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (!["--file", "--trials", "--config"].includes(a)) throw new InputError(`unknown flag ${a}`);
      const v = argv[++i];
      if (v === undefined) throw new InputError(`${a} needs a value`);
      opts[a.slice(2)] = v;
    }
    if (!opts.file || !opts.trials) throw new InputError("--file and --trials are required");
    let text;
    try {
      text = readFileSync(opts.file, "utf8");
    } catch {
      throw new InputError(`cannot read ${opts.file}`);
    }
    const res = regressionCandidates(parseRecords(text, opts.file), { trials: Number(opts.trials), config: opts.config });
    out(`configuration ${res.config}, ${res.trials} trial(s)`);
    out(`passed every trial (${res.passedAll.length}):`);
    for (const id of res.passedAll) out(`  ${id}`);
    out(`did not pass every trial, or a trial is missing (${res.notPassedAll.length}):`);
    for (const c of res.notPassedAll) out(`  ${c.caseId}  ${c.passes} of ${c.runs} runs passed`);
    return 0;
  } catch (e) {
    if (e instanceof InputError) {
      err(`eval-l2-regression-candidates: ${e.message}`);
      return 3;
    }
    throw e;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
