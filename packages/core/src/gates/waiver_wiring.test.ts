// R8-X (S6.10): the waivers are used only through the audited path, and every use is recorded.
import { createConfigStore } from "../state/config.js";
import { describe, it } from "node:test";
import { expect } from "expect";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeRmSync } from "../platform/fs_retry.js";
import type { LoadedWaivers, Waiver } from "./waivers.js";
import type { WaiverUseRecord } from "./security_waivers.js";
import type { TrustGateInput } from "./trustgate.js";
import { decideTrust, projectWaivers, waiveSecurityAdvisories, waiverLines } from "./waiver_wiring.js";

const w = (rule: string, extra: Partial<Waiver> = {}): Waiver => ({ id: `w-${rule}`, rule, reason: "accepted after review", owner: "ana", created: "2026-11-20", expires: "2027-01-31", ...extra });
const loaded = (...ws: Waiver[]): LoadedWaivers => ({ state: "ok", active: ws, expired: [], problems: [] });
const recorder = () => { const log: WaiverUseRecord[] = []; return { log, audit: { record: (r: WaiverUseRecord) => { log.push(r); } } }; };
const input = (extra: Partial<TrustGateInput> = {}): TrustGateInput => ({ confidence: 0.97, contractChanging: false, injectionSuspected: false, hasCoverage: false, testIntegrity: { flagged: false }, isolation: "network-namespace", ...extra });
const tmp = (fn: (dir: string) => void): void => { const d = mkdtempSync(join(tmpdir(), "waiver-wiring-")); try { createConfigStore(d).set("auto-commit", true); fn(d); } finally { safeRmSync(d, { recursive: true, force: true }); } };
const adv = { path: "package.json", line: 1, category: "Override Added", message: "an override was added" };

describe("decideTrust", () => {
  it("without a waiver the reason stands (the control)", () => {
    tmp((dir) => {
      const r = decideTrust(input(), ["src/a.ts"], dir, { loaded: loaded() });
      expect(r.decision.action).toBe("human_confirm");
      expect(r.waived).toEqual([]);
    });
  });
  it("a waiver for the one reason commits, says so, and records one use", () => {
    tmp((dir) => {
      const { log, audit } = recorder();
      const r = decideTrust(input(), ["src/a.ts"], dir, { loaded: loaded(w("trust:no-coverage")), audit });
      expect(r.decision.action).toBe("auto_commit");
      expect(r.decision.reason).toContain("waived by ana");
      expect(r.waived.map((x) => x.rule)).toEqual(["trust:no-coverage"]);
      expect(log.map((x) => x.rule)).toEqual(["trust:no-coverage"]);
    });
  });
  it("a later hold that keeps the change in review means nothing was waived and nothing is recorded", () => {
    tmp((dir) => {
      const { log, audit } = recorder();
      const r = decideTrust(input(), ["src/a.ts"], dir, { loaded: loaded(w("trust:no-coverage")), audit, hold: (d) => d.action === "auto_commit" ? { action: "human_confirm", reason: "escalation-authored fix" } : d });
      expect(r.decision.action).toBe("human_confirm");
      expect(r.waived).toEqual([]);
      expect(log).toEqual([]);
    });
  });
  it("a use that cannot be recorded is not honoured", () => {
    tmp((dir) => {
      const r = decideTrust(input(), ["src/a.ts"], dir, { loaded: loaded(w("trust:no-coverage")), audit: { record: () => { throw new Error("chain locked"); } } });
      expect(r.decision.action).toBe("human_confirm");
      expect(r.waived).toEqual([]);
      expect(r.notes.join(" ")).toContain("not honoured");
    });
  });
  it("never waives a weakened test, an injection flag or the floor", () => {
    tmp((dir) => {
      const all = loaded(w("trust:no-coverage"), w("trust:mid-confidence"), w("trust:contract-changing"), w("trust:no-isolation"));
      expect(decideTrust(input({ testIntegrity: { flagged: true, reason: "x" } }), ["src/a.ts"], dir, { loaded: all }).decision.action).toBe("human_confirm");
      expect(decideTrust(input({ injectionSuspected: true }), ["src/a.ts"], dir, { loaded: all }).decision.action).toBe("human_confirm");
      expect(decideTrust(input({ confidence: 0.2, hasCoverage: true }), ["src/a.ts"], dir, { loaded: all }).decision.action).toBe("abort");
      const floored = decideTrust(input(), [".github/workflows/ci.yml"], dir, { loaded: all });
      expect(floored.decision.action).toBe("human_confirm");
      expect(floored.waived).toEqual([]);
    });
  });
  it("reads the waivers of the real project when none are passed", () => {
    tmp((dir) => {
      writeFileSync(join(dir, "purix.waivers.json"), JSON.stringify({ schema: 1, waivers: [w("trust:no-coverage", { expires: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10), created: new Date().toISOString().slice(0, 10) })] }));
      expect(projectWaivers(dir).active.length).toBe(1);
    });
  });
});

describe("waiveSecurityAdvisories", () => {
  it("shows an advisory as waived only with a waiver, and records the use", () => {
    const { log, audit } = recorder();
    const none = waiveSecurityAdvisories([adv], loaded(), audit);
    expect(none.open).toEqual([adv]);
    expect(none.waived).toEqual([]);
    const some = waiveSecurityAdvisories([adv], loaded(w("security:override-added")), audit);
    expect(some.open).toEqual([]);
    expect(some.waived.map((x) => x.waiver.owner)).toEqual(["ana"]);
    expect(log.length).toBe(1);
    expect(log[0]!.gate).toBe("SecurityGate");
  });
  it("leaves it open when the use cannot be recorded, and for a category nobody may waive", () => {
    expect(waiveSecurityAdvisories([adv], loaded(w("security:override-added")), { record: () => { throw new Error("no"); } }).open).toEqual([adv]);
    const secret = { ...adv, category: "Hardcoded Secret" };
    expect(waiveSecurityAdvisories([secret], loaded(w("security:hardcoded-secret")), recorder().audit).open).toEqual([secret]);
  });
  it("words each waived item with owner, date and reason", () => {
    const lines = waiverLines([{ advisory: adv, waiver: w("security:override-added") }], [{ rule: "trust:no-coverage", waiver: w("trust:no-coverage") }]);
    expect(lines[0]).toContain("waived by ana until 2027-01-31");
    expect(lines[1]).toContain("trust:no-coverage");
  });
});

describe("writing without approval is opt-in", () => {
  it("asks a person for a high-confidence change unless the project turned it on", () => {
    const d = mkdtempSync(join(tmpdir(), "waiver-optin-"));
    try {
      const input = { confidence: 0.99, contractChanging: false, hasCoverage: true, testIntegrity: { flagged: false } };
      expect(decideTrust(input, ["src/a.ts"], d).decision.action).toBe("human_confirm");
      createConfigStore(d).set("auto-commit", true);
      expect(decideTrust(input, ["src/a.ts"], d).decision.action).toBe("auto_commit");
    } finally { safeRmSync(d, { recursive: true, force: true }); }
  });
});
