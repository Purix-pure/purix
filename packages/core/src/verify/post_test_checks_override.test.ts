// R4-E2 (S4.1): a coverage `block` has two audited ways past it, and neither is silent.
//   1. a waiver (purix.waivers.json: reason, owner, end date), which must cover EVERY file with lines no test ran;
//   2. a one-run override with a reason, whose reason is written to the audit record first (when that fails, the block stands).
// Both give back a decision that says the policy WOULD have stopped the change and who accepted it. Neither is a pass.
import { describe, it, afterEach, beforeEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeRmSync } from "../platform/fs_retry.js";
import { runPostTestChecks, type PostTestInput } from "./post_test_checks.js";
import { setCoverageOverride } from "./coverage_policy.js";
import { mutationSetting } from "./mutation_run.js";
import { addWaiver, loadWaivers, type WaiverAudit } from "../gates/waivers.js";
import { loadProjectPolicy, PROJECT_POLICY_FILE } from "../config/project_policy.js";
import type { ChangedCoverageSummary } from "./changed_line_coverage.js";

const noAudit: WaiverAudit = { record() {} };
const dirs: string[] = [];
const tmp = (): string => { const d = mkdtempSync(join(tmpdir(), "post-test-")); dirs.push(d); return d; };
afterEach(() => { setCoverageOverride(undefined); while (dirs.length) safeRmSync(dirs.pop()!, { recursive: true, force: true }); });

const two: ChangedCoverageSummary = { covered: 4, total: 10, ratio: 0.4, uncovered: { "src/a.ts": [1, 2, 3], "legacy/b.ts": [5, 6, 7] }, notMeasured: [] };
const one: ChangedCoverageSummary = { covered: 4, total: 10, ratio: 0.4, uncovered: { "src/a.ts": [1, 2, 3] }, notMeasured: [] };
const BLOCK = { policy: "block" as const, minimum: 0.75 };
const base = (over: Partial<PostTestInput> = {}): PostTestInput => ({ root: "/not/used", coverage: one, changedLines: {}, testFiles: [], testRunMs: 1, settings: BLOCK, mutationOn: false, takeOverride: () => undefined, ...over });
const today = new Date("2026-11-29T00:00:00Z");
const waive = (dir: string, rule: string, path?: string, expires = "2026-12-20", owner = "dana") =>
  addWaiver(dir, { rule, reason: "legacy module, tests come with the rewrite", owner, expires, ...(path ? { path } : {}) }, { maxDays: 180, now: today, audit: noAudit });

describe("without a waiver or an override", () => {
  it("a block stands and carries the way out", () => {
    const r = runPostTestChecks(base());
    expect(r.block).toContain("Stopped by the coverage policy");
    expect(r.block).toContain("purix waive add --rule coverage");
    expect(r.coverageDecision?.action).toBe("block");
  });
});

describe("a waiver", () => {
  it("covering the file lifts the block, and the result says it would have stopped, by whom, why and until when", () => {
    const dir = tmp();
    expect(waive(dir, "coverage", "src/a.ts").ok).toBe(true);
    const r = runPostTestChecks(base({ projectDir: dir, now: today }));
    expect(r.block).toBeUndefined();
    expect(r.coverageDecision).toMatchObject({ action: "warn", wouldHaveBlocked: true });
    expect(r.coverageDecision?.accepted).toMatchObject({ kind: "waiver", waivers: [{ owner: "dana", expires: "2026-12-20", reason: "legacy module, tests come with the rewrite" }] });
    expect(r.coverageDecision?.message).toContain("would have stopped this change");
    expect(r.coverageDecision?.message).toContain("Not a pass");
  });
  it("with no path it covers the rule everywhere", () => {
    const dir = tmp();
    waive(dir, "coverage");
    expect(runPostTestChecks(base({ projectDir: dir, now: today, coverage: two })).block).toBeUndefined();
  });
  it("must cover EVERY file with lines no test ran: one file left open keeps the block, and says which", () => {
    const dir = tmp();
    waive(dir, "coverage", "legacy/**");
    const r = runPostTestChecks(base({ projectDir: dir, now: today, coverage: two }));
    expect(r.block).toContain("Stopped by the coverage policy");
    expect(r.block).toContain("a waiver covers legacy/b.ts but not src/a.ts");
  });
  it("a waiver for another rule does nothing", () => {
    const dir = tmp();
    waive(dir, "licence");
    expect(runPostTestChecks(base({ projectDir: dir, now: today })).block).toBeDefined();
  });
  it("an expired waiver is not honoured, and the block says it ended", () => {
    const dir = tmp();
    waive(dir, "coverage", undefined, "2026-12-01");
    const r = runPostTestChecks(base({ projectDir: dir, now: new Date("2026-12-05T00:00:00Z") }));
    expect(r.block).toContain("ended and is no longer honoured");
  });
  it("is read from the REAL project: a change that writes a waiver into its own copy cannot waive itself", () => {
    const real = tmp();
    const copy = tmp();
    waive(copy, "coverage"); // the "change" added this file to the verification copy
    const r = runPostTestChecks(base({ root: copy, projectDir: real, now: today }));
    expect(r.block).toBeDefined();
  });
  it("a waiver the profile's cap does not allow is not honoured", () => {
    const dir = tmp();
    writeFileSync(join(dir, PROJECT_POLICY_FILE), JSON.stringify({ schema: 1, profile: "strict" })); // strict: 90 days at most
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "purix.waivers.json"), JSON.stringify({ schema: 1, waivers: [{ id: "w-x", rule: "coverage", reason: "r", owner: "o", created: "2026-11-29", expires: "2027-11-28" }] }));
    const r = runPostTestChecks(base({ projectDir: dir, now: today }));
    expect(r.block).toBeDefined();
    expect(loadWaivers(dir, today, loadProjectPolicy(dir).settings.waiverMaxDays).problems.join(" ")).toContain("longer than");
  });
});

describe("a one-run override with a reason", () => {
  it("is audited first, lifts the block, and is recorded with the entry's id", () => {
    const logged: { gate: string; reason: string; finding: string }[] = [];
    const r = runPostTestChecks(base({ takeOverride: () => "hotfix for the outage", audit: (gate, reason, finding) => { logged.push({ gate, reason, finding }); return { id: "ovr_1" }; } }));
    expect(r.block).toBeUndefined();
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ gate: "CoveragePolicy", reason: "hotfix for the outage" });
    expect(logged[0]!.finding).toContain("Stopped by the coverage policy");
    expect(r.coverageDecision).toMatchObject({ action: "warn", wouldHaveBlocked: true, accepted: { kind: "override", reason: "hotfix for the outage", auditId: "ovr_1" } });
  });
  it("when the audit record cannot be written the block STANDS", () => {
    const r = runPostTestChecks(base({ takeOverride: () => "a reason", audit: () => { throw new Error("database is locked"); } }));
    expect(r.block).toContain("Stopped by the coverage policy");
    expect(r.block).toContain("could not be written to the audit record (database is locked), so the block stands");
  });
  it("is used once: the second block in the same run is not lifted by the same reason", () => {
    setCoverageOverride("one time only");
    const audit = () => ({ id: "ovr_2" });
    const first = runPostTestChecks({ ...base({ takeOverride: undefined, audit }) });
    const second = runPostTestChecks({ ...base({ takeOverride: undefined, audit }) });
    expect(first.block).toBeUndefined();
    expect(second.block).toBeDefined();
  });
  it("a waiver is tried first and leaves the armed override unused", () => {
    const dir = tmp();
    waive(dir, "coverage");
    let taken = 0;
    const r = runPostTestChecks(base({ projectDir: dir, now: today, takeOverride: () => { taken++; return "x"; } }));
    expect(r.coverageDecision?.accepted?.kind).toBe("waiver");
    expect(taken).toBe(0);
  });
  it("is never read when nothing blocks", () => {
    let taken = 0;
    const r = runPostTestChecks(base({ settings: { policy: "warn", minimum: 0.75 }, takeOverride: () => { taken++; return "x"; } }));
    expect(r.block).toBeUndefined();
    expect(taken).toBe(0);
    expect(r.coverageDecision?.wouldHaveBlocked).toBeUndefined();
  });
});

describe("the mutation switch reads the profile", () => {
  let saved: string | undefined;
  beforeEach(() => { saved = process.env["PURIX_MUTATION_CHECK"]; delete process.env["PURIX_MUTATION_CHECK"]; });
  afterEach(() => { if (saved === undefined) delete process.env["PURIX_MUTATION_CHECK"]; else process.env["PURIX_MUTATION_CHECK"] = saved; });
  const withPolicy = (file: object | null): ReturnType<typeof loadProjectPolicy> => {
    const dir = tmp();
    if (file) writeFileSync(join(dir, PROJECT_POLICY_FILE), JSON.stringify({ schema: 1, ...file }));
    return loadProjectPolicy(dir);
  };
  const ran = (policy: ReturnType<typeof loadProjectPolicy>): boolean => {
    let called = false;
    runPostTestChecks({ ...base({ settings: { policy: "warn", minimum: 0.75 } }), mutationOn: undefined, policy, changedLines: { "src/a.ts": [1] }, testFiles: ["src/a.test.ts"], runMutation: () => { called = true; return { tried: 0, killed: 0, survived: [], errored: 0, timedOut: 0, notRun: 0, invalid: 0, ms: 0 }; } });
    return called;
  };
  it("is off with no file and on when the team's file says report", () => {
    expect(ran(withPolicy(null))).toBe(false);
    expect(ran(withPolicy({ mutation_check: "report" }))).toBe(true);
  });
});

describe("mutationSetting: the profile, then the environment over it", () => {
  const env = (v?: string) => () => v;
  const file = (body: object | null) => {
    const dir = tmp();
    if (body) writeFileSync(join(dir, PROJECT_POLICY_FILE), JSON.stringify({ schema: 1, ...body }));
    return loadProjectPolicy(dir);
  };
  it("with no file and no variable it is off", () => expect(mutationSetting(undefined, env())).toBe("off"));
  it("the variable turns it on where the file says nothing, in any of the old spellings", () => {
    for (const v of ["report", "1", "on", "true", "REPORT"]) expect(mutationSetting(file(null), env(v))).toBe("report");
  });
  it("the variable can turn it off where the file did not turn it on", () => expect(mutationSetting(file(null), env("off"))).toBe("off"));
  it("the file's report is not undone by the variable saying off", () => {
    for (const v of ["off", "0", "false"]) expect(mutationSetting(file({ mutation_check: "report" }), env(v))).toBe("report");
  });
  it("a value it does not recognise is no opinion: the profile decides", () => {
    expect(mutationSetting(file({ mutation_check: "report" }), env("maybe"))).toBe("report");
    expect(mutationSetting(file(null), env("maybe"))).toBe("off");
  });
});
