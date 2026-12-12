// S6.4: waivers. A finding accepted for a named reason, owner and expiry date. Waived is not passed; expired is not honoured.
import { describe, it } from "node:test";
import { expect } from "expect";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeRmSync } from "../platform/fs_retry.js";
import { WAIVERS_FILE, addWaiver, applyWaivers, isWaivable, loadWaivers, removeWaiver, type WaiverAudit } from "./waivers.js";

const NOW = new Date("2026-11-28T12:00:00Z");
const withDir = (fn: (dir: string, audit: WaiverAudit & { log: object[] }) => void) => {
  const dir = mkdtempSync(join(tmpdir(), "waivers-"));
  const log: object[] = [];
  try {
    fn(dir, { record: (e) => { log.push(e); }, log });
  } finally {
    safeRmSync(dir, { recursive: true, force: true });
  }
};
const input = { rule: "licence", path: "package.json", reason: "legal approved this package on 2026-11-20", owner: "ana", expires: "2027-01-31" };

describe("addWaiver", () => {
  it("writes the file and records the decision in the audit chain", () => {
    withDir((dir, audit) => {
      const r = addWaiver(dir, input, { now: NOW, audit, maxDays: 180 });
      expect(r.ok).toBe(true);
      const stored = JSON.parse(readFileSync(join(dir, WAIVERS_FILE), "utf8"));
      expect(stored.waivers).toHaveLength(1);
      expect(stored.waivers[0]).toMatchObject({ rule: "licence", owner: "ana", expires: "2027-01-31", created: "2026-11-28" });
      expect(audit.log).toEqual([expect.objectContaining({ kind: "waiver", action: "add", rule: "licence", owner: "ana", expires: "2027-01-31" })]);
    });
  });
  it("refuses a missing reason, owner or expiry, a past date, and one past the cap", () => {
    withDir((dir, audit) => {
      for (const bad of [{ ...input, reason: " " }, { ...input, owner: "" }, { ...input, expires: "soon" }, { ...input, expires: "2026-11-27" }, { ...input, expires: "2028-01-01" }]) {
        expect(addWaiver(dir, bad, { now: NOW, audit, maxDays: 180 }).ok).toBe(false);
      }
      expect(audit.log).toEqual([]);
    });
  });
  it("refuses to waive a floor or secret rule", () => {
    withDir((dir, audit) => {
      for (const rule of ["floor:protected_path", "secret", "prompt_injection"]) {
        expect(isWaivable(rule)).toBe(false);
        expect(addWaiver(dir, { ...input, rule }, { now: NOW, audit, maxDays: 180 }).ok).toBe(false);
      }
    });
  });
  it("writes nothing when the audit record cannot be written (fail closed)", () => {
    withDir((dir) => {
      const r = addWaiver(dir, input, { now: NOW, maxDays: 180, audit: { record: () => { throw new Error("chain down"); } } });
      expect(r.ok).toBe(false);
      expect(loadWaivers(dir, NOW, 180).state).toBe("absent");
    });
  });
});

describe("loadWaivers and applyWaivers", () => {
  const file = (waivers: object[]) => JSON.stringify({ schema: 1, waivers });
  const base = { id: "w1", rule: "licence", path: "package.json", reason: "ok", owner: "ana", created: "2026-11-01", expires: "2026-12-31" };

  it("an expired waiver is ignored: the finding stays open and the expiry is reported", () => {
    withDir((dir) => {
      writeFileSync(join(dir, WAIVERS_FILE), file([{ ...base, expires: "2026-11-27" }]));
      const loaded = loadWaivers(dir, NOW, 400);
      expect(loaded.active).toEqual([]);
      expect(loaded.expired).toHaveLength(1);
      const r = applyWaivers([{ rule: "licence", path: "package.json", message: "m" }], loaded);
      expect(r.open).toHaveLength(1);
      expect(r.waived).toHaveLength(0);
      expect(r.expiredMatches).toHaveLength(1);
    });
  });
  it("the day of expiry is still honoured, the next day is not", () => {
    withDir((dir) => {
      writeFileSync(join(dir, WAIVERS_FILE), file([{ ...base, expires: "2026-11-28" }]));
      expect(loadWaivers(dir, NOW, 400).active).toHaveLength(1);
      expect(loadWaivers(dir, new Date("2026-11-29T00:00:01Z"), 400).active).toHaveLength(0);
    });
  });
  it("a waived finding is counted as waived, never as open, and carries the reason and owner", () => {
    withDir((dir) => {
      writeFileSync(join(dir, WAIVERS_FILE), file([base]));
      const r = applyWaivers([{ rule: "licence", path: "package.json", message: "m" }, { rule: "licence", path: "other/package.json", message: "m2" }, { rule: "diff_budget", message: "m3" }], loadWaivers(dir, NOW, 400));
      expect(r.waived.map((w) => w.finding.path)).toEqual(["package.json"]);
      expect(r.waived[0]?.waiver).toMatchObject({ owner: "ana", reason: "ok" });
      expect(r.open.map((f) => f.rule)).toEqual(["licence", "diff_budget"]);
    });
  });
  it("a waiver with no path covers the rule everywhere; a floor rule is never honoured even if the file says so", () => {
    withDir((dir) => {
      writeFileSync(join(dir, WAIVERS_FILE), file([{ ...base, id: "a", path: undefined }, { ...base, id: "b", rule: "secret", path: undefined }]));
      const loaded = loadWaivers(dir, NOW, 400);
      expect(loaded.active.map((w) => w.id)).toEqual(["a"]);
      expect(loaded.problems.join(" ")).toContain("secret");
      expect(applyWaivers([{ rule: "licence", path: "x/package.json", message: "m" }, { rule: "secret", message: "s" }], loaded).open.map((f) => f.rule)).toEqual(["secret"]);
    });
  });
  it("a waiver longer than the profile's cap is not honoured", () => {
    withDir((dir) => {
      writeFileSync(join(dir, WAIVERS_FILE), file([{ ...base, created: "2026-01-01", expires: "2026-12-31" }]));
      const loaded = loadWaivers(dir, NOW, 90);
      expect(loaded.active).toEqual([]);
      expect(loaded.problems.join(" ")).toContain("90");
    });
  });
  it("an unreadable file honours nothing and says so", () => {
    withDir((dir) => {
      writeFileSync(join(dir, WAIVERS_FILE), "{ nope");
      const loaded = loadWaivers(dir, NOW, 180);
      expect(loaded.state).toBe("invalid");
      expect(loaded.active).toEqual([]);
    });
  });
});

describe("removeWaiver", () => {
  it("removes by id and records it", () => {
    withDir((dir, audit) => {
      const r = addWaiver(dir, input, { now: NOW, audit, maxDays: 180 });
      if (!r.ok) throw new Error(r.reason);
      expect(removeWaiver(dir, r.waiver.id, { audit }).ok).toBe(true);
      expect(loadWaivers(dir, NOW, 180).active).toEqual([]);
      expect(audit.log.map((e) => (e as { action: string }).action)).toEqual(["add", "remove"]);
      expect(removeWaiver(dir, "nope", { audit }).ok).toBe(false);
    });
  });
});
