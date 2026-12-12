// S6.4 (round 5, session T): waivers for the security gate's lower-severity findings and for the trust gate's reasons.
// What is pinned: a waiver on a security advisory works and is recorded; a secret, an injection, a weakened test, a low-confidence abort
// and the floor can never be waived; a waiver cannot lower the trust gate below the floor; a waiver that cannot be recorded is not honoured.
import { describe, it } from "node:test";
import { expect } from "expect";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeRmSync } from "../platform/fs_retry.js";
import { addWaiver, isWaivable, loadWaivers, type LoadedWaivers, type Waiver } from "./waivers.js";
import { runSecurityGate } from "./security_gate.js";
import { securityRuleOf, type WaiverUseRecord } from "./security_waivers.js";
import { applyTrustWaivers } from "./trust_waivers.js";
import type { TrustGateInput } from "./trustgate.js";

const NOW = new Date("2026-11-29T12:00:00Z");
const w = (rule: string, extra: Partial<Waiver> = {}): Waiver => ({ id: `w-${rule}`, rule, reason: "accepted after review", owner: "ana", created: "2026-11-20", expires: "2027-01-31", ...extra });
const loaded = (...ws: Waiver[]): LoadedWaivers => ({ state: "ok", active: ws, expired: [], problems: [] });
const recorder = (): { log: WaiverUseRecord[]; audit: { record(r: WaiverUseRecord): void } } => {
  const log: WaiverUseRecord[] = [];
  return { log, audit: { record: (r) => { log.push(r); } } };
};
const tmpProject = (fn: (dir: string) => void): void => {
  const dir = mkdtempSync(join(tmpdir(), "waivers-gates-"));
  try { fn(dir); } finally { safeRmSync(dir, { recursive: true, force: true }); }
};

describe("which rules a waiver may name", () => {
  it("accepts lower-severity security advisories and the trust reasons that only ask a person", () => {
    for (const r of ["security:new-package", "security:known-vulnerability", "security:dependency-check", "security:scan-limit", "trust:no-coverage", "trust:contract-changing", "trust:no-isolation", "trust:mid-confidence"]) expect(isWaivable(r)).toBe(true);
  });
  it("refuses secrets, injection, blocking categories, weakened tests, low confidence and the floor", () => {
    for (const r of ["security:hardcoded-secret", "security:secret-exfiltration", "security:sql-injection", "security:command-code-injection", "security:malicious-package", "security:install-script", "security:dependency-source", "security:registry-change", "security:lockfile-integrity", "security:made-up", "trust:test-integrity", "trust:injection", "trust:low-confidence", "trust:floor", "floor", "secret"]) expect(isWaivable(r)).toBe(false);
  });
  it("addWaiver says so when the rule is one of those", () => {
    tmpProject((dir) => {
      const r = addWaiver(dir, { rule: "security:hardcoded-secret", reason: "x", owner: "a", expires: "2026-12-31" }, { now: NOW, maxDays: 180, audit: { record: () => {} } });
      expect(r.ok).toBe(false);
    });
  });
  it("loadWaivers ignores a file entry that names one of them", () => {
    tmpProject((dir) => {
      writeFileSync(join(dir, "purix.waivers.json"), JSON.stringify({ schema: 1, waivers: [{ ...w("trust:test-integrity") }, { ...w("trust:no-coverage") }] }));
      const l = loadWaivers(dir, NOW, 180);
      expect(l.active.map((x) => x.rule)).toEqual(["trust:no-coverage"]);
      expect(l.problems.join(" ")).toContain("no waiver can cover");
    });
  });
});

const MANIFEST_BASE = JSON.stringify({ name: "p", version: "1.0.0", dependencies: {} }, null, 2);
const MANIFEST_WITH_OVERRIDE = JSON.stringify({ name: "p", version: "1.0.0", dependencies: {}, overrides: { lodash: "4.17.21" } }, null, 2);
const files = [{ path: "package.json", content: MANIFEST_WITH_OVERRIDE, base: MANIFEST_BASE }];

describe("security gate waivers", () => {
  it("without a waiver the advisory is open (the control)", () => {
    const r = runSecurityGate(files, undefined, {});
    expect(r.ok).toBe(true);
    expect(r.advisories.map((f) => f.category)).toContain("Override Added");
  });
  it("a waiver on a Medium advisory moves it to `waived`, keeps it in `findings`, and records the use", () => {
    const rec = recorder();
    const r = runSecurityGate(files, undefined, { waivers: loaded(w(securityRuleOf("Override Added"), { path: "package.json" })), waiverAudit: rec.audit });
    expect(r.advisories.map((f) => f.category)).not.toContain("Override Added");
    expect(r.waived?.map((x) => x.finding.category)).toEqual(["Override Added"]);
    expect(r.findings.map((f) => f.category)).toContain("Override Added");
    expect(rec.log).toEqual([expect.objectContaining({ kind: "waiver_use", gate: "SecurityGate", rule: "security:override-added", owner: "ana", path: "package.json" })]);
  });
  it("a waiver for another path does not cover it", () => {
    const r = runSecurityGate(files, undefined, { waivers: loaded(w(securityRuleOf("Override Added"), { path: "other/**" })), waiverAudit: recorder().audit });
    expect(r.advisories.map((f) => f.category)).toContain("Override Added");
    expect(r.waived ?? []).toEqual([]);
  });
  it("a use that cannot be recorded is not honoured", () => {
    const r = runSecurityGate(files, undefined, { waivers: loaded(w(securityRuleOf("Override Added"))), waiverAudit: { record: () => { throw new Error("chain down"); } } });
    expect(r.advisories.map((f) => f.category)).toContain("Override Added");
    expect(r.waived ?? []).toEqual([]);
  });
  it("an expired waiver is not used", () => {
    const r = runSecurityGate(files, undefined, { waivers: { state: "ok", active: [], expired: [w(securityRuleOf("Override Added"))], problems: [] }, waiverAudit: recorder().audit });
    expect(r.advisories.map((f) => f.category)).toContain("Override Added");
  });
  it("a secret still blocks whatever the file of waivers says", () => {
const secret = [{ path: "src/a.ts", content: 'const k = "AKIAIOSFODNN7EXAMPLE1234";\nconst token = "sk_live_' + 'abcdefghijklmnopqrstuvwxyz123456";\n' }];    const rec = recorder();
    const r = runSecurityGate(secret, undefined, { waivers: loaded(w("security:hardcoded-secret"), w("secret"), w("security:sql-injection")), waiverAudit: rec.audit });
    expect(r.findings.some((f) => f.category === "Hardcoded Secret")).toBe(true);
    expect(r.ok).toBe(false);
    expect(rec.log).toEqual([]);
  });
  it("a blocking injection finding is not lifted by a waiver", () => {
    const inj = [{ path: "src/a.ts", content: 'db.query("select * from t where id=" + id);\n' }];
    const r = runSecurityGate(inj, undefined, { waivers: loaded(w("security:sql-injection")), waiverAudit: recorder().audit });
    expect(r.ok).toBe(false);
    expect(r.waived ?? []).toEqual([]);
  });
});

const trust = (over: Partial<TrustGateInput> = {}): TrustGateInput => ({ confidence: 0.9, contractChanging: false, hasCoverage: true, testIntegrity: { flagged: false }, isolation: "os-sandbox", ...over });

describe("trust gate waivers", () => {
  it("the control: a missing test asks a person", () => {
    tmpProject((dir) => {
      const r = applyTrustWaivers(trust({ hasCoverage: false }), ["src/a.ts"], loaded(), { baseDir: dir, audit: recorder().audit });
      expect(r.decision.action).toBe("human_confirm");
      expect(r.waived).toEqual([]);
    });
  });
  it("a waiver for that one reason lets it go on, says so in the reason, counts it and records it", () => {
    tmpProject((dir) => {
      const rec = recorder();
      const r = applyTrustWaivers(trust({ hasCoverage: false }), ["src/a.ts"], loaded(w("trust:no-coverage", { path: "src/**" })), { baseDir: dir, audit: rec.audit });
      expect(r.decision.action).toBe("auto_commit");
      expect(r.decision.reason).toContain("waived");
      expect(r.waived.map((x) => x.rule)).toEqual(["trust:no-coverage"]);
      expect(rec.log).toEqual([expect.objectContaining({ kind: "waiver_use", gate: "TrustGate", rule: "trust:no-coverage", owner: "ana" })]);
    });
  });
  it("every reason that applies must be waived: a waiver for one of two changes nothing", () => {
    tmpProject((dir) => {
      const rec = recorder();
      const input = trust({ hasCoverage: false, contractChanging: true });
      expect(applyTrustWaivers(input, ["src/a.ts"], loaded(w("trust:no-coverage")), { baseDir: dir, audit: rec.audit }).decision.action).toBe("human_confirm");
      expect(rec.log).toEqual([]);
      const both = applyTrustWaivers(input, ["src/a.ts"], loaded(w("trust:no-coverage"), w("trust:contract-changing")), { baseDir: dir, audit: rec.audit });
      expect(both.decision.action).toBe("auto_commit");
      expect(rec.log).toHaveLength(2);
    });
  });
  it("a waiver with a path covers the change only if every changed path matches", () => {
    tmpProject((dir) => {
      const r = applyTrustWaivers(trust({ hasCoverage: false }), ["src/a.ts", "lib/b.ts"], loaded(w("trust:no-coverage", { path: "src/**" })), { baseDir: dir, audit: recorder().audit });
      expect(r.decision.action).toBe("human_confirm");
    });
  });
  it("no waiver lowers the floor: an always-held path stays human_confirm and nothing is recorded as used", () => {
    tmpProject((dir) => {
      const rec = recorder();
      const r = applyTrustWaivers(trust({ hasCoverage: false }), [".github/workflows/ci.yml"], loaded(w("trust:no-coverage")), { baseDir: dir, audit: rec.audit });
      expect(r.decision.action).toBe("human_confirm");
      expect(r.waived).toEqual([]);
      expect(rec.log).toEqual([]);
    });
  });
  it("a project floor pattern is honoured the same way", () => {
    tmpProject((dir) => {
      writeFileSync(join(dir, "dof-patterns.json"), JSON.stringify(["src/payments/**"]));
      const rec = recorder();
      const r = applyTrustWaivers(trust({ hasCoverage: false }), ["src/payments/a.ts"], loaded(w("trust:no-coverage")), { baseDir: dir, audit: rec.audit });
      expect(r.decision.action).toBe("human_confirm");
      expect(rec.log).toEqual([]);
    });
  });
  it("weakened tests, an injection flag and a low-confidence abort are never waived", () => {
    tmpProject((dir) => {
      const all = loaded(w("trust:no-coverage"), w("trust:contract-changing"), w("trust:mid-confidence"), w("trust:no-isolation"), w("trust:test-integrity"), w("trust:injection"), w("trust:low-confidence"));
      for (const input of [trust({ testIntegrity: { flagged: true, reason: "assertion removed" } }), trust({ injectionSuspected: true }), trust({ confidence: 0.2 }), trust({ hasCoverage: false, confidence: 0.2 })]) {
        const r = applyTrustWaivers(input, ["src/a.ts"], all, { baseDir: dir, audit: recorder().audit });
        expect(r.decision.action).not.toBe("auto_commit");
        expect(r.waived).toEqual([]);
      }
    });
  });
  it("a mid-confidence change and a run with no isolation can be waived by name", () => {
    tmpProject((dir) => {
      expect(applyTrustWaivers(trust({ confidence: 0.6 }), ["src/a.ts"], loaded(w("trust:mid-confidence")), { baseDir: dir, audit: recorder().audit }).decision.action).toBe("auto_commit");
      expect(applyTrustWaivers(trust({ isolation: "none" }), ["src/a.ts"], loaded(w("trust:no-isolation")), { baseDir: dir, audit: recorder().audit }).decision.action).toBe("auto_commit");
    });
  });
  it("a use that cannot be recorded is not honoured", () => {
    tmpProject((dir) => {
      const r = applyTrustWaivers(trust({ hasCoverage: false }), ["src/a.ts"], loaded(w("trust:no-coverage")), { baseDir: dir, audit: { record: () => { throw new Error("down"); } } });
      expect(r.decision.action).toBe("human_confirm");
      expect(r.waived).toEqual([]);
    });
  });
  it("an auto_commit or an abort passes through unchanged", () => {
    tmpProject((dir) => {
      expect(applyTrustWaivers(trust(), ["src/a.ts"], loaded(), { baseDir: dir, audit: recorder().audit }).decision.action).toBe("auto_commit");
      expect(applyTrustWaivers(trust({ confidence: 0.1 }), ["src/a.ts"], loaded(), { baseDir: dir, audit: recorder().audit }).decision.action).toBe("abort");
    });
  });
});
