// S4.1: off / warn / block over the changed-line coverage the passing run measured.
import { describe, it } from "node:test";
import { expect } from "expect";
import { coverageSettings, evaluateCoveragePolicy, DEFAULT_COVERAGE_MIN, type CoverageSettings } from "./coverage_policy.js";
import type { ChangedCoverageSummary } from "./changed_line_coverage.js";

const S = (policy: CoverageSettings["policy"], minimum = DEFAULT_COVERAGE_MIN): CoverageSettings => ({ policy, minimum });
// An untested new function: ten changed executable lines, none run.
const untested: ChangedCoverageSummary = { covered: 0, total: 10, ratio: 0, uncovered: { "src/new.ts": [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] }, notMeasured: [] };
const mostly: ChangedCoverageSummary = { covered: 19, total: 20, ratio: 0.95, uncovered: { "src/a.ts": [7] }, notMeasured: [] };
const clean: ChangedCoverageSummary = { covered: 5, total: 5, ratio: 1, uncovered: {}, notMeasured: [] };

describe("coverageSettings", () => {
  const env = (m: Record<string, string>) => (n: string) => m[n];
  it("with no policy file it is the standard profile: warn, and a 0.75 minimum that only `block` reads (round 4 moved it from 0.9 into the profiles)", () => {
    expect(coverageSettings(env({}))).toEqual({ policy: "warn", minimum: 0.75 });
  });
  it("reads off, warn and block (any case), and a minimum from 0 to 1", () => {
    expect(coverageSettings(env({ PURIX_COVERAGE_POLICY: "BLOCK", PURIX_COVERAGE_MIN: "0.6" }))).toEqual({ policy: "block", minimum: 0.6 });
    expect(coverageSettings(env({ PURIX_COVERAGE_POLICY: "off" })).policy).toBe("off");
  });
  it("a value it does not understand falls back to the default and says so, never to something stricter", () => {
    const r = coverageSettings(env({ PURIX_COVERAGE_POLICY: "blok", PURIX_COVERAGE_MIN: "90" }));
    expect(r.policy).toBe("warn");
    expect(r.minimum).toBe(0.75);
    expect(r.invalid).toHaveLength(2);
  });
});

describe("evaluateCoveragePolicy", () => {
  it("block STOPS an untested new function, names the lines, and says how to reverse it", () => {
    const d = evaluateCoveragePolicy(untested, S("block"));
    expect(d.action).toBe("block");
    expect(d.shareRun).toBe(0);
    expect(d.message).toContain("src/new.ts:1,2,3,4,5,6,7,8,…");
    expect(d.message).toContain("PURIX_COVERAGE_POLICY=warn");
  });
  it("warn only reports the same change, and says nothing is blocked", () => {
    const d = evaluateCoveragePolicy(untested, S("warn"));
    expect(d.action).toBe("warn");
    expect(d.message).toContain("Information only, nothing is blocked");
  });
  it("block lets a change through that is at or over the minimum, but still names the line", () => {
    const d = evaluateCoveragePolicy(mostly, S("block"));
    expect(d.action).toBe("warn");
    expect(d.shareRun).toBeCloseTo(0.95);
  });
  it("the minimum is the team's to change", () => {
    expect(evaluateCoveragePolicy(mostly, S("block", 0.99)).action).toBe("block");
    expect(evaluateCoveragePolicy(untested, S("block", 0)).action).toBe("warn");
  });
  it("off says nothing, and so does a clean change", () => {
    expect(evaluateCoveragePolicy(untested, S("off"))).toMatchObject({ action: "none" });
    expect(evaluateCoveragePolicy(untested, S("off")).message).toBeUndefined();
    expect(evaluateCoveragePolicy(clean, S("block"))).toMatchObject({ action: "none", shareRun: 1 });
  });
  it("NOT MEASURED is never counted as covered, and never stops a change either: it reads 'not checked'", () => {
    const unmeasured: ChangedCoverageSummary = { covered: 0, total: 0, uncovered: {}, notMeasured: ["src/x.ts"], whyNotMeasured: "no coverage producer for this runner" };
    const d = evaluateCoveragePolicy(unmeasured, S("block"));
    expect(d.action).toBe("none");
    expect(d.shareRun).toBeUndefined();
    expect(d.message).toContain("not checked");
    expect(d.message).toContain("src/x.ts");
  });
  it("hiding a file from the report does not raise the share: only measured lines are counted, and the hidden file is named", () => {
    const partial: ChangedCoverageSummary = { covered: 0, total: 4, ratio: 0, uncovered: { "src/a.ts": [1, 2, 3, 4] }, notMeasured: ["src/b.ts"] };
    const d = evaluateCoveragePolicy(partial, S("block"));
    expect(d.action).toBe("block");
    expect(d.notMeasured).toEqual(["src/b.ts"]);
    expect(d.message).toContain("Not measured, so not counted as covered: src/b.ts");
  });
  it("no summary at all (coverage was not asked for) is silence", () => {
    expect(evaluateCoveragePolicy(undefined, S("block")).action).toBe("none");
  });
});
