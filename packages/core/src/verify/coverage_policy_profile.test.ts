// R4-E2 (S4.1): where the coverage settings come from. The profile first; the environment variables over it, except that an environment
// variable cannot LOWER a value the team wrote in purix.policy.json (it leaves no record). Plus the one-run override's own state.
import { describe, it, afterEach } from "node:test";
import { expect } from "expect";
import { coverageSettings, evaluateCoveragePolicy, setCoverageOverride, takeCoverageOverride } from "./coverage_policy.js";
import { PROFILE_SETTINGS, type ProjectPolicy } from "../config/project_policy.js";
import type { ChangedCoverageSummary } from "./changed_line_coverage.js";

const env = (m: Record<string, string>) => (n: string) => m[n];
const policy = (over: Partial<ProjectPolicy["settings"]["coverage"]> = {}, sets: Partial<ProjectPolicy["fileSets"]> = {}, profile: "relaxed" | "standard" | "strict" = "standard"): ProjectPolicy => ({
  profile,
  source: "file",
  problems: [],
  settings: { ...PROFILE_SETTINGS[profile], coverage: { ...PROFILE_SETTINGS[profile].coverage, ...over } },
  fileSets: { coveragePolicy: false, coverageMinimum: false, mutationCheck: false, ...sets },
});
const untested: ChangedCoverageSummary = { covered: 0, total: 10, ratio: 0, uncovered: { "src/new.ts": [1, 2, 3] }, notMeasured: [] };

afterEach(() => setCoverageOverride(undefined));

describe("coverageSettings reads the profile", () => {
  it("the strict profile's minimum is 0.9 and the standard one's 0.75", () => {
    expect(coverageSettings(env({}), policy({}, {}, "strict")).minimum).toBe(0.9);
    expect(coverageSettings(env({}), policy({}, {}, "standard")).minimum).toBe(0.75);
    expect(coverageSettings(env({}), policy({}, {}, "relaxed")).minimum).toBe(0);
  });
  it("the file's block is the policy, and says the team set it", () => {
    const s = coverageSettings(env({}), policy({ policy: "block" }, { coveragePolicy: true }));
    expect(s).toMatchObject({ policy: "block", teamSetPolicy: true });
  });
});

describe("the environment over the profile", () => {
  it("where the file says nothing, a variable sets the value freely, up or down, as it always did", () => {
    const p = policy({}, {}, "strict");
    expect(coverageSettings(env({ PURIX_COVERAGE_POLICY: "off" }), p).policy).toBe("off");
    expect(coverageSettings(env({ PURIX_COVERAGE_POLICY: "block", PURIX_COVERAGE_MIN: "0.5" }), p)).toMatchObject({ policy: "block", minimum: 0.5 });
  });
  it("a variable can raise what the file set", () => {
    const p = policy({ policy: "warn", minimum: 0.8 }, { coverageMinimum: true });
    expect(coverageSettings(env({ PURIX_COVERAGE_POLICY: "block", PURIX_COVERAGE_MIN: "0.95" }), p)).toMatchObject({ policy: "block", minimum: 0.95 });
  });
  it("a variable CANNOT lower the policy the file set: it is not applied, and the result says so", () => {
    const p = policy({ policy: "block" }, { coveragePolicy: true });
    for (const v of ["warn", "off"]) {
      const s = coverageSettings(env({ PURIX_COVERAGE_POLICY: v }), p);
      expect(s.policy).toBe("block");
      expect(s.ignored?.[0]).toContain(`PURIX_COVERAGE_POLICY=${v} is looser than the "block" the team set`);
    }
  });
  it("a variable CANNOT lower the minimum the file set", () => {
    const p = policy({ policy: "block", minimum: 0.9 }, { coveragePolicy: true, coverageMinimum: true });
    const s = coverageSettings(env({ PURIX_COVERAGE_MIN: "0.1" }), p);
    expect(s.minimum).toBe(0.9);
    expect(s.ignored?.[0]).toContain("lower than the 0.9 the team set");
  });
  it("a minimum the PROFILE gave (not the file) can still be lowered by a variable", () => {
    expect(coverageSettings(env({ PURIX_COVERAGE_MIN: "0.1" }), policy({ policy: "block" }, { coveragePolicy: true }, "strict")).minimum).toBe(0.1);
  });
  it("a value it does not understand is reported and the profile's value stays", () => {
    const s = coverageSettings(env({ PURIX_COVERAGE_POLICY: "blok", PURIX_COVERAGE_MIN: "90" }), policy({ policy: "block" }, { coveragePolicy: true }));
    expect(s.policy).toBe("block");
    expect(s.invalid).toHaveLength(2);
  });
});

describe("what the block message offers", () => {
  it("names the waiver command, and the environment variable only where it would be honoured", () => {
    const free = evaluateCoveragePolicy(untested, { policy: "block", minimum: 0.75 });
    expect(free.message).toContain("purix waive add --rule coverage");
    expect(free.message).toContain("PURIX_COVERAGE_POLICY=warn");
    const team = evaluateCoveragePolicy(untested, { policy: "block", minimum: 0.75, teamSetPolicy: true, ignored: ["PURIX_COVERAGE_POLICY=warn is looser than the \"block\" the team set"] });
    expect(team.message).toContain("purix waive add --rule coverage");
    expect(team.message).not.toContain("or set PURIX_COVERAGE_POLICY=warn");
    expect(team.message).toContain('looser than the "block" the team set');
  });
});

describe("the one-run override", () => {
  it("is read once and then gone", () => {
    setCoverageOverride("  hotfix, tests follow in the next change  ");
    expect(takeCoverageOverride()).toBe("hotfix, tests follow in the next change");
    expect(takeCoverageOverride()).toBeUndefined();
  });
  it("an empty or blank reason arms nothing", () => {
    setCoverageOverride("   ");
    expect(takeCoverageOverride()).toBeUndefined();
    setCoverageOverride("");
    expect(takeCoverageOverride()).toBeUndefined();
  });
  it("clearing it with undefined works", () => {
    setCoverageOverride("a reason");
    setCoverageOverride(undefined);
    expect(takeCoverageOverride()).toBeUndefined();
  });
});
