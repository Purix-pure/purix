// S6.3 / S6.4: doctor says which policy profile is in force and what is waived.
import { describe, it } from "node:test";
import { expect } from "expect";
import { describeProtection, type ProtectionInputs } from "./protection_facts.js";
import { loadProjectPolicy } from "../config/project_policy.js";
import type { LoadedWaivers } from "../gates/waivers.js";

const base = (): ProtectionInputs => ({
  platform: "linux", ci: false, project: { root: "/p", recorded: true, lockFile: true },
  lookup: { registry: false, osv: false, why: "x" }, tools: { typescript: true, pyright: true, python: true },
  isolation: { tool: "none", started: null, strict: false }, agentHooks: [], gitHooks: { kind: "no-repo" }, duplicationCheck: false,
});
const find = (r: ReturnType<typeof describeProtection>, id: string) => r.facts.find((f) => f.id === id);

describe("doctor: policy profile and waivers", () => {
  it("callers that pass neither get no extra facts (old behaviour)", () => {
    const r = describeProtection(base());
    expect(find(r, "policy-profile")).toBeUndefined();
    expect(find(r, "waivers")).toBeUndefined();
  });
  it("no policy file reads as off and names the fallback", () => {
    const r = describeProtection({ ...base(), policy: loadProjectPolicy("/definitely/not/a/folder") });
    expect(find(r, "policy-profile")).toMatchObject({ state: "off" });
    expect(find(r, "policy-profile")?.detail).toContain("standard");
  });
  it("active, expired and unreadable waivers are each said plainly", () => {
    const w = (over: Partial<LoadedWaivers>): LoadedWaivers => ({ state: "ok", active: [], expired: [], problems: [], ...over });
    const item = { id: "w", rule: "licence", reason: "r", owner: "o", created: "2026-11-01", expires: "2026-12-01" };
    expect(find(describeProtection({ ...base(), waivers: w({}) }), "waivers")?.detail).toContain("No waivers");
    const some = find(describeProtection({ ...base(), waivers: w({ active: [item], expired: [item] }) }), "waivers");
    expect(some?.detail).toContain("never as a pass");
    expect(some?.detail).toContain("expired and no longer honoured");
    expect(find(describeProtection({ ...base(), waivers: w({ state: "invalid", problems: ["bad json"] }) }), "waivers")?.state).toBe("not-checked");
  });
});
