// src/llm/capabilities.ts
//
// WP-1.1: what each provider and model is KNOWN to accept, as data with a date and a page for every record.
//
// Why it exists: three facts used to be scattered or missing: the smallest prompt prefix a provider will cache (cache_floors.ts),
// which request parameters a model takes, and the most output it can write. This table is the one place for them.
//
// The rule that keeps it safe: anything not positively recognised comes back `unknown` (or null for a number), and unknown means
// "do not use the feature". A custom endpoint is always unknown (there is no probe). Nothing here sends a schema, switches caching
// on or sets effort; that is Phase 2. The only reader today is cacheFloorTokens() and the truncation retry in classify.ts.
//
// Every record was read from the vendor page named in `source`, on `asOf`. A record without both fails capabilities.test.ts.
// The numbers are a snapshot: re-read the page before changing one.

export type SchemaOutputMode = "anthropic_output_config" | "openai_json_schema" | "gemini_json_schema" | "none" | "unknown";
export type SamplingParams = "allowed" | "rejected" | "omit" | "unknown";
export type CachingMode = "automatic" | "explicit" | "none" | "unknown";
/** The name of the request field that caps the reply length, for the vendor's own API. */
export type OutputLimitField = "max_tokens" | "max_completion_tokens" | "generationConfig.maxOutputTokens" | "unknown";

export interface CapabilityRecord {
  providerId: string;
  /** Matched against the lower-cased model id. Anchored on purpose, so a new model id does not inherit an old record by accident. */
  model: RegExp;
  /** A name for the report and the tests. */
  label: string;
  schemaOutput: SchemaOutputMode;
  sampling: SamplingParams;
  /** Smallest prompt prefix, in tokens, that the provider will cache. null: the page does not say for this model. */
  minCacheablePrefixTokens: number | null;
  cachingMode: CachingMode;
  /** The effort or thinking setting the vendor says the model uses when none is sent. null: not stated or not supported. */
  defaultEffort: string | null;
  /** The most output tokens one reply may have. A "128K" on a vendor page is recorded as 128000 (the lower reading). null: not stated. */
  maxOutputTokens: number | null;
  outputLimitField: OutputLimitField;
  /** YYYY-MM-DD the page was read. */
  asOf: string;
  /** The vendor page the facts came from. */
  source: string;
  /** What the page left open or said differently from another page. Optional. */
  note?: string;
}

const AS_OF = "2026-12-06";
const ANTHROPIC_CACHING = "https://platform.claude.com/docs/en/build-with-claude/prompt-caching";
const OPENAI_CACHING = "https://developers.openai.com/api/docs/guides/prompt-caching";
const GEMINI_CACHING = "https://ai.google.dev/gemini-api/docs/caching";

/**
 * The name of the field that caps reply length in each vendor's own API, as the vendor's page says today, next to what Purix's
 * adapter sends (read from providers.ts, see capabilities.test.ts). `field: "unknown"` means no vendor page was reached.
 * Nothing here changes what the adapters send; a mismatch is a finding for a later package.
 */
export const PROVIDER_OUTPUT_LIMIT_FIELD: Readonly<Record<string, { field: OutputLimitField; quote: string; source: string }>> = {
  anthropic: { field: "max_tokens", quote: "\"max_tokens\": 1024 in every request example; 'max_tokens is a hard limit on total output (thinking plus response text)'", source: "https://platform.claude.com/docs/en/build-with-claude/prompt-caching" },
  openai: { field: "max_completion_tokens", quote: "max_tokens: 'Deprecated ... This value is now deprecated in favor of max_completion_tokens, and is not compatible with o-series models.'", source: "https://developers.openai.com/api/reference/python/resources/chat/subresources/completions/methods/create" },
  gemini: { field: "generationConfig.maxOutputTokens", quote: "Not re-read today. The adapter's own comment (providers.ts) quotes the Gemini API page.", source: "https://ai.google.dev/api/generate-content" },
  xai: { field: "max_completion_tokens", quote: "max_tokens: '[DEPRECATED] ... Deprecated in favor of `max_completion_tokens`.'", source: "https://docs.x.ai/developers/rest-api-reference/inference/chat-completions.md" },
  groq: { field: "max_completion_tokens", quote: "API reference lists `max_tokens` as 'Deprecated'; the text-generation page's example sets max_completion_tokens=1024", source: "https://" + "console" + ".groq.com/docs/api-reference" },
  deepseek: { field: "unknown", quote: "No vendor page naming the field was reached.", source: "https://api-docs.deepseek.com/quick_start/pricing" },
  qwen: { field: "unknown", quote: "Not reached.", source: "" },
  moonshot: { field: "max_completion_tokens", quote: "max_tokens: '已废弃,请参考 max_completion_tokens' (deprecated, see max_completion_tokens)", source: "https://platform.moonshot.cn/docs/api/chat" },
  zhipu: { field: "unknown", quote: "Not reached.", source: "" },
  yi: { field: "unknown", quote: "Not reached.", source: "" },
  mistral: { field: "unknown", quote: "Not reached.", source: "" },
  together: { field: "unknown", quote: "Not reached.", source: "" },
  fireworks: { field: "unknown", quote: "Not reached.", source: "" },
  openrouter: { field: "max_completion_tokens", quote: "@openrouter/sdk 1.5.199: 'Maximum tokens (deprecated, use max_completion_tokens)'", source: "https://www.npmjs.com/package/@openrouter/sdk" },
  perplexity: { field: "unknown", quote: "Not reached.", source: "" },
};

/** The reply-length ceiling used for the one retry after a cut-off reply when the model has no record. Same value WP-0.2 used for every model. */
export const UNKNOWN_MODEL_RETRY_MAX_OUTPUT_TOKENS = 8192;

export const CAPABILITY_RECORDS: readonly CapabilityRecord[] = [
  // ---- Anthropic. Floors: the "Cache limitations" list of the caching page. Sizes and effort: each model's overview page. ----
  {
    providerId: "anthropic", model: /^claude-haiku-4-5(-\d{8})?$/, label: "Claude Haiku 4.5",
    schemaOutput: "anthropic_output_config", sampling: "unknown", minCacheablePrefixTokens: 4096, cachingMode: "explicit",
    defaultEffort: null, maxOutputTokens: 64000, outputLimitField: "max_tokens", asOf: AS_OF,
    source: "https://platform.claude.com/docs/en/models/haiku-4-5/overview",
    note: "Page: 'Max output 64K tokens' (exact figure not stated, 64000 recorded). 'Default effort: Not supported'. Sampling parameters not stated on the page read. Floor 4,096: " + ANTHROPIC_CACHING + ". Schema output: claude-haiku-4-5-20251001 is in the structured-outputs page's supportedModels list.",
  },
  {
    providerId: "anthropic", model: /^claude-sonnet-5(-\d{8})?$/, label: "Claude Sonnet 5",
    schemaOutput: "anthropic_output_config", sampling: "rejected", minCacheablePrefixTokens: 1024, cachingMode: "explicit",
    defaultEffort: "high", maxOutputTokens: 128000, outputLimitField: "max_tokens", asOf: AS_OF,
    source: "https://platform.claude.com/docs/en/models/sonnet-5/whats-new-sonnet-5",
    note: "'Setting temperature, top_p, or top_k to a non-default value returns a 400 error.' Overview page: 'Max output 128K tokens', 'Default effort high', status 'Active (legacy)'. Floor 1,024: " + ANTHROPIC_CACHING + ".",
  },
  {
    providerId: "anthropic", model: /^claude-sonnet-5-5$/, label: "Claude Sonnet 5.5",
    schemaOutput: "anthropic_output_config", sampling: "rejected", minCacheablePrefixTokens: 512, cachingMode: "explicit",
    defaultEffort: "high", maxOutputTokens: 128000, outputLimitField: "max_tokens", asOf: AS_OF,
    source: "https://platform.claude.com/docs/en/models/sonnet-5-5/overview",
    note: "Page: 'Setting temperature, top_p, or top_k returns a 400 error.' 'The minimum cacheable prompt length is 512 tokens.' 'Max output 128K tokens'. 'Default effort high'. Cache read $0.10 per million tokens (0.05 times the input price).",
  },
  {
    providerId: "anthropic", model: /^claude-haiku-5-5$/, label: "Claude Haiku 5.5",
    schemaOutput: "anthropic_output_config", sampling: "omit", minCacheablePrefixTokens: 512, cachingMode: "explicit",
    defaultEffort: "medium", maxOutputTokens: 128000, outputLimitField: "max_tokens", asOf: AS_OF,
    source: "https://platform.claude.com/docs/en/models/haiku-5-5/overview",
    note: "Page: 'Omit temperature, top_p, and top_k.' 'The minimum cacheable prompt length is 512 tokens.' 'Max output 128K tokens'. 'Default effort medium'.",
  },
  {
    providerId: "anthropic", model: /^claude-opus-5-5$/, label: "Claude Opus 5.5",
    schemaOutput: "anthropic_output_config", sampling: "unknown", minCacheablePrefixTokens: 512, cachingMode: "explicit",
    defaultEffort: "medium", maxOutputTokens: 128000, outputLimitField: "max_tokens", asOf: AS_OF,
    source: ANTHROPIC_CACHING,
    note: "Floor from the caching page. Max output and default effort from the comparison table on the Sonnet 5.5 overview page. Sampling not read.",
  },
  {
    providerId: "anthropic", model: /^claude-opus-5$/, label: "Claude Opus 5",
    schemaOutput: "anthropic_output_config", sampling: "unknown", minCacheablePrefixTokens: 512, cachingMode: "explicit",
    defaultEffort: "high", maxOutputTokens: 128000, outputLimitField: "max_tokens", asOf: AS_OF,
    source: ANTHROPIC_CACHING,
    note: "Floor from the caching page. Max output and default effort from the comparison table on the Haiku 4.5 overview page. Sampling not read.",
  },
  // Floor-only records: the caching page's list is all that was read for these models.
  ...floorOnly("anthropic", /^claude-(fable|mythos)-5(-\d)?$/, "Claude Fable / Mythos 5.x", 512, ANTHROPIC_CACHING),
  ...floorOnly("anthropic", /^claude-opus-4-8$/, "Claude Opus 4.8", 1024, ANTHROPIC_CACHING),
  ...floorOnly("anthropic", /^claude-opus-4-7$/, "Claude Opus 4.7", 2048, ANTHROPIC_CACHING),
  ...floorOnly("anthropic", /^claude-mythos-preview$/, "Claude Mythos Preview", 2048, ANTHROPIC_CACHING),
  ...floorOnly("anthropic", /^claude-opus-4-[56](-\d{8})?$/, "Claude Opus 4.6 / 4.5", 4096, ANTHROPIC_CACHING),
  ...floorOnly("anthropic", /^claude-sonnet-4-6$/, "Claude Sonnet 4.6", 1024, ANTHROPIC_CACHING),

  // ---- OpenAI. Output field and size: the Chat Completions reference and each model page. ----
  {
    providerId: "openai", model: /^gpt-4\.1(-2025-04-14)?$/, label: "GPT-4.1",
    schemaOutput: "openai_json_schema", sampling: "unknown", minCacheablePrefixTokens: 1024, cachingMode: "automatic",
    defaultEffort: null, maxOutputTokens: 32768, outputLimitField: "max_completion_tokens", asOf: AS_OF,
    source: "https://developers.openai.com/api/docs/models/gpt-4.1",
    note: "Page: '32,768 max output tokens', 'Structured outputs: Supported', price $2 / cached $0.5 / $8. The page carries a 'Deprecated' label in one copy and 'Default' in another (PD-12 is Mian's). Floor: the caching guide says 'Caching is available for prompts containing 1024 tokens or more' and, for models before GPT-5.6, 'the minimum varies by model from 1,024 to 2,048 tokens', so 1,024 is the lowest it can be, not a confirmed figure for this model. Source for the floor: " + OPENAI_CACHING + ".",
  },
  {
    providerId: "openai", model: /^gpt-4\.1-mini(-2025-04-14)?$/, label: "GPT-4.1 mini",
    schemaOutput: "openai_json_schema", sampling: "unknown", minCacheablePrefixTokens: 1024, cachingMode: "automatic",
    defaultEffort: null, maxOutputTokens: 32768, outputLimitField: "max_completion_tokens", asOf: AS_OF,
    source: "https://developers.openai.com/api/docs/models/gpt-4.1-mini",
    note: "Page: '32,768 max output tokens', 'structured_outputs' in the supported features, price $0.4 / cached $0.1 / $1.6, label 'Deprecated' in one copy. Same floor caveat as GPT-4.1. Source for the floor: " + OPENAI_CACHING + ".",
  },
  {
    providerId: "openai", model: /^gpt-6-luna$/, label: "GPT-6 Luna",
    schemaOutput: "openai_json_schema", sampling: "unknown", minCacheablePrefixTokens: 1024, cachingMode: "unknown",
    defaultEffort: "medium", maxOutputTokens: 128000, outputLimitField: "max_completion_tokens", asOf: "2026-12-10",
    source: "https://developers.openai.com/api/docs/models/gpt-6-luna",
    note: "Page (read 2026-12-09 and 2026-12-10): '128,000 max output tokens', 'Structured outputs: Supported', price $0.10 / cached $0.01 / cache write $0.125 / $0.50, 'reasoning.effort supports none, low, medium (default), high, xhigh, max', 'Chat Completions supports function calling only with reasoning_effort set to none'. The deprecation page names it the replacement for gpt-4.1 and gpt-4.1-mini. Sampling parameters: the page says nothing; Purix sends none. Cache writes are billed at 1.25x input and not counted by Purix.",
  },
  {
    providerId: "openai", model: /^gpt-6\.2-sol$/, label: "GPT-6.2 Sol",
    schemaOutput: "openai_json_schema", sampling: "unknown", minCacheablePrefixTokens: 1024, cachingMode: "unknown",
    defaultEffort: null, maxOutputTokens: 128000, outputLimitField: "max_completion_tokens", asOf: "2026-12-10",
    source: "https://developers.openai.com/api/docs/models/gpt-6.2-sol",
    note: "Pricing page: $2.00 / cached $0.10 / $10.00. Model page: 128,000 max output tokens; 'The API rejects requests that set reasoning effort to none' (Purix sends no effort). Default effort for this model was not shown. Cache writes are billed at 1.25x input and not counted by Purix.",
  },
  {
    providerId: "openai", model: /^gpt-(5\.(?:[6-9]|[1-9]\d)|[6-9](?:\.\d+)?)(?:-|$)/, label: "GPT-5.6 and later",
    schemaOutput: "unknown", sampling: "unknown", minCacheablePrefixTokens: 1024, cachingMode: "automatic",
    defaultEffort: null, maxOutputTokens: null, outputLimitField: "max_completion_tokens", asOf: AS_OF,
    source: OPENAI_CACHING,
    note: "Only the caching page was read for these: 'For GPT-5.6 and later, 1,024 tokens is a strict minimum.' Nothing else is known here.",
  },

  // ---- Gemini. Floors: the caching page's table. Size and structured output: each model page. ----
  {
    providerId: "gemini", model: /^gemini-3\.6-flash$/, label: "Gemini 3.6 Flash",
    schemaOutput: "gemini_json_schema", sampling: "unknown", minCacheablePrefixTokens: 4096, cachingMode: "automatic",
    defaultEffort: "medium", maxOutputTokens: 65536, outputLimitField: "generationConfig.maxOutputTokens", asOf: AS_OF,
    source: "https://ai.google.dev/gemini-api/docs/models/gemini-3.6-flash",
    note: "Page: 'Output token limit 65,536', 'Structured outputs: Supported'; default thinking level 'medium' (whats-new-gemini-3.6). Floor: 'Gemini 3.6 Flash | 4,096' at " + GEMINI_CACHING + ". The field name is the one the adapter already sends; the vendor reference page for it was not re-read today.",
  },
  {
    providerId: "gemini", model: /^gemini-3\.5-flash-lite$/, label: "Gemini 3.5 Flash-Lite",
    schemaOutput: "gemini_json_schema", sampling: "unknown", minCacheablePrefixTokens: null, cachingMode: "automatic",
    defaultEffort: "minimal", maxOutputTokens: 65536, outputLimitField: "generationConfig.maxOutputTokens", asOf: AS_OF,
    source: "https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite",
    note: "Page: 'Output token limit 65,536', 'Structured outputs: Supported'; default thinking level 'minimal'. The caching page's floor table does not list Flash-Lite, so the floor is unknown (null), the safe direction.",
  },
  ...floorOnly("gemini", /^gemini-3\.[5-8]-flash$/, "Gemini 3.5 / 3.7 / 3.8 Flash", 4096, GEMINI_CACHING),
  ...floorOnly("gemini", /^gemini-3\.1-pro(-preview)?$/, "Gemini 3.1 Pro Preview", 4096, GEMINI_CACHING),
  ...floorOnly("gemini", /^gemini-2\.5-(flash|pro)$/, "Gemini 2.5 Flash / Pro", 2048, GEMINI_CACHING),
];

function floorOnly(providerId: string, model: RegExp, label: string, floor: number, source: string): CapabilityRecord[] {
  return [{
    providerId, model, label, schemaOutput: "unknown", sampling: "unknown", minCacheablePrefixTokens: floor,
    cachingMode: providerId === "anthropic" ? "explicit" : "automatic", defaultEffort: null, maxOutputTokens: null,
    outputLimitField: PROVIDER_OUTPUT_LIMIT_FIELD[providerId]?.field ?? "unknown", asOf: AS_OF, source,
    note: "Floor only: the caching page was the only page read for this model.",
  }];
}

/**
 * Providers whose default model has no record on purpose: nothing about the model was read from a vendor page. They answer `unknown`
 * for everything, and `unknown` switches every feature off. Adding a record is the way out of this list; the registry test fails
 * when a default model is in neither place.
 */
export const DELIBERATELY_UNKNOWN: Readonly<Record<string, string>> = {
  deepseek: "Official pricing page read 2026-12-06 lists deepseek-flash and deepseek-v4-pro, not the registry ids deepseek-chat / deepseek-reasoner.",
  qwen: "No Alibaba page read.",
  moonshot: "No Moonshot page read.",
  zhipu: "No Zhipu page read.",
  yi: "No 01.AI page read.",
  mistral: "No Mistral page read.",
  groq: "Groq's own pages were read for the output field only; no model page.",
  together: "No Together page read.",
  fireworks: "No Fireworks page read.",
  xai: "xAI's chat-completions reference was read for the output field only; no model page.",
  openrouter: "A gateway: the facts depend on which model the id routes to.",
  perplexity: "No Perplexity page read.",
};

/** What a lookup returns. `known` is false when no record matched, and then every field is its "unknown" value. */
export interface ResolvedCapabilities {
  known: boolean;
  label: string | null;
  schemaOutput: SchemaOutputMode;
  sampling: SamplingParams;
  minCacheablePrefixTokens: number | null;
  cachingMode: CachingMode;
  defaultEffort: string | null;
  maxOutputTokens: number | null;
  outputLimitField: OutputLimitField;
  asOf: string | null;
  source: string | null;
}

const UNKNOWN: ResolvedCapabilities = {
  known: false, label: null, schemaOutput: "unknown", sampling: "unknown", minCacheablePrefixTokens: null, cachingMode: "unknown",
  defaultEffort: null, maxOutputTokens: null, outputLimitField: "unknown", asOf: null, source: null,
};

/** The record for a provider and model, or undefined. `custom` and any id not in the table never match. */
export function findCapabilityRecord(providerId: string, model: string): CapabilityRecord | undefined {
  const m = model.trim().toLowerCase();
  return CAPABILITY_RECORDS.find((r) => r.providerId === providerId && r.model.test(m));
}

export function hasCapabilityRecord(providerId: string, model: string): boolean {
  return findCapabilityRecord(providerId, model) !== undefined;
}

/** Everything known about a model. An unrecognised model, and a custom endpoint, get the all-unknown answer. */
export function capabilitiesFor(providerId: string, model: string): ResolvedCapabilities {
  const r = findCapabilityRecord(providerId, model);
  if (r === undefined) return { ...UNKNOWN, outputLimitField: PROVIDER_OUTPUT_LIMIT_FIELD[providerId]?.field ?? "unknown" };
  return {
    known: true, label: r.label, schemaOutput: r.schemaOutput, sampling: r.sampling, minCacheablePrefixTokens: r.minCacheablePrefixTokens,
    cachingMode: r.cachingMode, defaultEffort: r.defaultEffort, maxOutputTokens: r.maxOutputTokens, outputLimitField: r.outputLimitField,
    asOf: r.asOf, source: r.source,
  };
}

/**
 * A plain sentence for `purix provider status` and `purix doctor` when a configured model has no record, else undefined.
 * It says what the absence costs, so it is not read as a fault: Purix still works, it just does not use any provider feature.
 */
export function capabilityWarning(providerId: string, model: string): string | undefined {
  if (hasCapabilityRecord(providerId, model)) return undefined;
  return `Purix has no capability record for model "${model}" (${providerId}). It still works, but it will not use caching, schema-constrained output or a larger output limit with this model, and a reply that is cut off is retried at a fixed ${UNKNOWN_MODEL_RETRY_MAX_OUTPUT_TOKENS.toLocaleString("en-US")} tokens.`;
}
