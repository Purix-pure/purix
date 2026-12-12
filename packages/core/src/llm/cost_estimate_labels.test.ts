// WP-1.3: the call-log report and the savings summary label a cost computed from the generic fallback price as an estimate.
import "../test-support/isolated_home.js";
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeRmSync } from "../platform/fs_retry.js";
import { closeDb } from "../manifest/store.js";
import { recordLlmCall, buildCallReport, formatCallReport } from "./call_log.js";
import { recordSavings, getSavingsSummary } from "./budget.js";

let cwd: string;
let tmp: string;
beforeEach(() => { cwd = process.cwd(); tmp = mkdtempSync(join(tmpdir(), "purix-cost-label-")); process.chdir(tmp); });
afterEach(() => { closeDb(); process.chdir(cwd); safeRmSync(tmp); });

const call = (provider: string) => recordLlmCall({
  callType: "change_classification", tier: "low", provider, model: "m", promptChars: 400, inputTokens: 100, outputTokens: 20,
  retry: false, latencyMs: 5, costUsd: 0.001, status: "ok",
});

describe("estimate labels (WP-1.3)", () => {
  it("the call report marks a fallback-priced provider, names it, and leaves a priced one unmarked", () => {
    call("qwen");
    const r = buildCallReport();
    expect(r.priceUnknownProviders).toEqual(["qwen"]);
    expect(r.byType[0]!.costIsEstimate).toBe(true);
    expect(formatCallReport(r)).toContain("(estimate)");
    expect(formatCallReport(r)).toContain("Price unknown for: qwen");
  });

  it("a report with only a priced provider has no estimate wording", () => {
    call("anthropic");
    const r = buildCallReport();
    expect(r.priceUnknownProviders).toEqual([]);
    expect(formatCallReport(r)).not.toContain("estimate)");
    expect(formatCallReport(r)).not.toContain("Price unknown");
  });

  it("savings computed on a fallback price count as estimates; on a vendor price they do not", () => {
    const usage = { inputTokens: 100_000, outputTokens: 10_000 };
    const decision = { tier: "low" } as never;
    recordSavings("intent_refinement", decision, usage, "anthropic");
    expect(getSavingsSummary(7).estimateCount).toBe(0);
    recordSavings("intent_refinement", decision, usage, "qwen");
    const s = getSavingsSummary(7);
    expect(s.callCount).toBe(2);
    expect(s.estimateCount).toBe(1);
  });
});
