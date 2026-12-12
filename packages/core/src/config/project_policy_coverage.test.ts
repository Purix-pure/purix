// R4-E2 (S4.1, S4.2): the coverage policy, its minimum and the mutation switch live in the policy profiles, and a file can only TIGHTEN them.
// "Tighter" here means: block over warn, a HIGHER minimum, and mutation turned on. The numbers are the author's judgement (see project_policy.ts).
import { describe, it } from "node:test";
import { expect } from "expect";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeRmSync } from "../platform/fs_retry.js";
import { PROFILE_SETTINGS, PROJECT_POLICY_FILE, loadProjectPolicy } from "./project_policy.js";

const load = (file: string | null) => {
  const dir = mkdtempSync(join(tmpdir(), "project-policy-cov-"));
  try {
    if (file !== null) writeFileSync(join(dir, PROJECT_POLICY_FILE), file);
    return loadProjectPolicy(dir);
  } finally {
    safeRmSync(dir, { recursive: true, force: true });
  }
};
const file = (body: object, profile = "standard") => load(JSON.stringify({ schema: 1, profile, ...body }));

describe("profile defaults for coverage and mutation", () => {
  it("the policy is warn in every profile (block is never the default); mutation is off in every profile", () => {
    for (const p of ["relaxed", "standard", "strict"] as const) {
      expect(PROFILE_SETTINGS[p].coverage.policy).toBe("warn");
      expect(PROFILE_SETTINGS[p].mutationCheck).toBe("off");
    }
  });
  it("the minimum is 0.90 strict, 0.75 standard and none (0) relaxed", () => {
    expect(PROFILE_SETTINGS.strict.coverage.minimum).toBe(0.9);
    expect(PROFILE_SETTINGS.standard.coverage.minimum).toBe(0.75);
    expect(PROFILE_SETTINGS.relaxed.coverage.minimum).toBe(0);
  });
  it("no file is the standard profile and the file set nothing", () => {
    const p = load(null);
    expect(p.settings.coverage).toEqual({ policy: "warn", minimum: 0.75 });
    expect(p.fileSets).toEqual({ coveragePolicy: false, coverageMinimum: false, mutationCheck: false });
  });
  it("a profile without a coverage key sets nothing itself", () => {
    const p = file({}, "strict");
    expect(p.settings.coverage.minimum).toBe(0.9);
    expect(p.fileSets.coveragePolicy).toBe(false);
    expect(p.fileSets.coverageMinimum).toBe(false);
  });
});

describe("a file may only tighten the coverage settings", () => {
  it("warn to block is accepted and marked as the file's", () => {
    const p = file({ coverage: { policy: "block" } }, "strict");
    expect(p.problems).toEqual([]);
    expect(p.settings.coverage).toEqual({ policy: "block", minimum: 0.9 });
    expect(p.fileSets.coveragePolicy).toBe(true);
    expect(p.fileSets.coverageMinimum).toBe(false);
  });
  it("off is looser than every profile's warn: refused, reported, warn kept", () => {
    const p = file({ coverage: { policy: "off" } });
    expect(p.settings.coverage.policy).toBe("warn");
    expect(p.fileSets.coveragePolicy).toBe(false);
    expect(p.problems.join(" ")).toContain("looser than the standard profile");
  });
  it("a higher minimum is accepted; a lower one is refused and the profile's is kept", () => {
    const up = file({ coverage: { policy: "block", minimum: 0.95 } });
    expect(up.settings.coverage.minimum).toBe(0.95);
    expect(up.fileSets.coverageMinimum).toBe(true);
    const down = file({ coverage: { policy: "block", minimum: 0.5 } });
    expect(down.settings.coverage.minimum).toBe(0.75);
    expect(down.fileSets.coverageMinimum).toBe(false);
    expect(down.problems.join(" ")).toContain("lower than the standard profile (0.75)");
  });
  it("relaxed has no minimum, so block alone stops nothing, and the policy says so", () => {
    const p = file({ coverage: { policy: "block" } }, "relaxed");
    expect(p.problems.join(" ")).toContain("nothing is ever stopped");
    expect(file({ coverage: { policy: "block", minimum: 0.6 } }, "relaxed").problems).toEqual([]);
  });
  it("a value that is not a number from 0 to 1, a wrong type, and an unknown key are each reported", () => {
    expect(file({ coverage: { minimum: 90 } }).problems.join(" ")).toContain("number from 0 to 1");
    expect(file({ coverage: { minimum: "high" } }).problems.join(" ")).toContain("number from 0 to 1");
    expect(file({ coverage: { policy: "strict" } }).problems.join(" ")).toContain('"off", "warn" or "block"');
    expect(file({ coverage: "block" }).problems.join(" ")).toContain("coverage must be an object");
    expect(file({ coverage: { polcy: "block" } }).problems.join(" ")).toContain('unknown key "coverage.polcy"');
  });
  it("mutation_check: report turns it on (the file's); off is the profile's value and sets nothing; anything else is reported", () => {
    const on = file({ mutation_check: "report" });
    expect(on.settings.mutationCheck).toBe("report");
    expect(on.fileSets.mutationCheck).toBe(true);
    const off = file({ mutation_check: "off" });
    expect(off.settings.mutationCheck).toBe("off");
    expect(off.fileSets.mutationCheck).toBe(false);
    expect(file({ mutation_check: "gate" }).problems.join(" ")).toContain('"off" or "report"');
  });
  it("the two new keys are known: they do not make the whole file invalid", () => {
    const p = file({ coverage: { policy: "block", minimum: 0.9 }, mutation_check: "report" });
    expect(p.source).toBe("file");
  });
  it("an invalid file leaves nothing set by the file, whatever it said about coverage", () => {
    const p = load('{"schema":1,"allow_everything":true,"coverage":{"policy":"block"}}');
    expect(p.source).toBe("default-invalid");
    expect(p.settings.coverage).toEqual({ policy: "warn", minimum: 0.75 });
    expect(p.fileSets.coveragePolicy).toBe(false);
  });
  it("the profiles keep the trust-gate floor out of reach: no coverage key exists that names it", () => {
    expect(file({ coverage: { floor: "off" } }).problems.join(" ")).toContain('unknown key "coverage.floor"');
  });
});
