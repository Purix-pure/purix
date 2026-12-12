// R3-E through the real funnel (resolveVerification -> verifyInSandbox -> events), with the provider's three checks stubbed so no compiler
// or runner is needed. S4.1: the coverage policy (warn by default, block only when set). S4.2: the optional mutation check. S4.3: a failure
// that also fails on the unmodified code is carried into the result and recorded, not hidden.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveVerification } from "./resolve_verification.js";
import { closeDb } from "../manifest/store.js";
import { listEvents } from "../manifest/events.js";
import { typescriptProvider } from "../language/providers/typescript.js";
import type { RunTestsOptions, TestRunResult } from "../verify/tests.js";
import { safeRmSync } from "../platform/fs_retry.js";

let cwd: string, dir: string, realLog: typeof console.log;
const ENV = ["PURIX_COVERAGE_POLICY", "PURIX_COVERAGE_MIN", "PURIX_MUTATION_CHECK"] as const;
let savedEnv: Record<string, string | undefined>;
const real = { verify: typescriptProvider.verify, runTests: typescriptProvider.runTests, checkIdiom: typescriptProvider.checkIdiom };
let asked: RunTestsOptions["coverage"] | "not-called";
let result: Partial<TestRunResult>;

beforeEach(() => {
  cwd = process.cwd(); dir = mkdtempSync(join(tmpdir(), "purix-r3e-")); process.chdir(dir);
  realLog = console.log; console.log = () => {};
  savedEnv = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
  for (const k of ENV) delete process.env[k];
  asked = "not-called"; result = {};
  typescriptProvider.verify = () => ({ status: "pass", isolation: "none" });
  typescriptProvider.runTests = (_c, _f, _d, o) => { asked = o?.coverage; return { status: "pass", quarantinedFailures: [], discovery: { tests: ["src/a.test.ts"], uncovered: [], truncated: false }, ...result }; };
  typescriptProvider.checkIdiom = () => ({ ran: true, findings: [] });
});
afterEach(() => {
  Object.assign(typescriptProvider, real);
  for (const k of ENV) { if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k]; }
  console.log = realLog; closeDb(); process.chdir(cwd); safeRmSync(dir);
});

const NEW = "export function f(a: number) {\n  if (a > 1) return a * 2;\n  return a;\n}\n";
const run = (id: string) => resolveVerification(id, "update_prompt_text", [{ path: "src/a.ts", content: "a" }], [{ path: "src/a.ts", new_content: NEW }], "direct_patch", "x", dir);
const untested = (): Partial<TestRunResult> => ({
  changedLineCoverage: { perFile: { "src/a.ts": { measured: true, executable: [1, 2, 3], uncovered: [1, 2, 3] } }, total: 3, covered: 0, ratio: 0, notMeasured: [] },
});
const reviews = (id: string) => listEvents({ kind: "change_review", componentId: id });

describe("S4.1 coverage policy through the funnel", () => {
  it("by default (warn) an untested new function passes, is named, and is recorded as a finding", async () => {
    result = untested();
    const r = await run("c-warn");
    expect("finalFiles" in r).toBe(true);
    const v = "verification" in r ? r.verification : undefined;
    expect(v?.status === "pass" && v.changedCoverage?.uncovered).toEqual({ "src/a.ts": [1, 2, 3] });
    const ev = reviews("c-warn");
    expect(ev).toHaveLength(1);
    expect(ev[0]!.detail["rules"]).toEqual({ changed_lines_no_test_ran: 3 });
    expect(ev[0]!.detail["source"]).toBe("verification");
  });
  it("block STOPS that same change, with the reason, and sends nothing to repair; the stop is an audited verification_failure", async () => {
    process.env["PURIX_COVERAGE_POLICY"] = "block";
    result = untested();
    const r = await run("c-block");
    expect("ok" in r && r.ok === false).toBe(true);
    expect("reason" in r && r.reason).toContain("Stopped by the coverage policy");
    expect("reason" in r && r.reason).toContain("src/a.ts:1,2,3");
    const failures = listEvents({ kind: "verification_failure", componentId: "c-block" });
    expect(failures).toHaveLength(1);
    expect(String(failures[0]!.detail["reason"])).toContain("PURIX_COVERAGE_POLICY=warn");
  });
  it("block lets a change through when its tests ran the changed lines", async () => {
    process.env["PURIX_COVERAGE_POLICY"] = "block";
    result = { changedLineCoverage: { perFile: { "src/a.ts": { measured: true, executable: [1, 2, 3], uncovered: [] } }, total: 3, covered: 3, ratio: 1, notMeasured: [] } };
    const r = await run("c-ok");
    expect("finalFiles" in r).toBe(true);
    expect(reviews("c-ok")).toHaveLength(0); // nothing noticed, nothing recorded
  });
  it("block cannot be passed by a runner that measured nothing, and does not stop on it either: it is 'not checked'", async () => {
    process.env["PURIX_COVERAGE_POLICY"] = "block";
    result = { coverageNotMeasured: "no producer for this runner" };
    const r = await run("c-nm");
    expect("finalFiles" in r).toBe(true);
    const v = "verification" in r ? r.verification : undefined;
    expect(v?.status === "pass" && v.changedCoverage?.ratio).toBeUndefined();
    expect(reviews("c-nm")[0]!.detail["not_checked"]).toBe(1);
  });
  it("off asks the runner for no coverage at all", async () => {
    process.env["PURIX_COVERAGE_POLICY"] = "off";
    result = untested();
    const r = await run("c-off");
    expect(asked).toBeUndefined();
    const v = "verification" in r ? r.verification : undefined;
    expect(v?.status === "pass" && v.changedCoverage).toBeUndefined();
  });
  it("the default still asks for coverage, exactly as before this change", async () => {
    await run("c-default");
    expect(asked).not.toBeUndefined();
    expect(asked).not.toBe("not-called");
  });
});

describe("S4.3 a failure that also fails on the unmodified code is shown, not hidden", () => {
  it("the result carries it and the event records it", async () => {
    result = { preExistingFailures: ["slow network test"] };
    const r = await run("c-pre");
    const v = "verification" in r ? r.verification : undefined;
    expect(v?.status === "pass" && v.preExistingFailures).toEqual(["slow network test"]);
    expect(reviews("c-pre")[0]!.detail["rules"]).toEqual({ pre_existing_test_failure: 1 });
  });
  it("a pass with none leaves the field out", async () => {
    const r = await run("c-none");
    const v = "verification" in r ? r.verification : undefined;
    expect(v?.status === "pass" && "preExistingFailures" in v).toBe(false);
  });
});

describe("S4.2 mutation check through the funnel", () => {
  it("is off by default: no field, no event", async () => {
    const r = await run("m-off");
    const v = "verification" in r ? r.verification : undefined;
    expect(v?.status === "pass" && "mutation" in v).toBe(false);
  });
  it("on, with no runner it can use, it says NOT CHECKED rather than passing silently, and the pass is unchanged", async () => {
    process.env["PURIX_MUTATION_CHECK"] = "report";
    const r = await run("m-on");
    expect("finalFiles" in r).toBe(true);
    const v = "verification" in r ? r.verification : undefined;
    const m = v?.status === "pass" ? v.mutation : undefined;
    expect(m).toBeDefined();
    expect(m!.tried).toBe(0);
    expect(m!.note).toMatch(/^not checked:/);
    expect(reviews("m-on")[0]!.detail["not_checked"]).toBeGreaterThan(0);
  });
});
