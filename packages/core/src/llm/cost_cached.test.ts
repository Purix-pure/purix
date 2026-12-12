// WP-1.3: cached input is priced where the vendor states a price, charged in full where it does not, and a cost from the generic
// fallback price is flagged as an estimate.
import "../test-support/isolated_home.js";
import { describe, it } from "node:test";
import { expect } from "expect";
import { costOfUsage, priceFor, priceIsKnown, priceProvenance } from "./providers";

const M = 1_000_000;

describe("costOfUsage (WP-1.3)", () => {
  it("OpenAI-style: cached tokens are inside inputTokens and cost the cached price, so the same call is cheaper with them", () => {
    const withCache = costOfUsage("openai", "low", { inputTokens: M, outputTokens: 0, cachedInputTokens: 600_000 });
    const without = costOfUsage("openai", "low", { inputTokens: M, outputTokens: 0 });
    const p = priceFor("openai", "low");
    expect(p.cachedInput).toBeDefined();
    expect(without.costUsd).toBeCloseTo(p.input, 10);
    // 400k at the full price + 600k at the cached price
    expect(withCache.costUsd).toBeCloseTo(0.4 * p.input + 0.6 * p.cachedInput!, 10);
    expect(withCache.costUsd).toBeLessThan(without.costUsd);
    expect(without.costUsd - withCache.costUsd).toBeCloseTo(0.6 * (p.input - p.cachedInput!), 10);
  });

  it("Anthropic: cache reads are reported on top of inputTokens and are added at the cached price", () => {
    const p = priceFor("anthropic", "high");
    const r = costOfUsage("anthropic", "high", { inputTokens: 100_000, outputTokens: 0, cachedInputTokens: 900_000 });
    expect(r.costUsd).toBeCloseTo(0.1 * p.input + 0.9 * p.cachedInput!, 10);
  });

  it("an entry with no cached price keeps charging the full input price for cached tokens (the safe, over-counting side)", () => {
    // deepseek has its own price but no cached price
    expect(priceFor("deepseek", "low").cachedInput).toBeUndefined();
    const a = costOfUsage("deepseek", "low", { inputTokens: M, outputTokens: 0, cachedInputTokens: 800_000 });
    const b = costOfUsage("deepseek", "low", { inputTokens: M, outputTokens: 0 });
    expect(a.costUsd).toBeCloseTo(b.costUsd, 10);
  });

  it("a call with no cached figure costs input*price + output*price exactly as before", () => {
    const p = priceFor("anthropic", "low");
    const r = costOfUsage("anthropic", "low", { inputTokens: 2_000, outputTokens: 500 });
    expect(r.costUsd).toBeCloseTo((2_000 * p.input + 500 * p.output) / M, 12);
  });

  it("cached tokens larger than the input total never make the full-price part negative", () => {
    const p = priceFor("openai", "low");
    const r = costOfUsage("openai", "low", { inputTokens: 100, outputTokens: 0, cachedInputTokens: 500 });
    expect(r.costUsd).toBeCloseTo((500 * p.cachedInput!) / M, 12);
  });

  it("known is true for a provider with a vendor price and false for one on the fallback", () => {
    expect(costOfUsage("anthropic", "low", { inputTokens: 1, outputTokens: 1 }).known).toBe(true);
    expect(costOfUsage("qwen", "low", { inputTokens: 1, outputTokens: 1 }).known).toBe(false);
    expect(costOfUsage("no-such-provider", "low", { inputTokens: 1, outputTokens: 1 }).known).toBe(false);
    expect(priceIsKnown("openai")).toBe(true);
    expect(priceIsKnown("qwen")).toBe(false);
  });

  it("every provider whose price carries a cached figure also records asOf and source", () => {
    for (const id of ["anthropic", "openai", "gemini"]) {
      const prov = priceProvenance(id);
      expect(prov?.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(prov?.source).toMatch(/^https:\/\//);
    }
    expect(priceProvenance("qwen")).toBeUndefined();
  });
});
