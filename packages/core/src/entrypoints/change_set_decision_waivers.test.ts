// R8-X (S6.10): a set's trust decision uses the audited waivers, shows what was waived, and records a use only when it decided the outcome.
import { createConfigStore } from "../state/config.js";
import { describe, it } from "node:test";
import { expect } from "expect";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeRmSync } from "../platform/fs_retry.js";
import type { LoadedWaivers, Waiver } from "../gates/waivers.js";
import type { WaiverUseRecord } from "../gates/security_waivers.js";
import { buildGroupedDiff, decideChangeSet } from "./change_set_decision.js";
import type { AppliedStep } from "./change_set_apply.js";
import type { PassedVerification } from "./change_set_verify.js";

const w = (rule: string): Waiver => ({ id: `w-${rule}`, rule, reason: "accepted after review", owner: "ana", created: "2026-11-20", expires: "2027-01-31" });
const loaded = (...ws: Waiver[]): LoadedWaivers => ({ state: "ok", active: ws, expired: [], problems: [] });
const rec = () => { const log: WaiverUseRecord[] = []; return { log, audit: { record: (r: WaiverUseRecord) => { log.push(r); } } }; };
const modifyStep = (path: string): AppliedStep => ({
  id: "s1", operation: "modify", componentId: "c1", instruction: "x", changes: [{ path, before: "a", after: "b" }], reviewLines: [], reviewFindings: [],
  testIntegrity: { flagged: false, findings: [] }, language: "typescript", entry: { files: [path] } as AppliedStep["entry"],
  verdict: { operation: "modify", confidence: 0.97, contractChanging: false, injectionSuspected: false }, notes: [],
});
const createStep: AppliedStep = { id: "s2", operation: "create", componentId: "n", instruction: "y", changes: [], reviewLines: [], reviewFindings: [], testIntegrity: { flagged: false, findings: [] }, language: "typescript", notes: [] };
const verified = (extra: object = {}): PassedVerification => ({ status: "pass", isolation: "network-namespace", idiomFindings: [], ...extra } as unknown as PassedVerification);
const project = (fn: (dir: string) => void): void => { const d = mkdtempSync(join(tmpdir(), "set-waivers-")); try { createConfigStore(d).set("auto-commit", true); mkdirSync(join(d, "src")); fn(d); } finally { safeRmSync(d, { recursive: true, force: true }); } };

describe("change set decision and waivers", () => {
  it("without a waiver a modify step with no test asks a person (the control)", () => {
    project((dir) => {
      const d = decideChangeSet({ steps: [modifyStep("src/a.ts")], verification: verified(), baseDir: dir, injectionSightings: [], waivers: loaded() });
      expect(d.action).toBe("human_confirm");
      expect(d.waived).toBeUndefined();
    });
  });
  it("a waiver for that one reason commits the set, is shown in the diff and recorded once", () => {
    project((dir) => {
      const { log, audit } = rec();
      const steps = [modifyStep("src/a.ts")];
      const d = decideChangeSet({ steps, verification: verified(), baseDir: dir, injectionSightings: [], waivers: loaded(w("trust:no-coverage")), waiverAudit: audit });
      expect(d.action).toBe("auto_commit");
      expect(d.waived?.map((x) => x.rule)).toEqual(["trust:no-coverage"]);
      expect(log.length).toBe(1);
      expect(buildGroupedDiff(steps, verified(), d, []).text).toContain("waived by ana until 2027-01-31");
    });
  });
  it("a set that still asks (it holds a create step) shows no waiver and records none", () => {
    project((dir) => {
      const { log, audit } = rec();
      const d = decideChangeSet({ steps: [modifyStep("src/a.ts"), createStep], verification: verified(), baseDir: dir, injectionSightings: [], waivers: loaded(w("trust:no-coverage")), waiverAudit: audit });
      expect(d.action).toBe("human_confirm");
      expect(d.waived).toBeUndefined();
      expect(d.perStep[0]!.reason).not.toContain("waived by");
      expect(log).toEqual([]);
    });
  });
  it("the floor still holds a waived step", () => {
    project((dir) => {
      mkdirSync(join(dir, ".github", "workflows"), { recursive: true });
      writeFileSync(join(dir, ".github", "workflows", "ci.yml"), "x");
      const { log, audit } = rec();
      const d = decideChangeSet({ steps: [modifyStep(".github/workflows/ci.yml")], verification: verified(), baseDir: dir, injectionSightings: [], waivers: loaded(w("trust:no-coverage")), waiverAudit: audit });
      expect(d.action).toBe("human_confirm");
      expect(log).toEqual([]);
    });
  });
  it("a security note is shown as waived only with a waiver, and the use is recorded", () => {
    project((dir) => {
      const adv = { path: "package.json", line: 1, category: "Override Added", message: "an override was added" };
      const { log, audit } = rec();
      const none = decideChangeSet({ steps: [createStep], verification: verified({ securityAdvisories: [adv] }), baseDir: dir, injectionSightings: [], waivers: loaded(), waiverAudit: audit });
      expect(none.securityWaived).toBeUndefined();
      const some = decideChangeSet({ steps: [createStep], verification: verified({ securityAdvisories: [adv] }), baseDir: dir, injectionSightings: [], waivers: loaded(w("security:override-added")), waiverAudit: audit });
      expect(some.securityWaived?.length).toBe(1);
      expect(log.map((r) => r.gate)).toEqual(["SecurityGate"]);
    });
  });
});
