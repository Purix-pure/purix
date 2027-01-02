// R10-Z task 3: when a waiver neutralises one reason and a second reason remains, the decision names the remaining reason.
// Round 9 found it by hand: with mid confidence waived and no isolation still applying, a person was asked to approve with no word that a second
// reason existed. A waiver neutralises the reason it names; this makes the output say which reason is left. The decision itself is unchanged.
import { createConfigStore } from "../state/config.js";
import { describe, it } from "node:test";
import { expect } from "expect";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeRmSync } from "../platform/fs_retry.js";
import type { LoadedWaivers, Waiver } from "./waivers.js";
import type { WaiverUseRecord } from "./security_waivers.js";
import type { TrustGateInput } from "./trustgate.js";
import { decideTrust } from "./waiver_wiring.js";

const w = (rule: string, extra: Partial<Waiver> = {}): Waiver => ({ id: `w-${rule}`, rule, reason: "accepted after review", owner: "ana", created: "2026-11-20", expires: "2027-12-31", ...extra });
const loaded = (...ws: Waiver[]): LoadedWaivers => ({ state: "ok", active: ws, expired: [], problems: [] });
const recorder = () => { const log: WaiverUseRecord[] = []; return { log, audit: { record: (r: WaiverUseRecord) => { log.push(r); } } }; };
const base: TrustGateInput = { confidence: 0.5, contractChanging: false, injectionSuspected: false, hasCoverage: true, testIntegrity: { flagged: false }, isolation: "none" };
const tmp = (fn: (dir: string) => void): void => { const d = mkdtempSync(join(tmpdir(), "waiver-remaining-")); try { createConfigStore(d).set("auto-commit", true); fn(d); } finally { safeRmSync(d, { recursive: true, force: true }); } };

describe("decideTrust: the reason that remains after a partial waiver", () => {
  it("mid confidence waived, no isolation still applies: the decision names no isolation and records nothing", () => {
    tmp((dir) => {
      const { log, audit } = recorder();
      const r = decideTrust(base, ["src/a.ts"], dir, { loaded: loaded(w("trust:mid-confidence")), audit });
      expect(r.decision.action).toBe("human_confirm");
      expect(r.waived).toEqual([]);
      expect(log).toEqual([]);
      expect(r.decision.reason).toMatch(/trust:mid-confidence/);
      expect(r.decision.reason).toMatch(/trust:no-isolation still applies/);
      expect(r.notes.join(" ")).toMatch(/trust:no-isolation/);
    });
  });
  it("both waived: it commits and there is nothing left to name", () => {
    tmp((dir) => {
      const { audit } = recorder();
      const r = decideTrust(base, ["src/a.ts"], dir, { loaded: loaded(w("trust:mid-confidence"), w("trust:no-isolation")), audit });
      expect(r.decision.action).toBe("auto_commit");
      expect(r.decision.reason).not.toMatch(/still applies/);
    });
  });
  it("no trust waiver at all: the reason is as before, with no remaining-reason text", () => {
    tmp((dir) => {
      const r = decideTrust(base, ["src/a.ts"], dir, { loaded: loaded() });
      expect(r.decision.action).toBe("human_confirm");
      expect(r.decision.reason).not.toMatch(/still applies/);
    });
  });
  it("a waiver for a reason that does not apply names nothing", () => {
    tmp((dir) => {
      const r = decideTrust(base, ["src/a.ts"], dir, { loaded: loaded(w("trust:contract-changing")) });
      expect(r.decision.action).toBe("human_confirm");
      expect(r.decision.reason).not.toMatch(/still applies/);
    });
  });
  it("a reason no waiver can cover (a flagged test) still needs a person after a partial waiver", () => {
    tmp((dir) => {
      const r = decideTrust({ ...base, testIntegrity: { flagged: true, reason: "a test was weakened" } }, ["src/a.ts"], dir, { loaded: loaded(w("trust:mid-confidence")) });
      expect(r.decision.action).not.toBe("auto_commit");
    });
  });
});
