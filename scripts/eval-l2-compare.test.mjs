// Tests for scripts/eval-l2-compare.mjs. Fixture result files are built in a temp directory; no model, no network, no key.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { EXIT, compare, fisherOneSidedLower, main, parseRecords } from "./eval-l2-compare.mjs";

const SCRIPT = fileURLToPath(new URL("./eval-l2-compare.mjs", import.meta.url));

const rec = (caseId, passed, extra = {}) => ({ schema: "purix.eval.l2.record", version: 1, caseId, kind: "classify", set: "regression", config: "default", trial: 1, passed, ...extra });
const jsonl = (rows) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";

/** `n` regression runs spread over `cases` cases, the first `passes` of them passing. */
function runs(n, passes, { cases = 10, config = "default", set = "regression" } = {}) {
  const rows = [];
  for (let i = 0; i < n; i++) rows.push(rec(`case-${i % cases}`, i < passes, { config, set, trial: Math.floor(i / cases) + 1 }));
  return rows;
}

describe("fisherOneSidedLower", () => {
  it("matches a hand-computed value: 10/10 against 5/10 is 3003 / 184756", () => {
    const p = fisherOneSidedLower(10, 10, 5, 10);
    assert.ok(Math.abs(p - 3003 / 184756) < 1e-12, `p=${p}`);
  });
  it("is 1 for identical tables and for a candidate that is better", () => {
    assert.ok(fisherOneSidedLower(8, 10, 8, 10) > 0.5, "identical tables give a large p");
    assert.ok(fisherOneSidedLower(5, 10, 10, 10) > 0.99, "a better candidate gives p near 1");
  });
  it("rejects impossible counts", () => {
    assert.throws(() => fisherOneSidedLower(11, 10, 5, 10), RangeError);
    assert.throws(() => fisherOneSidedLower(-1, 10, 5, 10), RangeError);
    assert.throws(() => fisherOneSidedLower(1.5, 10, 5, 10), RangeError);
  });
});

describe("compare", () => {
  it("passes when nothing changed", () => {
    const r = compare(runs(30, 27), runs(30, 27));
    assert.equal(r.exit, EXIT.ok);
    assert.equal(r.configs[0].verdict, "ok");
  });
  it("passes when the candidate is better", () => {
    assert.equal(compare(runs(30, 20), runs(30, 28)).exit, EXIT.ok);
  });
  it("fails on a large, supported drop and names the cases that got worse", () => {
    const base = runs(30, 30);
    const cand = runs(30, 18); // the first 18 runs pass; case-8 and case-9 fail in every trial that follows
    const r = compare(base, cand);
    assert.equal(r.exit, EXIT.regression);
    assert.equal(r.configs[0].verdict, "regression");
    assert.ok(r.configs[0].casesWorse.length > 0);
    assert.ok(r.configs[0].casesWorse.every((c) => /^case-\d$/.test(c.caseId)));
  });
  it("does not fail on a drop that is large but within noise at small n", () => {
    // 10/10 against 8/10: 20 points down, Fisher p is about 0.24, so no claim.
    const r = compare(runs(10, 10), runs(10, 8));
    assert.equal(r.exit, EXIT.ok);
    assert.match(r.configs[0].note, /too few runs/);
  });
  it("does not fail on a significant but tiny drop under the size limit", () => {
    // 1000/1000 against 970/1000: 3 points down, p is tiny, still under the 10 point limit.
    const r = compare(runs(1000, 1000, { cases: 20 }), runs(1000, 970, { cases: 20 }));
    assert.equal(r.exit, EXIT.ok);
    assert.match(r.configs[0].note, /under the 10 point limit/);
  });
  it("honours --min-drop and --alpha", () => {
    const base = runs(1000, 1000, { cases: 20 });
    const cand = runs(1000, 970, { cases: 20 });
    assert.equal(compare(base, cand, { minDropPoints: 2 }).exit, EXIT.regression);
    assert.equal(compare(runs(30, 30), runs(30, 18), { alpha: 1e-9 }).exit, EXIT.ok);
  });
  it("reports not enough data under the minimum runs on either side", () => {
    assert.equal(compare(runs(9, 9), runs(30, 30)).exit, EXIT.notEnough);
    assert.equal(compare(runs(30, 30), runs(9, 0)).exit, EXIT.notEnough);
  });
  it("reports not enough data when no run is in the regression set", () => {
    const r = compare(runs(40, 40, { set: "capability" }), runs(40, 0, { set: "capability" }));
    assert.equal(r.exit, EXIT.notEnough);
    assert.match(r.summary, /nothing to compare/);
  });
  it("ignores capability runs completely", () => {
    const base = [...runs(30, 30), ...runs(40, 40, { set: "capability" })];
    const cand = [...runs(30, 30), ...runs(40, 0, { set: "capability" })];
    assert.equal(compare(base, cand).exit, EXIT.ok);
  });
  it("judges configurations separately and fails if any one regressed", () => {
    const base = [...runs(30, 30, { config: "a" }), ...runs(30, 30, { config: "b" })];
    const cand = [...runs(30, 30, { config: "a" }), ...runs(30, 15, { config: "b" })];
    const r = compare(base, cand);
    assert.equal(r.exit, EXIT.regression);
    assert.deepEqual(r.configs.map((c) => [c.config, c.verdict]), [["a", "ok"], ["b", "regression"]]);
  });
  it("counts a run with no readable reply as a failure, as the eval does (passed is false)", () => {
    const base = runs(30, 30);
    const cand = runs(30, 30).map((r, i) => (i < 12 ? { ...r, passed: false, status: "no_reply" } : r));
    assert.equal(compare(base, cand).exit, EXIT.regression);
  });
});

describe("parseRecords", () => {
  it("names the line of a bad record", () => {
    assert.throws(() => parseRecords(jsonl([rec("a", true)]) + "not json\n", "baseline"), /baseline: line 2 is not JSON/);
    assert.throws(() => parseRecords(JSON.stringify({ schema: "other" }) + "\n", "x"), /not an purix.eval.l2.record record/);
    assert.throws(() => parseRecords(JSON.stringify({ ...rec("a", true), passed: "yes" }) + "\n", "x"), /boolean "passed"/);
    assert.throws(() => parseRecords("\n\n", "x"), /no records/);
  });
});

describe("the command", () => {
  const dir = mkdtempSync(join(tmpdir(), "l2-compare-"));
  const write = (name, rows) => {
    const p = join(dir, name);
    writeFileSync(p, jsonl(rows));
    return p;
  };
  const run = (...args) => {
    const out = [];
    const err = [];
    const code = main(args, (s) => out.push(s), (s) => err.push(s));
    return { code, out: out.join("\n"), err: err.join("\n") };
  };

  it("exits 0, 1 and 2 on the three verdicts and prints the numbers", () => {
    const good = write("good.jsonl", runs(30, 30));
    const bad = write("bad.jsonl", runs(30, 15));
    const few = write("few.jsonl", runs(5, 5));
    assert.equal(run("--baseline", good, "--candidate", good).code, 0);
    const r1 = run("--baseline", good, "--candidate", bad);
    assert.equal(r1.code, 1);
    assert.match(r1.out, /baseline  30\/30 \(100\.0%\)/);
    assert.match(r1.out, /candidate 15\/30 \(50\.0%\)/);
    assert.equal(run("--baseline", good, "--candidate", few).code, 2);
  });
  it("exits 3 on a missing file, a bad flag and a malformed file", () => {
    const good = write("good2.jsonl", runs(30, 30));
    assert.equal(run("--baseline", join(dir, "nope.jsonl"), "--candidate", good).code, 3);
    assert.equal(run("--baseline", good).code, 3);
    assert.equal(run("--baseline", good, "--candidate", good, "--frobnicate").code, 3);
    assert.equal(run("--baseline", good, "--candidate", good, "--alpha", "2").code, 3);
    assert.equal(run("--baseline", good, "--candidate", good, "--min-drop").code, 3);
    writeFileSync(join(dir, "junk.jsonl"), "{oops\n");
    assert.equal(run("--baseline", good, "--candidate", join(dir, "junk.jsonl")).code, 3);
  });
  it("prints JSON with --json", () => {
    const good = write("good3.jsonl", runs(30, 30));
    const r = run("--baseline", good, "--candidate", good, "--json");
    assert.equal(JSON.parse(r.out).exit, 0);
  });
  it("runs as a real process and sets the exit code", () => {
    const good = write("good4.jsonl", runs(30, 30));
    const bad = write("bad4.jsonl", runs(30, 15));
    const res = spawnSync(process.execPath, [SCRIPT, "--baseline", good, "--candidate", bad], { encoding: "utf8" });
    assert.equal(res.status, 1);
    assert.match(res.stdout, /REGRESSION/);
  });
  it("cleans up", () => rmSync(dir, { recursive: true, force: true }));
});
