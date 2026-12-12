// WP-1.3: `purix budget` says "estimate" for a provider with no vendor price, and nothing of the kind for a priced one.
import { describe, test, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command } from "commander";
import { safeRmSync } from "@purix/core/platform/fs_retry";
import { closeDb } from "@purix/core/manifest/store";
import { assertBudgetAvailable, getBudgetSnapshot } from "@purix/core/llm/budget";
import { recordLlmCall } from "@purix/core/llm/call_log";
import { registerBudgetCommands } from "./budget";

let cwd: string;
let tmp: string;
let lines: string[];
let errors: string[];
let realLog: typeof console.log;
let realErr: typeof console.error;
let savedCeiling: string | undefined;

async function run(...args: string[]): Promise<void> {
  const program = new Command();
  program.exitOverride();
  registerBudgetCommands(program);
  await program.parseAsync(["node", "purix", "budget", ...args]);
}

beforeEach(() => {
  cwd = process.cwd();
  tmp = mkdtempSync(join(tmpdir(), "purix-budget-cmd-"));
  process.chdir(tmp);
  lines = []; errors = [];
  realLog = console.log; realErr = console.error;
  console.log = (...a: unknown[]) => { lines.push(a.join(" ")); };
  console.error = (...a: unknown[]) => { errors.push(a.join(" ")); };
  savedCeiling = process.env.PURIX_COST_CEILING_USD;
  process.env.PURIX_COST_CEILING_USD = "0.06";
  process.exitCode = undefined;
});
afterEach(() => {
  console.log = realLog; console.error = realErr;
  if (savedCeiling === undefined) delete process.env.PURIX_COST_CEILING_USD; else process.env.PURIX_COST_CEILING_USD = savedCeiling;
  closeDb();
  process.chdir(cwd);
  safeRmSync(tmp);
  process.exitCode = undefined;
});

function logCall(provider: string): void {
  recordLlmCall({
    callType: "change_classification", tier: "low", provider, model: "m", promptChars: 400, inputTokens: 100, outputTokens: 20,
    retry: false, latencyMs: 5, costUsd: 0.001, status: "ok",
  });
}

describe("purix budget: price labels (WP-1.3)", () => {
  test("a provider with no vendor price is named, and its spend is called an estimate", async () => {
    assertBudgetAvailable();
    logCall("qwen");
    await run("show");
    const out = lines.join("\n");
    expect(out).toContain("Price unknown for qwen");
    expect(out).toContain("estimate");
  });

  test("a provider with a vendor price produces no price-unknown line", async () => {
    assertBudgetAvailable();
    logCall("anthropic");
    await run("show");
    expect(lines.join("\n")).not.toContain("Price unknown");
  });
});
