// Tests for scripts/eval-l2-regression-candidates.mjs. Fixture result files are built in a temp directory; no model, no key.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main, regressionCandidates } from "./eval-l2-regression-candidates.mjs";

const rec = (caseId, trial, passed, config = "default") => ({ schema: "purix.eval.l2.record", version: 1, caseId, kind: "classify", set: "capability", config, trial, passed });

describe("regressionCandidates", () => {
  const rows = [
    ...[1, 2, 3].map((t) => rec("always", t, true)),
    ...[1, 2, 3].map((t) => rec("flaky", t, t !== 2)),
    ...[1, 2, 3].map((t) => rec("never", t, false)),
    ...[1, 2].map((t) => rec("cut-short", t, true)), // the run stopped before trial 3
    rec("twice", 1, true), rec("twice", 1, true), rec("twice", 2, true), rec("twice", 3, true), // a duplicate row is not a clean trial
  ];
  it("lists only cases with one passing row for every trial", () => {
    const r = regressionCandidates(rows, { trials: 3 });
    assert.deepEqual(r.passedAll, ["always"]);
    assert.deepEqual(r.notPassedAll.map((c) => [c.caseId, c.passes, c.runs]), [["cut-short", 2, 2], ["flaky", 2, 3], ["never", 0, 3], ["twice", 2, 2]]);
  });
  it("with one trial every passing case is listed", () => {
    assert.deepEqual(regressionCandidates(rows, { trials: 1 }).passedAll, ["always", "cut-short", "flaky"]);
  });
  it("needs a configuration name when the file has more than one, and rejects an unknown name", () => {
    const two = [...rows, rec("always", 1, true, "other")];
    assert.throws(() => regressionCandidates(two, { trials: 3 }), /2 configurations \(default, other\)/);
    assert.throws(() => regressionCandidates(two, { trials: 3, config: "nope" }), /no configuration named nope/);
    assert.deepEqual(regressionCandidates(two, { trials: 3, config: "default" }).passedAll, ["always"]);
  });
  it("rejects a bad trial count", () => {
    assert.throws(() => regressionCandidates(rows, { trials: 0 }), /whole number/);
    assert.throws(() => regressionCandidates(rows, { trials: 2.5 }), /whole number/);
  });
});

describe("the command", () => {
  const dir = mkdtempSync(join(tmpdir(), "l2-cand-"));
  const file = join(dir, "run.jsonl");
  writeFileSync(file, [1, 2, 3].map((t) => JSON.stringify(rec("always", t, true))).join("\n") + "\n");
  const run = (...a) => {
    const out = [];
    const err = [];
    return { code: main(a, (s) => out.push(s), (s) => err.push(s)), out: out.join("\n"), err: err.join("\n") };
  };
  it("prints the list and exits 0", () => {
    const r = run("--file", file, "--trials", "3");
    assert.equal(r.code, 0);
    assert.match(r.out, /passed every trial \(1\):\n  always/);
  });
  it("exits 3 on bad input", () => {
    assert.equal(run("--file", join(dir, "nope"), "--trials", "3").code, 3);
    assert.equal(run("--file", file).code, 3);
    assert.equal(run("--file", file, "--trials", "3", "--x").code, 3);
    assert.equal(run("--file", file, "--trials", "0").code, 3);
  });
  it("cleans up", () => rmSync(dir, { recursive: true, force: true }));
});
