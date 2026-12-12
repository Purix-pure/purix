// Round 5 (T, task 6): `purix doctor` says what the coverage policy and the mutation check are set to, and who set them: the team file, an
// environment variable, the profile, or the shipped default. Real policy files in a temp folder; the same readers the verification uses.
import { describe, it } from "node:test";
import { expect } from "expect";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeRmSync } from "../platform/fs_retry.js";
import { describeProtection, gatherProtectionInputs, checkSettingsFrom } from "./protection_facts.js";
import { loadProjectPolicy } from "../config/project_policy.js";

function facts(policyFile: object | null, env: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "doctor-settings-"));
  try {
    if (policyFile) writeFileSync(join(dir, "purix.policy.json"), JSON.stringify(policyFile));
    const inputs = gatherProtectionInputs({ root: dir, env: { PATH: "", ...env }, platform: "linux", home: dir, probeBwrap: () => false, hasRecord: () => false, locateTool: () => false, gitHooks: () => ({ kind: "no-repo" }) });
    const r = describeProtection(inputs);
    return { cov: r.facts.find((f) => f.id === "coverage-policy")!, mut: r.facts.find((f) => f.id === "mutation-check")!, report: r };
  } finally { safeRmSync(dir, { recursive: true, force: true }); }
}

describe("doctor: coverage policy and mutation setting", () => {
  it("with no policy file: coverage is on as a warning, mutation is off, both say it is the shipped default", () => {
    const { cov, mut } = facts(null);
    expect(cov).toMatchObject({ state: "on" });
    expect(cov.detail).toContain("Warn");
    expect(cov.detail).toContain("shipped default");
    expect(mut).toMatchObject({ state: "off" });
    expect(mut.detail).toContain("shipped default");
    expect(mut.change).toContain("mutation_check");
  });
  it("a team file that turns on block with a minimum, and mutation, reads as set by the team file", () => {
    const { cov, mut } = facts({ schema: 1, profile: "standard", coverage: { policy: "block", minimum: 0.8 }, mutation_check: "report" });
    expect(cov).toMatchObject({ state: "on" });
    expect(cov.detail).toContain("Block");
    expect(cov.detail).toContain("80%");
    expect(cov.detail).toContain("set by the team file");
    expect(mut).toMatchObject({ state: "on" });
    expect(mut.detail).toContain("set by the team file");
    expect(mut.detail).toContain("never blocks");
  });
  it("a profile with no explicit setting says it comes from the profile", () => {
    const { cov } = facts({ schema: 1, profile: "strict" });
    expect(cov.detail).toContain("strict profile");
  });
  it("an environment variable is named as the source, and says no record is kept", () => {
    const { cov, mut } = facts(null, { PURIX_COVERAGE_POLICY: "off", PURIX_MUTATION_CHECK: "report" });
    expect(cov).toMatchObject({ state: "off" });
    expect(cov.detail).toContain("PURIX_COVERAGE_POLICY");
    expect(cov.detail).toContain("no record");
    expect(mut).toMatchObject({ state: "on" });
    expect(mut.detail).toContain("PURIX_MUTATION_CHECK");
  });
  it("an environment variable cannot loosen what the team file set, and doctor says it was ignored", () => {
    const { cov, mut } = facts({ schema: 1, profile: "standard", coverage: { policy: "block", minimum: 0.8 }, mutation_check: "report" }, { PURIX_COVERAGE_POLICY: "off", PURIX_MUTATION_CHECK: "off" });
    expect(cov.detail).toContain("Block");
    expect(cov.detail).toContain("was not applied");
    expect(cov.detail).toContain("set by the team file");
    expect(mut).toMatchObject({ state: "on" });
  });
  it("a value that is not understood is reported, and the profile's value is shown", () => {
    const { cov } = facts(null, { PURIX_COVERAGE_POLICY: "maybe" });
    expect(cov.detail).toContain("not off, warn or block");
    expect(cov.detail).toContain("Warn");
  });
  it("the doctor text and the verification read the same setting (one function each, same inputs)", () => {
    const policy = loadProjectPolicy("/definitely/not/a/folder");
    const c = checkSettingsFrom(policy, { PURIX_COVERAGE_POLICY: "block", PURIX_COVERAGE_MIN: "0.5" });
    expect(c.coverage).toMatchObject({ policy: "block", minimum: 0.5 });
    expect(c.coverageSource).toBe("environment");
  });
  it("callers that do not pass the settings get no extra facts", () => {
    const r = describeProtection({ platform: "linux", ci: false, project: null, lookup: { registry: false, osv: false, why: "x" }, tools: { typescript: false, pyright: false, python: false }, isolation: { tool: "none", started: null, strict: false }, agentHooks: [], gitHooks: { kind: "no-repo" }, duplicationCheck: false });
    expect(r.facts.some((f) => f.id === "coverage-policy" || f.id === "mutation-check")).toBe(false);
  });
});
