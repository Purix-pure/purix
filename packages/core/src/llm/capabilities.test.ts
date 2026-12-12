// WP-1.1 / WP-1.2: the capability table and the price provenance of the registry. No network, no model.
import { describe, it } from "node:test";
import { expect } from "expect";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CAPABILITY_RECORDS, DELIBERATELY_UNKNOWN, PROVIDER_OUTPUT_LIMIT_FIELD, capabilitiesFor, capabilityWarning, hasCapabilityRecord,
} from "./capabilities";
import { registryEntries, priceProvenance } from "./providers";
import { cacheFloorTokens } from "./context/cache_floors";

describe("lookups return what the vendor pages said (page lines are quoted in each record's note)", () => {
  it("Anthropic: Haiku 4.5, Sonnet 5, Sonnet 5.5, Haiku 5.5", () => {
    const h45 = capabilitiesFor("anthropic", "claude-haiku-4-5-20251001");
    expect([h45.minCacheablePrefixTokens, h45.maxOutputTokens, h45.defaultEffort, h45.cachingMode]).toEqual([4096, 64000, null, "explicit"]);
    const s5 = capabilitiesFor("anthropic", "claude-sonnet-5");
    expect([s5.minCacheablePrefixTokens, s5.maxOutputTokens, s5.defaultEffort, s5.sampling]).toEqual([1024, 128000, "high", "rejected"]);
    const s55 = capabilitiesFor("anthropic", "claude-sonnet-5-5");
    expect([s55.minCacheablePrefixTokens, s55.maxOutputTokens, s55.defaultEffort, s55.sampling]).toEqual([512, 128000, "high", "rejected"]);
    const h55 = capabilitiesFor("anthropic", "claude-haiku-5-5");
    expect([h55.minCacheablePrefixTokens, h55.maxOutputTokens, h55.defaultEffort, h55.sampling]).toEqual([512, 128000, "medium", "omit"]);
    for (const c of [h45, s5, s55, h55]) expect([c.schemaOutput, c.outputLimitField]).toEqual(["anthropic_output_config", "max_tokens"]);
  });
  it("OpenAI gpt-4.1-mini and Gemini 3.6 Flash", () => {
    const o = capabilitiesFor("openai", "gpt-4.1-mini");
    expect([o.schemaOutput, o.maxOutputTokens, o.outputLimitField, o.cachingMode]).toEqual(["openai_json_schema", 32768, "max_completion_tokens", "automatic"]);
    const g = capabilitiesFor("gemini", "gemini-3.6-flash");
    expect([g.schemaOutput, g.maxOutputTokens, g.minCacheablePrefixTokens, g.outputLimitField]).toEqual(["gemini_json_schema", 65536, 4096, "generationConfig.maxOutputTokens"]);
  });
  it("the Sonnet 5.5 floor is 512, not the 1,024 the old pattern gave", () => {
    expect(cacheFloorTokens("anthropic", "claude-sonnet-5-5")).toBe(512);
    expect(cacheFloorTokens("anthropic", "claude-haiku-5-5")).toBe(512);
  });
});

describe("unknown stays unknown", () => {
  it("an unrecorded model, an unrecorded provider and a custom endpoint get the all-unknown answer", () => {
    for (const [p, m] of [["anthropic", "claude-unknown-9"], ["deepseek", "deepseek-chat"], ["custom", "claude-sonnet-5-5"], ["openai", "o3"]] as const) {
      const c = capabilitiesFor(p, m);
      expect([c.known, c.schemaOutput, c.sampling, c.minCacheablePrefixTokens, c.cachingMode, c.maxOutputTokens, c.asOf]).toEqual([false, "unknown", "unknown", null, "unknown", null, null]);
    }
  });
  it("a model id does not inherit a neighbour's record (patterns are anchored)", () => {
    expect(hasCapabilityRecord("anthropic", "claude-sonnet-5-5-experimental")).toBe(false);
    expect(hasCapabilityRecord("anthropic", "claude-sonnet-5-6")).toBe(false);
    expect(hasCapabilityRecord("gemini", "gemini-3.6-flash-lite")).toBe(false);
  });
});

describe("every record is dated and sourced", () => {
  it("has asOf (YYYY-MM-DD) and an https source", () => {
    for (const r of CAPABILITY_RECORDS) {
      expect(r.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(r.source).toMatch(/^https:\/\//);
    }
  });
  it("a record that lacks either would be caught (the check itself)", () => {
    const bad = { ...CAPABILITY_RECORDS[0]!, asOf: "", source: "" };
    expect(/^\d{4}-\d{2}-\d{2}$/.test(bad.asOf)).toBe(false);
    expect(/^https:\/\//.test(bad.source)).toBe(false);
  });
  it("a record's output field agrees with the provider-level fact", () => {
    for (const r of CAPABILITY_RECORDS) expect(r.outputLimitField).toBe(PROVIDER_OUTPUT_LIMIT_FIELD[r.providerId]?.field ?? "unknown");
  });
});

describe("the registry", () => {
  it("every default model has a record or its provider is listed as deliberately unknown", () => {
    for (const e of registryEntries()) for (const tier of ["low", "high"] as const) {
      const model = e.models[tier];
      expect(hasCapabilityRecord(e.id, model) || DELIBERATELY_UNKNOWN[e.id] !== undefined).toBe(true);
    }
  });
  it("a provider is not both recorded and listed as deliberately unknown", () => {
    for (const e of registryEntries()) {
      const recorded = [e.models.low, e.models.high].every((m) => hasCapabilityRecord(e.id, m));
      if (recorded) expect(DELIBERATELY_UNKNOWN[e.id]).toBeUndefined();
    }
  });
  it("every provider has an output-field fact", () => {
    for (const e of registryEntries()) expect(PROVIDER_OUTPUT_LIMIT_FIELD[e.id]).toBeDefined();
  });
  it("the adapters send the field the table says they send (max_completion_tokens where the table says so, max_tokens for the rest)", () => {
    const src = readFileSync(join(import.meta.dirname, "providers.ts"), "utf-8");
    expect(src).toContain("MAX_COMPLETION_TOKENS_PROVIDERS.has(def.id) ? { max_completion_tokens: limit } : { max_tokens: limit }");
    const set = /MAX_COMPLETION_TOKENS_PROVIDERS: ReadonlySet<string> = new Set\(\[([^\]]*)\]\)/.exec(src);
    expect(set).not.toBeNull();
    const sent = set![1]!.split(",").map((x) => x.trim().replace(/"/g, "")).sort();
    const tabled = Object.entries(PROVIDER_OUTPUT_LIMIT_FIELD).filter(([id, v]) => v.field === "max_completion_tokens" && id !== "gemini").map(([id]) => id).sort();
    expect(sent).toEqual(tabled);
  });
});

describe("price provenance (WP-1.2)", () => {
  it("every priced entry has asOf and source, or says why it is unverified", () => {
    for (const e of registryEntries()) {
      if (e.price === undefined) continue;
      const hasProvenance = Boolean(e.price.asOf && e.price.source);
      expect(hasProvenance || Boolean(e.price.unverified)).toBe(true);
      if (hasProvenance) expect(e.price.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
  it("exactly deepseek is unverified today; the other priced entries are dated", () => {
    const unverified = registryEntries().filter((e) => e.price?.unverified).map((e) => e.id);
    expect(unverified).toEqual(["deepseek"]);
    expect(priceProvenance("anthropic")?.asOf).toBe("2026-12-05");
    expect(priceProvenance("deepseek")?.unverified).toBeTruthy();
  });
});

describe("the warning for a model with no record (WP-1.2)", () => {
  it("names the model and the provider for an unknown id, and is silent for a recorded one", () => {
    const w = capabilityWarning("anthropic", "claude-unknown-9");
    expect(w).toContain("claude-unknown-9");
    expect(w).toContain("anthropic");
    expect(w).toContain("8,192");
    expect(capabilityWarning("anthropic", "claude-sonnet-5-5")).toBeUndefined();
  });
});
