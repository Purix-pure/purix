// R9-X2 (S6.10, second half): what a security waiver can and cannot do at the sandbox gate.
// Every waivable security category is Low or Medium, and those never block. So a waiver cannot lift a block here, and the sandbox
// does not record a use: the door that shows the advisories is the one place a use is recorded (waiveSecurityAdvisories), once.
// The waivers are read from the REAL project, never from the copy being verified.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyInSandbox } from "./sandbox.js";
import { closeDb } from "../manifest/store.js";
import { registerLanguageProvider } from "../language/registry.js";
import type { LanguageProvider } from "../language/provider.js";
import { safeRmSync } from "../platform/fs_retry.js";
import { projectWaivers, waiveSecurityAdvisories } from "../gates/waiver_wiring.js";
import type { WaiverUseRecord } from "../gates/security_waivers.js";
import { readAuditChain } from "../security/audit_tamper_evidence.js";

const provider: LanguageProvider = {
  id: "wvsand", minSupportedVersion: "1.0.0", detect: () => false,
  verify: () => ({ status: "pass", isolation: "none" }),
  runTests: () => ({ status: "pass", quarantinedFailures: [] }),
  checkIdiom: () => ({ ran: true, findings: [] }),
  auditDependencies: async () => ({ pinning: [], vulnerabilities: [], ran: false }),
  getFingerprint: async () => ({}),
};

let cwd: string, dir: string;
beforeEach(() => { cwd = process.cwd(); dir = mkdtempSync(join(tmpdir(), "purix-wvsand-")); process.chdir(dir); registerLanguageProvider(provider); });
afterEach(() => { closeDb(); process.chdir(cwd); safeRmSync(dir); });

const day = (offset: number): string => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const LIVE = { created: day(-5), expires: day(30) };
const GONE = { created: day(-60), expires: day(-10) };
const waiverFile = (rules: string[], when: { created: string; expires: string }): string =>
  JSON.stringify({ schema: 1, waivers: rules.map((rule, i) => ({ id: `w${i}`, rule, reason: "accepted after review", owner: "ana", ...when })) });
const ALL = ["security:dependency-check", "security:known-vulnerability", "security:new-package", "security:override-added"];
const run = (changes: { path: string; new_content: string }[]) => verifyInSandbox("c", changes, dir, "wvsand");
const DEP = JSON.stringify({ name: "x", version: "1.0.0", dependencies: { "left-padder": "1.2.3" } }, null, 2) + "\n";
const uses = (): number => { try { return readAuditChain().rows.filter((r) => String((r as { payload?: unknown }).payload ?? "").includes("waiver_use")).length; } catch { return 0; } };

describe("security waivers at the sandbox gate", () => {
  it("a change the gate blocks is not rescued by a waiver for every waivable category, and no use is recorded", () => {
    writeFileSync(join(dir, "purix.waivers.json"), waiverFile(ALL, LIVE));
    const r = run([{ path: "src/new.ts", new_content: "exec(cmd, cb);\n" }]);
    expect(r.status).toBe("fail");
    if (r.status === "fail") expect(r.policyBlock).toBe(true);
    expect(uses()).toBe(0);
  });

  it("an advisory comes back from the sandbox whole; the door records the waiver once", () => {
    writeFileSync(join(dir, "purix.waivers.json"), waiverFile(["security:dependency-check"], LIVE));
    const r = run([{ path: "package.json", new_content: DEP }]);
    expect(r.status).toBe("pass");
    expect(r.status).toBe("pass");
    if (r.status !== "pass") return;
    const advisories = r.securityAdvisories ?? [];
    expect(advisories.length).toBeGreaterThan(0);
    expect(uses()).toBe(0);
    const log: WaiverUseRecord[] = [];
    const split = waiveSecurityAdvisories(advisories, projectWaivers(dir), { record: (x) => { log.push(x); } });
    expect(split.waived.length).toBe(advisories.length);
    expect(split.open).toEqual([]);
    expect(log.length).toBe(advisories.length);
  });

  it("a waiver file carried in the change (the copy being verified) waives nothing", () => {
    const r = run([{ path: "package.json", new_content: DEP }, { path: "purix.waivers.json", new_content: waiverFile(["security:dependency-check"], LIVE) }]);
    expect(r.status).toBe("pass");
    if (r.status !== "pass") return;
    const advisories = r.securityAdvisories ?? [];
    expect(advisories.length).toBeGreaterThan(0);
    const split = waiveSecurityAdvisories(advisories, projectWaivers(dir), { record: () => { throw new Error("must not record"); } });
    expect(split.waived).toEqual([]);
    expect(split.open.length).toBe(advisories.length);
  });

  it("an expired waiver changes nothing", () => {
    writeFileSync(join(dir, "purix.waivers.json"), waiverFile(["security:dependency-check"], GONE));
    const r = run([{ path: "package.json", new_content: DEP }]);
    expect(r.status).toBe("pass");
    if (r.status !== "pass") return;
    const split = waiveSecurityAdvisories(r.securityAdvisories ?? [], projectWaivers(dir), { record: () => { throw new Error("must not record"); } });
    expect(split.waived).toEqual([]);
    expect(split.open.length).toBe((r.securityAdvisories ?? []).length);
  });
});
