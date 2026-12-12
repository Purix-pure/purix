// S6.15: `purix waive add` says so when nothing reads the rule.
import { describe, it } from "node:test";
import { expect } from "expect";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command } from "commander";
import { registerWaiveCommand, unreadRuleWarning } from "./waive.js";

describe("unreadRuleWarning", () => {
  it("is silent for the rules something reads: security:, trust:, licence and coverage", () => {
    for (const r of ["security:new-package", "trust:no-coverage", "licence", "License", " trust:mid-confidence ", "coverage", " Coverage "]) expect(unreadRuleWarning(r)).toBeUndefined();
  });
  it("warns for diff_budget and for any other rule, naming it", () => {
    expect(unreadRuleWarning("diff_budget")).toMatch(/Nothing reads the rule "diff_budget" yet/);
    expect(unreadRuleWarning("made_up")).toMatch(/"made_up"/);
  });
});

describe("purix waive add: the warning", () => {
  const add = async (rule: string): Promise<string> => {
    const cwd = process.cwd();
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "waive-warn-")));
    process.chdir(dir);
    const out: string[] = [];
    const log = console.log;
    console.log = (...a: unknown[]) => void out.push(a.join(" "));
    try {
      const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
      const program = new Command().exitOverride();
      registerWaiveCommand(program);
      await program.parseAsync(["node", "purix", "waive", "add", "--rule", rule, "--reason", "r", "--owner", "o", "--expires", day]);
    } finally {
      console.log = log;
      process.chdir(cwd);
    }
    return out.join("\n");
  };
  it("a diff_budget waiver is added and carries the warning", async () => {
    const out = await add("diff_budget");
    expect(out).toContain("added");
    expect(out).toContain("Nothing reads the rule");
  });
  it("a trust waiver is added with no warning", async () => {
    const out = await add("trust:no-coverage");
    expect(out).toContain("added");
    expect(out).not.toContain("Nothing reads");
  });
});
