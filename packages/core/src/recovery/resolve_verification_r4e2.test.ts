// R4-E2 (S4.1) through the real funnel (resolveVerification -> verifyInSandbox): the policy file holds the coverage settings, and a `block` has two
// audited ways past it. The provider's three checks are stubbed (no compiler or runner needed), as in resolve_verification_r3e.test.ts.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveVerification } from "./resolve_verification.js";
import { closeDb } from "../manifest/store.js";
import { typescriptProvider } from "../language/providers/typescript.js";
import type { TestRunResult } from "../verify/tests.js";
import { safeRmSync } from "../platform/fs_retry.js";
import { setCoverageOverride } from "../verify/coverage_policy.js";
import { getOverrideAudits, verifyOverrideAudits } from "../security/override_audit.js";
import { addWaiver, type WaiverAudit } from "../gates/waivers.js";

let cwd: string, dir: string, realLog: typeof console.log;
const ENV = ["PURIX_COVERAGE_POLICY", "PURIX_COVERAGE_MIN", "PURIX_MUTATION_CHECK"] as const;
let savedEnv: Record<string, string | undefined>;
const real = { verify: typescriptProvider.verify, runTests: typescriptProvider.runTests, checkIdiom: typescriptProvider.checkIdiom };
let result: Partial<TestRunResult>;
const noAudit: WaiverAudit = { record() {} };

beforeEach(() => {
  cwd = process.cwd(); dir = mkdtempSync(join(tmpdir(), "purix-r4e2-")); process.chdir(dir);
  realLog = console.log; console.log = () => {};
  savedEnv = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
  for (const k of ENV) delete process.env[k];
  result = {};
  typescriptProvider.verify = () => ({ status: "pass", isolation: "none" });
  typescriptProvider.runTests = () => ({ status: "pass", quarantinedFailures: [], discovery: { tests: ["src/a.test.ts"], uncovered: [], truncated: false }, ...result });
  typescriptProvider.checkIdiom = () => ({ ran: true, findings: [] });
});
afterEach(() => {
  Object.assign(typescriptProvider, real);
  setCoverageOverride(undefined);
  for (const k of ENV) { if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k]; }
  console.log = realLog; closeDb(); process.chdir(cwd); safeRmSync(dir);
});

const NEW = "export function f(a: number) {\n  if (a > 1) return a * 2;\n  return a;\n}\n";
const run = (id: string, extra: { path: string; new_content: string }[] = []) =>
  resolveVerification(id, "update_prompt_text", [{ path: "src/a.ts", content: "a" }], [{ path: "src/a.ts", new_content: NEW }, ...extra], "direct_patch", "x", dir);
const untested = (): Partial<TestRunResult> => ({
  changedLineCoverage: { perFile: { "src/a.ts": { measured: true, executable: [1, 2, 3], uncovered: [1, 2, 3] } }, total: 3, covered: 0, ratio: 0, notMeasured: [] },
});
const policyFile = (body: object) => writeFileSync(join(dir, "purix.policy.json"), JSON.stringify({ schema: 1, ...body }));
const verdict = (r: Awaited<ReturnType<typeof run>>) => ("verification" in r ? r.verification : undefined);

describe("the coverage policy in purix.policy.json", () => {
  it("block in the file stops an untested change, with no environment variable set", async () => {
    policyFile({ coverage: { policy: "block", minimum: 0.9 } });
    result = untested();
    const r = await run("p-block");
    expect("ok" in r && r.ok === false).toBe(true);
    expect("reason" in r && r.reason).toContain("Stopped by the coverage policy");
    expect("reason" in r && r.reason).toContain("under the 90% minimum");
    expect("reason" in r && r.reason).toContain("purix waive add --rule coverage");
  });
  it("PURIX_COVERAGE_POLICY=warn does NOT lift the team's block: it is ignored, and the message does not offer it", async () => {
    policyFile({ coverage: { policy: "block", minimum: 0.9 } });
    process.env["PURIX_COVERAGE_POLICY"] = "warn";
    result = untested();
    const r = await run("p-env");
    expect("ok" in r && r.ok === false).toBe(true);
    const reason = "reason" in r ? String(r.reason) : "";
    expect(reason).toContain("looser than the \"block\" the team set");
    expect(reason).not.toContain("or set PURIX_COVERAGE_POLICY=warn");
  });
  it("with the default warn nothing stops and the pass carries no coverageDecision", async () => {
    policyFile({ profile: "strict" });
    result = untested();
    const r = await run("p-warn");
    expect("finalFiles" in r).toBe(true);
    expect(verdict(r)?.status === "pass" && "coverageDecision" in (verdict(r) as object)).toBe(false);
  });
  it("an off in the file is refused (looser than warn), so coverage is still asked for", async () => {
    policyFile({ coverage: { policy: "off" } });
    result = untested();
    const r = await run("p-off");
    const v = verdict(r);
    expect(v?.status === "pass" && v.changedCoverage?.uncovered).toEqual({ "src/a.ts": [1, 2, 3] });
  });
});

describe("a waiver", () => {
  it("lets the change through, records who and why on the result, and is never a clean pass", async () => {
    policyFile({ coverage: { policy: "block", minimum: 0.9 } });
    const today = new Date();
    const expires = new Date(today.getTime() + 20 * 86_400_000).toISOString().slice(0, 10);
    expect(addWaiver(dir, { rule: "coverage", path: "src/a.ts", reason: "tests arrive with the rewrite", owner: "dana", expires }, { maxDays: 180, audit: noAudit }).ok).toBe(true);
    result = untested();
    const r = await run("w-ok");
    expect("finalFiles" in r).toBe(true);
    const v = verdict(r);
    expect(v?.status === "pass" && v.coverageDecision?.wouldHaveBlocked).toBe(true);
    expect(v?.status === "pass" && v.coverageDecision?.accepted).toMatchObject({ kind: "waiver", waivers: [{ owner: "dana", reason: "tests arrive with the rewrite" }] });
    expect(v?.status === "pass" && v.changedCoverage?.uncovered).toEqual({ "src/a.ts": [1, 2, 3] }); // the uncovered lines stay on the record
  });
  it("a change cannot waive itself: a waiver file written by the change is not read", async () => {
    policyFile({ coverage: { policy: "block", minimum: 0.9 } });
    const expires = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
    const own = JSON.stringify({ schema: 1, waivers: [{ id: "w-self", rule: "coverage", reason: "trust me", owner: "agent", created: new Date().toISOString().slice(0, 10), expires }] });
    result = untested();
    const r = await run("w-self", [{ path: "purix.waivers.json", new_content: own }]);
    expect("ok" in r && r.ok === false).toBe(true);
  });
});

describe("a one-run override with a reason", () => {
  it("lifts the block, writes the reason to the audit chain, and says on the result that the policy would have stopped it", async () => {
    policyFile({ coverage: { policy: "block", minimum: 0.9 } });
    setCoverageOverride("production is down; tests follow in CHG-42");
    result = untested();
    const r = await run("o-ok");
    expect("finalFiles" in r).toBe(true);
    const v = verdict(r);
    const accepted = v?.status === "pass" ? v.coverageDecision?.accepted : undefined;
    expect(accepted).toMatchObject({ kind: "override", reason: "production is down; tests follow in CHG-42" });
    const rows = getOverrideAudits().filter((o) => o.gate_name === "CoveragePolicy");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.reason).toBe("production is down; tests follow in CHG-42");
    expect(rows[0]!.finding).toContain("Stopped by the coverage policy");
    expect(accepted && "auditId" in accepted && accepted.auditId).toBe(rows[0]!.id);
    expect(verifyOverrideAudits().ok).toBe(true); // the chain holds the same record
  });
  it("is used once: the next change in the same process is stopped again", async () => {
    policyFile({ coverage: { policy: "block", minimum: 0.9 } });
    setCoverageOverride("one time");
    result = untested();
    expect("finalFiles" in (await run("o-1"))).toBe(true);
    const second = await run("o-2");
    expect("ok" in second && second.ok === false).toBe(true);
  });
  it("an override armed while nothing blocks is not used up and leaves no audit row", async () => {
    result = {}; // fully covered or not measured: nothing blocks
    setCoverageOverride("armed for nothing");
    const r = await run("o-none");
    expect("finalFiles" in r).toBe(true);
    expect(getOverrideAudits().filter((o) => o.gate_name === "CoveragePolicy")).toHaveLength(0);
  });
});
