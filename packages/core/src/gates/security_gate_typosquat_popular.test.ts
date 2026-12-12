// S2.5: real, popular packages are not flagged by the typosquat check. Each name below was flagged before the allowlist
// (gates/popular_npm_names.ts) and is a real package in the top 5,000 by downloads (npm-high-impact 1.13.0, measured 2026-11-27).
// The look-alikes of the compared names must still be flagged: the allowlist may not become a way around the check.
import { describe, it } from "node:test";
import { expect } from "expect";
import { runSecurityGate } from "./security_gate";
import { POPULAR_NPM_NAMES } from "./popular_npm_names.js";
import { isolateCwdForFile } from "../test-support/isolated_cwd.js";

isolateCwdForFile();
const typos = (deps: Record<string, string>) =>
  runSecurityGate([{ path: "package.json", content: JSON.stringify({ dependencies: deps }) }]).findings.filter((f) => f.category === "Typosquatting Risk");

describe("typosquat check: popular real packages (S2.5)", () => {
  for (const real of ["gaxios", "color", "commondir", "colord", "dargs", "ulid", "react-dnd"]) {
    it(`does not flag ${real}`, () => {
      expect(typos({ [real]: "^1.0.0" })).toEqual([]);
    });
  }
  for (const fake of ["lodas", "expresss", "reakt", "vitesx", "axois", "momnet", "chalkk", "typescrpit"]) {
    it(`still flags the look-alike ${fake}`, () => {
      expect(typos({ [fake]: "^1.0.0" }).length).toBeGreaterThan(0);
    });
  }
  it("the allowlist holds only lower-case unscoped names and none of the look-alikes above", () => {
    expect(POPULAR_NPM_NAMES.size).toBeGreaterThan(2000);
    for (const n of POPULAR_NPM_NAMES) {
      if (n.startsWith("@") || n !== n.toLowerCase()) throw new Error(`unexpected allowlist entry ${n}`);
    }
    for (const fake of ["lodas", "expresss", "reakt", "vitesx", "axois", "momnet", "chalkk", "typescrpit"]) expect(POPULAR_NPM_NAMES.has(fake)).toBe(false);
  });
});
