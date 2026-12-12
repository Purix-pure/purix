// P1 of the master plan (S1.3): a new component is checked the way an edited one is, in a copy, before anything is written.
//
// Before this, `create` and `purix_create` wrote the files into the real project, then compiled them, and rolled back on failure. They ran
// no security gate, no syntax pre-check and no tests, and a blocked file had already been on disk. These tests pin the new order:
// verification first, in a copy; the real project is untouched whatever the result.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { creationStatus, verifyNewComponent } from "./create_verify.js";
import { closeDb } from "../manifest/store.js";
import { registerLanguageProvider } from "../language/registry.js";
import type { LanguageProvider } from "../language/provider.js";
import type { TopologyPlan } from "../manifest/schema.js";
import { safeRmSync } from "../platform/fs_retry.js";

let cwd: string, dir: string, logs: string[], realLog: typeof console.log;
beforeEach(() => {
  cwd = process.cwd();
  dir = mkdtempSync(join(tmpdir(), "purix-create-verify-"));
  process.chdir(dir);
  logs = [];
  realLog = console.log;
  console.log = (...a: unknown[]) => { logs.push(a.join(" ")); };
});
afterEach(() => {
  console.log = realLog;
  closeDb();
  process.chdir(cwd);
  safeRmSync(dir);
});

const stubProvider = (id: string, over: Partial<LanguageProvider> = {}): LanguageProvider => ({
  id,
  minSupportedVersion: "1.0.0",
  detect: () => false,
  verify: () => ({ status: "pass", isolation: "none" }),
  runTests: () => ({ status: "pass", quarantinedFailures: [], discovery: { tests: ["a.test.ts"], uncovered: [], truncated: false } }),
  checkIdiom: () => ({ ran: true, findings: [] }),
  auditDependencies: async () => ({ pinning: [], vulnerabilities: [], ran: false }),
  getFingerprint: async () => ({}),
  ...over,
});

const planOf = (files: { path: string; content: string }[]): TopologyPlan => ({
  component_id: "widget",
  component_type: "module",
  files: files.map((f) => ({ path: f.path, purpose: "test", starter_content: f.content })),
  depends_on: [],
});

const projectFiles = (): string[] => readdirSync(dir).filter((n) => n !== ".purix");

describe("verifyNewComponent", () => {
  it("passes a clean plan and writes nothing into the real project", () => {
    registerLanguageProvider(stubProvider("cv_pass"));
    const r = verifyNewComponent(planOf([{ path: "src/widget.ts", content: "export const w = 1;\n" }]), dir, "cv_pass");
    expect(r.ok).toBe(true);
    expect(projectFiles()).toEqual([]);
    expect(existsSync(join(dir, "src"))).toBe(false);
  });

  it("stops a plan whose starter content holds a secret, before anything is written", () => {
    registerLanguageProvider(stubProvider("cv_secret"));
    const r = verifyNewComponent(planOf([{ path: "src/cfg.ts", content: 'export const key = "AKIAIOSFODNN7EXAMPLX";\n' }]), dir, "cv_secret");
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toMatch(/secret|entropy|Security gate/i);
    expect(projectFiles()).toEqual([]);
  });

  it("runs the security gate on new files (create ran none before): a SQL string-concatenation plan is stopped", () => {
    registerLanguageProvider(stubProvider("cv_sql"));
    const r = verifyNewComponent(
      planOf([{ path: "src/q.ts", content: 'export function q(db: any, userInput: string) { return db.query("SELECT * FROM users WHERE name = " + userInput); }\n' }]),
      dir,
      "cv_sql",
    );
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toMatch(/injection|Security gate|SQL/i);
    expect(projectFiles()).toEqual([]);
  });

  // The parse pre-check (verify/precheck.ts) deliberately leaves a NEW file to the compiler: with no original there is nothing that
  // proves the bundled parser agrees with the project. So for a new component the compile step is the syntax check.
  it("stops a plan that does not compile, with the compiler's message, and writes nothing", () => {
    registerLanguageProvider(stubProvider("cv_compile", { verify: () => ({ status: "fail", reason: "src/broken.ts(1,14): error TS1109: Expression expected.", errorClass: "syntax" }) }));
    const r = verifyNewComponent(planOf([{ path: "src/broken.ts", content: "export const = ;\n" }]), dir, "cv_compile");
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toContain("TS1109");
    expect(!r.ok && r.infrastructure).toBeUndefined();
    expect(projectFiles()).toEqual([]);
  });

  it("stops a plan whose tests fail, and says it was the tests", () => {
    registerLanguageProvider(stubProvider("cv_fail", { runTests: () => ({ status: "fail", reason: "1 test failed: widget adds", quarantinedFailures: [] }) }));
    const r = verifyNewComponent(planOf([{ path: "src/widget.ts", content: "export const w = 1;\n" }]), dir, "cv_fail");
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toContain("widget adds");
    expect(projectFiles()).toEqual([]);
  });

  it("reports a missing toolchain as 'could not check', with the install hint, not as a failure of the code", () => {
    registerLanguageProvider(stubProvider("cv_missing", { verify: () => ({ status: "not_installed", reason: "tsc is not installed", actionHint: "Run: purix tools install typescript" }) }));
    const r = verifyNewComponent(planOf([{ path: "src/widget.ts", content: "export const w = 1;\n" }]), dir, "cv_missing");
    expect(r.ok).toBe(false);
    expect(!r.ok && r.infrastructure?.kind).toBe("not_installed");
    expect(!r.ok && r.infrastructure?.actionHint).toContain("purix tools install");
    expect(projectFiles()).toEqual([]);
  });

  it("carries what was not tested through to the caller", () => {
    registerLanguageProvider(stubProvider("cv_untested", { runTests: () => ({ status: "no_tests", reason: "none", quarantinedFailures: [], discovery: { tests: [], uncovered: ["src/widget.ts"], truncated: false } }) }));
    const r = verifyNewComponent(planOf([{ path: "src/widget.ts", content: "export const w = 1;\n" }]), dir, "cv_untested");
    expect(r.ok).toBe(true);
    expect(r.ok && r.verification.notTested).toEqual(["src/widget.ts"]);
  });
});

describe("creationStatus", () => {
  it("is 'pass' only when tests exercised every file", () => {
    registerLanguageProvider(stubProvider("cs_pass"));
    const ok = verifyNewComponent(planOf([{ path: "src/widget.ts", content: "export const w = 1;\n" }]), dir, "cs_pass");
    expect(ok.ok && creationStatus(ok.verification)).toBe("pass");
  });

  it("stays 'pending' when any file was not tested, so a green mark never means more than what ran", () => {
    registerLanguageProvider(stubProvider("cs_pending", { runTests: () => ({ status: "no_tests", reason: "none", quarantinedFailures: [], discovery: { tests: [], uncovered: ["src/widget.ts"], truncated: false } }) }));
    const r = verifyNewComponent(planOf([{ path: "src/widget.ts", content: "export const w = 1;\n" }]), dir, "cs_pending");
    expect(r.ok && creationStatus(r.verification)).toBe("pending");
  });

  it("stays 'pending' when a file's language has no checker (nothing ran on it)", () => {
    expect(creationStatus({ status: "pass", idiomFindings: [], isolation: "none", notChecked: ["a.rs"] })).toBe("pending");
  });
});
