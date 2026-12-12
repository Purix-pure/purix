// Merge 2026-12-02 (S6.15 follow-up). `purix waive add` warns for a rule nothing reads, and its list of readable rules (`isRuleRead` in
// waivers.ts) used to be written by hand. It once left out `coverage`. This is a source-level guard: the set of non-test files that call
// `loadWaivers(` is pinned, so a new reader fails here until someone decides which rule it reads and updates `READ_RULES`.
import { describe, it } from "node:test";
import { expect } from "expect";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { isRuleRead, READ_RULES_EXACT, READ_RULE_PREFIXES } from "./waivers.js";

const here = import.meta.dirname;
const packages = join(here, "..", "..", "..");

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === "dist") continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith(".ts") && !e.name.endsWith(".test.ts")) out.push(p);
  }
  return out;
}

/** file -> the rule family it reads (or why it only shows waivers). */
const READERS: Record<string, string> = {
  "core/src/gates/waivers.ts": "defines loadWaivers",
  "core/src/gates/waiver_wiring.ts": "security: and trust: (at the doors)",
  "core/src/gates/security_gate.ts": "security: (takes loaded waivers; no door passes them here on purpose, see sandbox.ts)",
  "core/src/gates/security_waivers.ts": "security: (applySecurityWaivers)",
  "core/src/verify/licence_check.ts": "licence",
  "core/src/verify/post_test_checks.ts": "coverage",
  "core/src/doctor/protection_facts.ts": "shows waivers (reads all)",
  "cli/src/cli/commands/waive.ts": "lists and removes waivers",
};

describe("who reads waivers", () => {
  it("the files that call loadWaivers( are the ones listed, so a new reader makes someone update READ_RULES", () => {
    const found: string[] = [];
    for (const pkg of ["core", "cli", "mcp-server"]) {
      for (const f of walk(join(packages, pkg, "src"))) {
        if (/\bloadWaivers\(/.test(readFileSync(f, "utf8"))) found.push(relative(packages, f).replace(/\\/g, "/"));
      }
    }
    expect(found.sort()).toEqual(Object.keys(READERS).sort());
  });
  it("isRuleRead says yes for each family and exact rule and no for the others", () => {
    for (const r of ["security:new-package", "trust:no-coverage", "licence", "License", "coverage", " Coverage "]) expect(isRuleRead(r)).toBe(true);
    for (const r of ["diff_budget", "made_up", "secret", ""]) expect(isRuleRead(r)).toBe(false);
    expect(READ_RULE_PREFIXES).toEqual(["security:", "trust:"]);
    expect(READ_RULES_EXACT).toContain("coverage");
  });
  it("every rule the readers name is accepted by isRuleRead", () => {
    for (const r of ["security:typosquatting-risk", "trust:mid-confidence", "licence", "coverage"]) expect(isRuleRead(r)).toBe(true);
  });
});
