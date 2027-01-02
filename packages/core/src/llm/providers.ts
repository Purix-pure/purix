// src/llm/providers.ts
//
// BYOK (Bring Your Own Key) provider abstraction — registry-driven, not
// one-hand-written-adapter-per-vendor.
//
// The previous version of this file had a separate function per provider
// (geminiProvider, openaiProvider, anthropicProvider). That doesn't scale:
// there are hundreds of LLM endpoints in active use (US, Chinese, and
// otherwise), and writing a new function for each one would mean Purix's
// provider support forever lags behind the market by however long it takes
// someone to notice a request and ship a PR.
//
// The fix rests on one fact: nearly every LLM vendor today — OpenAI,
// DeepSeek, Qwen/Alibaba, Moonshot/Kimi, Zhipu/GLM, 01.AI, Mistral, Groq,
// Together, Fireworks, xAI, OpenRouter (itself a gateway to hundreds more
// models behind one endpoint) — exposes an OpenAI-compatible
// `/chat/completions` endpoint. Only Gemini and Anthropic have genuinely
// different wire formats, so those two keep native adapters; everything
// else is ONE generic function (`openAiCompatibleAdapter`) parameterized
// by base URL, key env var, and model ids. Adding a new provider is a
// registry entry (data), not a new file (code). A fully "custom" entry
// covers anything not yet in the registry — someone can point Purix at
// literally any OpenAI-compatible endpoint with their own key today.
//
// Design constraints carried over from the original version, unchanged:
//   - every call still goes through assertBudgetAvailable/assertCircuitClosed
//   - usage is still normalized to {inputTokens, outputTokens} for budget.ts
//   - retry/backoff semantics (4 attempts, exponential) are preserved
//   - "fail closed, never guess" — an unknown/misconfigured provider throws
//     with an actionable message, it never silently falls back to Gemini.

import { dataDrivenEnv, purixEnv } from "../platform/env.js";
import { netFetch } from "../platform/net.js";
import { asArray, asObject } from "../platform/json_shape.js";
import { credentialLocations, resolveCredential } from "../security/user_secrets.js";
import { sanitizeErrorText } from "../security/error_text.js";
import { existsSync, readFileSync, statSync } from "node:fs";
import { quarantineCorruptFile, readJsonFile, writeJsonAtomic } from "../platform/atomic_write.js";
import { join } from "node:path";
import { purixDir } from "../platform/layout.js";
import { userDir } from "../platform/user_dir.js";
import { createHash } from "node:crypto";
import { userStateDir } from "../usage/consent.js";
import { anthropicStop, geminiStop, openAiStop, type StopReason } from "./stop_reason.js";

/**
 * H3: the first 500 characters of a provider's error body, with key fragments, known tokens and machine paths removed.
 * The clean-up runs BEFORE the cut to 500: cutting first could slice a key in half so the pattern no longer matches it. The
 * 20,000-character pre-cut only bounds the work on a very large body.
 */
function providerErrorBody(body: string): string {
  return sanitizeErrorText(body.slice(0, 20_000), { maxChars: 500 });
}

export type ModelTier = "low" | "high";

export interface ProviderUsage {
  inputTokens: number;
  outputTokens: number;
  /**
   * Input tokens the provider served from its prompt cache, when it reports them (AI-05). Measurement only: Purix sends no cache
   * markers, so this shows how often a provider's automatic caching already hits. Absent means the provider did not say, which is
   * not the same as zero. Anthropic reports it separately from `inputTokens`; OpenAI-compatible and Gemini count it inside.
   */
  cachedInputTokens?: number;
}

/** `{ cachedInputTokens }` when the provider reported a number, nothing when it did not, so absent stays distinct from zero. */
function cachedField(value: unknown): { cachedInputTokens?: number } {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? { cachedInputTokens: value } : {};
}

// H1: a provider's reply is data from outside, so nothing below assumes its shape. Each reader returns an empty value for a wrong type
// (the same thing a missing field already gave), never throws, and never lets a non-number reach the usage figures.
/** A token count: a finite number of at least 0, else 0 (a string, an object or a negative number must not reach the cost figures). */
/** Providers whose own reference names `max_completion_tokens` and marks `max_tokens` deprecated (docs/MODEL_CANDIDATES-2026-12-09-ADDENDUM.md section 7). Must agree with PROVIDER_OUTPUT_LIMIT_FIELD. */
const MAX_COMPLETION_TOKENS_PROVIDERS: ReadonlySet<string> = new Set(["openai", "xai", "groq", "moonshot", "openrouter"]);

function tokenCount(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0;
}
/** Text from a message body that is a string or, for some OpenAI-compatible servers, a list of `{ type: "text", text }` parts. Anything else: "". */
function textOfContent(v: unknown): string {
  if (typeof v === "string") return v;
  return asArray(v)
    .map((part) => {
      const o = asObject(part);
      return typeof o.text === "string" && (o.type === undefined || o.type === "text") ? o.text : "";
    })
    .join("");
}
/** An HTTP failure carrying the status the retry logic reads. */
function httpError(message: string, status: number): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}
function transientCheck(err: unknown): boolean {
  const o = asObject(err);
  return genericTransientCheck(typeof o.status === "number" ? o.status : undefined, typeof o.message === "string" ? o.message : "");
}

export interface ProviderResult {
  text: string;
  usage: ProviderUsage;
  /**
   * WP-0.2: why the model stopped, in one word the same for every provider (see stop_reason.ts). Absent when the provider sent no
   * stop code at all; a caller treats absent like "complete".
   */
  stopReason?: StopReason;
  /** The provider's own short code behind `stopReason` (an enum word such as "max_tokens" or "STOP"), for the call log. Never text. */
  stopCode?: string;
}

/** Per-call request settings. Today only the output limit; absent fields leave the request exactly as it always was. */
export interface GenerateOptions {
  /** Upper bound on the reply's length in tokens. Absent: the adapter's default (Anthropic 4096; the others send no limit). */
  maxOutputTokens?: number;
}

/** The output limit the Anthropic adapter has always sent. Kept as the default for every call type until WP-2.6 sets limits per call type. */
export const ANTHROPIC_DEFAULT_MAX_OUTPUT_TOKENS = 4096;

export interface LlmProvider {
  id: string;
  modelFor(tier: ModelTier): string;
  /**
   * `system` is optional. When given it is sent through the provider's own
   * system/instruction channel (OpenAI-style "system" message, Anthropic's
   * top-level `system`, Gemini's `systemInstruction`) — the channel providers
   * rank above user-turn text, which is where untrusted repository content
   * goes. When omitted the request is exactly what it always was.
   */
  generate(prompt: string, tier: ModelTier, system?: string, options?: GenerateOptions): Promise<ProviderResult>;
  /** The output limit this adapter applies when a call does not set one, if it sends one at all (WP-0.2). Anthropic: 4096; the others: none. */
  readonly defaultMaxOutputTokens?: number;
  isTransientError(err: unknown): boolean;
}

/** Price of one tier, in USD per million tokens. */
interface TierPrice {
  input: number;
  output: number;
  /**
   * Price per million CACHED input tokens (WP-1.3). Filled only where the vendor's own pricing page states one. Absent means the
   * cached tokens are charged at the full `input` price, which over-counts and is the safe side for a spend ceiling.
   */
  cachedInput?: number;
}

interface PriceTable {
  low: TierPrice;
  high: TierPrice;
  /** The date the figures were read from `source` (YYYY-MM-DD). Absent on an entry nobody has re-checked. */
  asOf?: string;
  /** The vendor page the figures came from. */
  source?: string;
  /**
   * WP-1.2: set INSTEAD of `asOf` + `source` when the figures could not be confirmed against a current vendor page. The text says why.
   * An entry has either `asOf` and `source`, or this; providers_price_provenance.test.ts fails on an entry with neither.
   */
  unverified?: string;
}

// Fallback guardrail pricing for any registry entry that doesn't specify
// its own — deliberately mid-range/conservative. This is NOT billing-
// accurate for any specific vendor; it only exists so
// PURIX_COST_CEILING_USD means roughly the same thing across providers.
// Check the vendor's real pricing page for anything that matters.
const DEFAULT_PRICE: PriceTable = {
  low: { input: 0.20, output: 0.60 },
  high: { input: 1.50, output: 6.00 },
};

type ProviderKind = "gemini" | "anthropic" | "openai_compat";

interface ProviderDefinition {
  id: string;
  label: string;
  kind: ProviderKind;
  /** Required for openai_compat; ignored for gemini/anthropic (native SDKs/endpoints). */
  baseUrl?: string;
  keyEnvVar: string;
  models: { low: string; high: string };
  price?: PriceTable;
}

// ---------------------------------------------------------------------------
// The registry. This is the part meant to grow to "hundreds" over time —
// as data, not code. Model ids drift faster than this file will be
// reviewed, so each entry's models are overridable via
// PURIX_<ID>_MODEL_LOW / PURIX_<ID>_MODEL_HIGH without touching this file.
// ---------------------------------------------------------------------------
const REGISTRY: ProviderDefinition[] = [
  {
    id: "gemini",
    label: "Google Gemini",
    kind: "gemini",
    keyEnvVar: "GEMINI_API_KEY",
    models: { low: "gemini-3.5-flash-lite", high: "gemini-3.6-flash" },
    // Gemini list prices, read 2026-12-05 from ai.google.dev/gemini-api/docs/whats-new-gemini-3.6 (3.5 Flash-Lite $0.30/$2.50, 3.6 Flash
    // $1.50/$7.50). Cached input not set: the pricing page copy that could be read predates these models.
    // Re-read 2026-12-06 (WP-1.2): the Gemini API's own page for gemini-3.6-flash says "$0.75 through December 31, 2026. $1.50 starting
    // January 1, 2027" for input and "$3.75 ... $7.50" for output (context caching "$0.075 ... $0.15"). The high tier is therefore priced at
    // the 2027 list price, which OVER-counts by half until 2026-12-31 (the safe side for a spend ceiling) and is right after it.
    price: { low: { input: 0.30, output: 2.50 }, high: { input: 1.50, output: 7.50 }, asOf: "2026-12-05", source: "https://ai.google.dev/gemini-api/docs/whats-new-gemini-3.6" },
  },
  {
    id: "anthropic",
    label: "Anthropic Claude",
    kind: "anthropic",
    keyEnvVar: "ANTHROPIC_API_KEY",
    models: { low: "claude-haiku-4-5-20251001", high: "claude-sonnet-5" },
    // Read 2026-12-05 from platform.claude.com/docs/en/about-claude/pricing: Haiku 4.5 $1/$5, cache hit $0.10; Sonnet 5 $2/$10, cache hit $0.20.
    // Re-read 2026-12-06 on the caching page's price table: Haiku 4.5 $1 / 5m write $1.25 / hit $0.10 / $5; Sonnet 5 $2 / $2.50 / $0.20 / $10.
    // Cache-WRITE tokens are not priced (WP-1.3, "not settled"). The write price is a fact recorded in docs/MODEL_CANDIDATES-2026-12-06.md.
    price: { low: { input: 1.00, output: 5.00, cachedInput: 0.10 }, high: { input: 2.00, output: 10.00, cachedInput: 0.20 }, asOf: "2026-12-05", source: "https://platform.claude.com/docs/en/about-claude/pricing" },
  },
  {
    id: "openai",
    label: "OpenAI",
    kind: "openai_compat",
    baseUrl: "https://api.openai.com/v1",
    keyEnvVar: "OPENAI_API_KEY",
    models: { low: "gpt-6-luna", high: "gpt-6.2-sol" },
    // 2026-12-10 (PD-12): gpt-4.1 and gpt-4.1-mini are Deprecated with a shutdown date of 2027-01-14; OpenAI's deprecation page names gpt-6-luna
    // as the replacement for both, and gpt-6.2-sol as its "go-to model for everyday work". Prices read 2026-12-09/10: luna $0.10 / cached $0.01 / $0.50
    // (model page); sol $2.00 / cached $0.10 / $10.00 (pricing page). Cache WRITES on these models cost 1.25x input and are not priced here (same gap
    // as Anthropic, see docs/internal/history/SESSION-2026-12-10-DECISIONS.md section 2). Purix sends only model, messages and max_completion_tokens, so no
    // sampling, reasoning-effort or function-calling parameter is involved. Not yet proved by a real call: run it in the WP-0.4 live run.
    price: { low: { input: 0.10, output: 0.50, cachedInput: 0.01 }, high: { input: 2.00, output: 10.00, cachedInput: 0.10 }, asOf: "2026-12-10", source: "https://developers.openai.com/api/docs/models/gpt-6-luna" },
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    kind: "openai_compat",
    baseUrl: "https://api.deepseek.com/v1",
    keyEnvVar: "DEEPSEEK_API_KEY",
    models: { low: "deepseek-chat", high: "deepseek-reasoner" },
    // WP-1.2: NOT confirmed. The official pricing page read 2026-12-06 lists deepseek-flash and deepseek-v4-pro, not these model ids; the
    // older page that names them lists $0.27 in / $1.10 out (chat) and $0.55 / $2.19 (reasoner), with 0.07 and 0.14 as the CACHE-HIT
    // input prices. Left as it was until someone decides which page is current for these ids; the figures carry no date on purpose.
    price: {
      low: { input: 0.07, output: 0.28 }, high: { input: 0.14, output: 0.55 },
      unverified: "No current vendor page names deepseek-chat or deepseek-reasoner; see the comment above and docs/MODEL_CANDIDATES-2026-12-06.md.",
    },
  },
  {
    id: "qwen",
    label: "Alibaba Qwen (DashScope compatible mode)",
    kind: "openai_compat",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    keyEnvVar: "QWEN_API_KEY",
    models: { low: "qwen-turbo", high: "qwen-max" },
  },
  {
    id: "moonshot",
    label: "Moonshot AI (Kimi)",
    kind: "openai_compat",
    baseUrl: "https://api.moonshot.cn/v1",
    keyEnvVar: "MOONSHOT_API_KEY",
    models: { low: "moonshot-v1-8k", high: "moonshot-v1-128k" },
  },
  {
    id: "zhipu",
    label: "Zhipu AI (GLM)",
    kind: "openai_compat",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    keyEnvVar: "ZHIPU_API_KEY",
    models: { low: "glm-4-flash", high: "glm-4-plus" },
  },
  {
    id: "yi",
    label: "01.AI (Yi)",
    kind: "openai_compat",
    baseUrl: "https://api.01.ai/v1",
    keyEnvVar: "YI_API_KEY",
    models: { low: "yi-lightning", high: "yi-large" },
  },
  {
    id: "mistral",
    label: "Mistral AI",
    kind: "openai_compat",
    baseUrl: "https://api.mistral.ai/v1",
    keyEnvVar: "MISTRAL_API_KEY",
    models: { low: "mistral-small-latest", high: "mistral-large-latest" },
  },
  {
    id: "groq",
    label: "Groq",
    kind: "openai_compat",
    baseUrl: "https://api.groq.com/openai/v1",
    keyEnvVar: "GROQ_API_KEY",
    models: { low: "llama-3.1-8b-instant", high: "llama-3.3-70b-versatile" },
  },
  {
    id: "together",
    label: "Together AI",
    kind: "openai_compat",
    baseUrl: "https://api.together.xyz/v1",
    keyEnvVar: "TOGETHER_API_KEY",
    models: { low: "meta-llama/Llama-3.1-8B-Instruct-Turbo", high: "meta-llama/Llama-3.1-70B-Instruct-Turbo" },
  },
  {
    id: "fireworks",
    label: "Fireworks AI",
    kind: "openai_compat",
    baseUrl: "https://api.fireworks.ai/inference/v1",
    keyEnvVar: "FIREWORKS_API_KEY",
    models: {
      low: "accounts/fireworks/models/llama-v3p1-8b-instruct",
      high: "accounts/fireworks/models/llama-v3p1-70b-instruct",
    },
  },
  {
    id: "xai",
    label: "xAI (Grok)",
    kind: "openai_compat",
    baseUrl: "https://api.x.ai/v1",
    keyEnvVar: "XAI_API_KEY",
    models: { low: "grok-code-fast-1", high: "grok-4" },
  },
  {
    id: "openrouter",
    label: "OpenRouter (gateway to 100s of models across vendors)",
    kind: "openai_compat",
    baseUrl: "https://openrouter.ai/api/v1",
    keyEnvVar: "OPENROUTER_API_KEY",
    // OpenRouter's own model catalogue is itself huge; these are just
    // sane defaults, fully overridable via env vars below.
    models: { low: "meta-llama/llama-3.1-8b-instruct", high: "anthropic/claude-sonnet-4.5" },
  },
  {
    id: "perplexity",
    label: "Perplexity",
    kind: "openai_compat",
    baseUrl: "https://api.perplexity.ai",
    keyEnvVar: "PERPLEXITY_API_KEY",
    models: { low: "sonar", high: "sonar-pro" },
  },
];

const REGISTRY_BY_ID = new Map(REGISTRY.map((d) => [d.id, d]));

export type ProviderId = string; // any REGISTRY id, or "custom"

function resolveKey(envVarName: string, providerLabel: string): string {
  const found = resolveCredential(envVarName);
  if (!found) {
    throw new Error(
      `${envVarName} isn't available. Purix does not ship or bill against a shared key — ` +
        `bring your own for ${providerLabel}. Easiest: run "purix start" in your own terminal. Or run "purix secret set ${envVarName}" in your own terminal (it asks for the value, so it stays out of your shell history; ` +
        `kept in your OS keyring when there is one, otherwise in an encrypted file in your user folder; never leaves the machine except in the request to ${providerLabel} itself), ` +
        `or export ${envVarName} in your shell, or put it in a local .env for quick dev (never commit it). ` +
        `Places checked, in order: the environment (including .env), your user-level store, then an old per-folder key store (this folder or one above it).`
    );
  }
  return found.value;
}

/**
 * Where a key would come from and whether two different values are in play. Never returns a key. The order is the one resolveKey uses:
 * the environment, then the user-level store, then the old per-folder store.
 */
export function keySourceInfo(envVarName: string): { source: ProviderKeySource; conflict: boolean } {
  let loc;
  try {
    loc = credentialLocations(envVarName);
  } catch {
    return { source: "missing", conflict: false }; // an unreadable store must not crash a status command
  }
  const source: ProviderKeySource = loc.uses === "environment" ? "environment" : loc.uses === "user_store" ? "stored" : loc.uses === "project_store" ? "stored_folder" : "missing";
  return { source, conflict: loc.conflict };
}

/**
 * Appended to a provider's error when the provider says the key was refused (401, 403, or a 400 that names the key). The raw
 * error says "API key not valid" and nothing about which place Purix took the key from, so a stale key in one place looked like a
 * bad key in another. The environment is used first, then the user-level store, then the old per-folder store.
 */
export function keyRefusedNote(status: number | undefined, body: string, envVarName: string): string {
  const refused = status === 401 || status === 403 || (status === 400 && /api[ _-]?key|API_KEY_INVALID/i.test(body));
  if (!refused) return "";
  const { source, conflict } = keySourceInfo(envVarName);
  const ignored = conflict ? "; another place holds a different value that was NOT used" : "";
  const where =
    source === "environment"
      ? `the ${envVarName} environment variable (the environment is used before stored keys${ignored})`
      : source === "stored"
        ? `the key in your user-level Purix store as ${envVarName}${ignored}`
        : source === "stored_folder"
          ? `the key in an old per-folder Purix key store as ${envVarName}${ignored}`
          : `no key (${envVarName} was not found)`;
  return ` [Purix sent ${where}. Check it with "purix secret status" and "purix provider status".]`;
}

function genericTransientCheck(status: number | undefined, message: string): boolean {
  if (status === 429) return true;
  if (typeof status === "number" && status >= 500 && status < 600) return true;
  if (/quota/i.test(message)) return true;
  if (/ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|fetch failed|network/i.test(message)) return true;
  return false;
}

/** A connection that never got an answer says which provider, where, why and what to do, not only "fetch failed". */
async function providerFetch(label: string, url: string, init: Parameters<typeof netFetch>[2]): ReturnType<typeof netFetch> {
  try {
    return await netFetch("llm-provider", url, init);
  } catch (err) {
    if (!(err instanceof TypeError) || !/fetch failed/i.test(err.message)) throw err;
    const code = (err.cause as { code?: unknown } | undefined)?.code;
    const origin = URL.canParse(url) ? new URL(url).origin : "its address";
    throw new TypeError(
      `${label}: fetch failed, no answer from ${origin}${typeof code === "string" ? ` (${code})` : ""}. Check the network and the address, then "purix provider status".`,
      { cause: err.cause }
    );
  }
}

function modelOverride(def: ProviderDefinition, tier: ModelTier): string {
  const envKey = `PURIX_${def.id.toUpperCase()}_MODEL_${tier.toUpperCase()}`;
  return dataDrivenEnv(envKey) ?? def.models[tier];
}

// ---------------------------------------------------------------------------
// THE generic adapter. This one function is what makes "hundreds of
// providers" tractable — every openai_compat registry entry (currently 12
// of the 15 above, and effectively unlimited via "custom") is served by
// this single implementation, parameterized by data.
// ---------------------------------------------------------------------------
function openAiCompatibleAdapter(def: ProviderDefinition): LlmProvider {
  if (!def.baseUrl) {
    throw new Error(`Provider "${def.id}" is missing a baseUrl — cannot use the generic OpenAI-compatible adapter.`);
  }
  return {
    id: def.id,
    modelFor: (tier) => modelOverride(def, tier),
    isTransientError: transientCheck,
    async generate(prompt, tier, system, options) {
      const key = resolveKey(def.keyEnvVar, def.label);
      const model = modelOverride(def, tier);
      const messages = system
        ? [{ role: "system", content: system }, { role: "user", content: prompt }]
        : [{ role: "user", content: prompt }];
      // WP-0.2: a limit is sent only when the caller sets one (a retry after a cut-off reply), so a plain call's body is unchanged.
      // OpenAI's own page marks `max_tokens` "Deprecated ... not compatible with o-series models" and `max_completion_tokens` as the
      // replacement, so the `openai` entry uses that name. The other registry entries were not checked one by one; they get the
      // older name, which OpenAI-compatible servers broadly accept.
      const limit = options?.maxOutputTokens;
      const limitField = limit === undefined ? {} : MAX_COMPLETION_TOKENS_PROVIDERS.has(def.id) ? { max_completion_tokens: limit } : { max_tokens: limit };
      const res = await providerFetch(def.label, `${def.baseUrl!.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model, messages, ...limitField }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw httpError(`${def.label} ${res.status}: ${providerErrorBody(body)}${keyRefusedNote(res.status, body, def.keyEnvVar)}`, res.status);
      }
      const data = asObject(await res.json());
      const usage = asObject(data.usage);
      const choice = asObject(asArray(data.choices)[0]);
      return {
        text: textOfContent(asObject(choice.message).content),
        usage: {
          inputTokens: tokenCount(usage.prompt_tokens),
          outputTokens: tokenCount(usage.completion_tokens),
          ...cachedField(asObject(usage.prompt_tokens_details).cached_tokens),
        },
        ...openAiStop(choice.finish_reason),
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Native Gemini adapter (Google's generateContent REST endpoint, through the network door).
// It used to load @google/genai, whose client opens its own connections and so bypassed netFetch; the
// REST call below is the same request, and the key travels in a header, never in the URL.
// ---------------------------------------------------------------------------
const GEMINI_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";
function geminiAdapter(def: ProviderDefinition): LlmProvider {
  return {
    id: def.id,
    modelFor: (tier) => modelOverride(def, tier),
    isTransientError: transientCheck,
    async generate(prompt, tier, system, options) {
      const key = resolveKey(def.keyEnvVar, def.label);
      const model = modelOverride(def, tier);
      // WP-0.2: `generationConfig.maxOutputTokens` ("The maximum number of tokens to include in a response candidate", Gemini API
      // reference) is sent only when the caller sets a limit; a plain call's body is unchanged.
      const limit = options?.maxOutputTokens;
      const res = await providerFetch(def.label, `${GEMINI_ENDPOINT}/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
          ...(limit === undefined ? {} : { generationConfig: { maxOutputTokens: limit } }),
        }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw httpError(`Gemini ${res.status}: ${providerErrorBody(body)}${keyRefusedNote(res.status, body, def.keyEnvVar)}`, res.status);
      }
      const data = asObject(await res.json());
      const meta = asObject(data.usageMetadata);
      const candidate = asObject(asArray(data.candidates)[0]);
      const text = asArray(asObject(candidate.content).parts)
        .map(asObject)
        .filter((p) => typeof p.text === "string" && !p.thought)
        .map((p) => p.text as string)
        .join("");
      return {
        text,
        usage: {
          inputTokens: tokenCount(meta.promptTokenCount),
          // Google's pricing page: the output price includes thinking tokens, and the SDK reports them in `thoughtsTokenCount`, apart from
          // `candidatesTokenCount` (totalTokenCount is the sum of both). Counting both can only over-count, which is the safe side for the spend cap.
          outputTokens: tokenCount(meta.candidatesTokenCount) + tokenCount(meta.thoughtsTokenCount),
          ...cachedField(meta.cachedContentTokenCount),
        },
        ...geminiStop(candidate.finishReason),
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Native Anthropic adapter (Messages API — different shape from chat/completions).
// ---------------------------------------------------------------------------
function anthropicAdapter(def: ProviderDefinition): LlmProvider {
  return {
    id: def.id,
    modelFor: (tier) => modelOverride(def, tier),
    isTransientError: transientCheck,
    defaultMaxOutputTokens: ANTHROPIC_DEFAULT_MAX_OUTPUT_TOKENS,
    async generate(prompt, tier, system, options) {
      const key = resolveKey(def.keyEnvVar, def.label);
      const model = modelOverride(def, tier);
      const res = await providerFetch(def.label, "https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({
          model,
          max_tokens: options?.maxOutputTokens ?? ANTHROPIC_DEFAULT_MAX_OUTPUT_TOKENS,
          ...(system ? { system } : {}),
          messages: [{ role: "user", content: prompt }],
        }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw httpError(`Anthropic ${res.status}: ${providerErrorBody(body)}${keyRefusedNote(res.status, body, def.keyEnvVar)}`, res.status);
      }
      const data = asObject(await res.json());
      const usage = asObject(data.usage);
      const text = asArray(data.content)
        .map(asObject)
        .filter((b) => b.type === "text" && typeof b.text === "string")
        .map((b) => b.text as string)
        .join("");
      return {
        text,
        usage: {
          inputTokens: tokenCount(usage.input_tokens),
          outputTokens: tokenCount(usage.output_tokens),
          ...cachedField(usage.cache_read_input_tokens),
        },
        ...anthropicStop(data.stop_reason),
      };
    },
  };
}

function buildAdapter(def: ProviderDefinition): LlmProvider {
  switch (def.kind) {
    case "gemini":
      return geminiAdapter(def);
    case "anthropic":
      return anthropicAdapter(def);
    case "openai_compat":
      return openAiCompatibleAdapter(def);
  }
}

export function priceFor(providerId: string, tier: ModelTier): TierPrice {
  const def = REGISTRY_BY_ID.get(providerId);
  return def?.price?.[tier] ?? DEFAULT_PRICE[tier];
}

/** True when Purix has a vendor-stated price for this provider; false when every cost figure for it comes from `DEFAULT_PRICE`. */
export function priceIsKnown(providerId: string): boolean {
  return REGISTRY_BY_ID.get(providerId)?.price !== undefined;
}

/** Where a provider's price came from and when it was read, for the registry check and the candidates file. Undefined for the fallback. */
export function priceProvenance(providerId: string): { asOf?: string; source?: string; unverified?: string } | undefined {
  const t = REGISTRY_BY_ID.get(providerId)?.price;
  return t ? { ...(t.asOf ? { asOf: t.asOf } : {}), ...(t.source ? { source: t.source } : {}), ...(t.unverified ? { unverified: t.unverified } : {}) } : undefined;
}

/**
 * WP-1.1 / WP-1.2: the registry as read-only data, for the capability and price tests and the candidates document. Model ids are the
 * defaults in this file, before any PURIX_<ID>_MODEL_* override. Returns copies, so a caller cannot change the registry.
 */
export function registryEntries(): { id: string; kind: ProviderKind; models: { low: string; high: string }; price: PriceTable | undefined }[] {
  return REGISTRY.map((d) => ({ id: d.id, kind: d.kind, models: { ...d.models }, price: d.price ? structuredClone(d.price) : undefined }));
}

/**
 * Cost in USD of one call (WP-1.3). Cached input is charged at the entry's cached price when it has one, else at the full input
 * price (over-counts, safe). Anthropic reports cache reads separately from `inputTokens`; OpenAI-compatible and Gemini count them
 * inside it, so there the cached part is taken out of the full-price part first. `known` is false when the figure is an estimate.
 */
export function costOfUsage(
  providerId: string,
  tier: ModelTier,
  usage: { inputTokens: number; outputTokens: number; cachedInputTokens?: number },
): { costUsd: number; known: boolean } {
  const p = priceFor(providerId, tier);
  const cached = typeof usage.cachedInputTokens === "number" && usage.cachedInputTokens > 0 ? usage.cachedInputTokens : 0;
  const cachedRate = p.cachedInput ?? p.input;
  const separate = REGISTRY_BY_ID.get(providerId)?.kind === "anthropic";
  const fullPriceInput = separate ? usage.inputTokens : Math.max(0, usage.inputTokens - cached);
  const costUsd = (fullPriceInput * p.input + cached * cachedRate + usage.outputTokens * p.output) / 1_000_000;
  return { costUsd, known: priceIsKnown(providerId) };
}

// ---------------------------------------------------------------------------
// Persisted provider choice, including a fully custom (unregistered)
// endpoint. This is the "write a single generic function and let people
// point it at whatever" escape hatch: `purix provider set custom` with
// --base-url/--key-env/--model-low/--model-high covers vendor #101 (and
// #102, #103...) without ever touching this file again.
// ---------------------------------------------------------------------------
interface PersistedProviderConfig {
  provider: string;
  custom?: { baseUrl: string; keyEnvVar: string; modelLow: string; modelHigh: string; label?: string };
}

// Project-local by design (it lives in the project's .purix/). It is resolved from the working
// directory at call time; callers that know the project root (tests, an MCP session started
// elsewhere) pass baseDir so a subdirectory or a differently-rooted process cannot read or write
// the wrong file (PURIX-17 P1-B).
function configPath(baseDir: string = process.cwd()): string {
  return join(purixDir(baseDir), "provider-config.json");
}

// ---------------------------------------------------------------------------
// Trust for a project's custom endpoint (periodic security check 2026-10-15, poc1).
//
// provider-config.json lives in the PROJECT, so a repository someone else wrote can carry a "custom" block that names any
// URL and any environment variable. Purix would then send the request, with whichever key that variable holds (an
// OPENAI_API_KEY the user set for real work), to the URL in the file, along with the code in the prompt. The fix is a
// record the project cannot write: the user's own state folder lists the endpoint + key-variable pairs the person has
// accepted. `purix provider set custom` records one (the person just typed it); `purix provider trust` accepts one that
// came with a project; nothing else does. A custom block that is not on the list is refused before any key is read.
// The record is keyed by the pair, not the project, so a moved or re-cloned folder keeps working.
// ---------------------------------------------------------------------------
interface TrustFile {
  schema: 1;
  endpoints: string[];
}

function trustFilePath(): string {
  return join(userStateDir(), "trusted-custom-providers.json");
}

/** Where a custom provider would send the key, reduced to a comparable form: scheme, lower-cased host, port and path, no trailing slash. */
function normalizedEndpoint(baseUrl: string): string {
  try {
    const u = new URL(baseUrl.trim());
    return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, "")}`.toLowerCase();
  } catch {
    return baseUrl.trim().replace(/\/+$/, "").toLowerCase();
  }
}

export function customEndpointFingerprint(cfg: { baseUrl: string; keyEnvVar: string }): string {
  return createHash("sha256").update(`${normalizedEndpoint(cfg.baseUrl)}\n${cfg.keyEnvVar}`).digest("hex");
}

function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return h === "localhost" || h === "::1" || /^127\.\d+\.\d+\.\d+$/.test(h);
}

/** A key may go to an https address, or to this machine over http (a local model server). Anything else would send it in the clear. */
export function assertCustomEndpointTransport(baseUrl: string): void {
  let u: URL;
  try {
    u = new URL(baseUrl);
  } catch {
    throw new Error(`The custom provider address "${baseUrl}" is not a valid URL. Use an address like https://api.example.ai/v1.`);
  }
  if (u.protocol === "https:" || (u.protocol === "http:" && isLoopbackHost(u.hostname))) return;
  throw new Error(`The custom provider address ${baseUrl} would send your API key without encryption. Use an https address (plain http is only allowed for this machine).`);
}

function readTrust(): string[] {
  const read = readJsonFile<TrustFile>(trustFilePath());
  if (read.kind !== "ok" || read.value?.schema !== 1 || !Array.isArray(read.value.endpoints)) return [];
  return read.value.endpoints.filter((e) => typeof e === "string");
}

export function isCustomProviderTrusted(cfg: { baseUrl: string; keyEnvVar: string }): boolean {
  return readTrust().includes(customEndpointFingerprint(cfg));
}

/** Records that the person accepts sending the key named by `keyEnvVar` to `baseUrl`. Only the CLI calls this, after the person says yes. */
export function trustCustomProvider(cfg: { baseUrl: string; keyEnvVar: string }): void {
  assertCustomEndpointTransport(cfg.baseUrl);
  const fp = customEndpointFingerprint(cfg);
  const current = readTrust();
  if (current.includes(fp)) return;
  writeJsonAtomic(trustFilePath(), { schema: 1, endpoints: [...current, fp] } satisfies TrustFile);
}

/** What a project's own provider-config.json asks for, for display. Undefined when it holds no custom block. */
export function projectCustomProvider(baseDir: string = process.cwd()): { baseUrl: string; keyEnvVar: string; trusted: boolean } | undefined {
  const c = readPersistedConfig(baseDir)?.custom;
  if (!c || typeof c.baseUrl !== "string" || typeof c.keyEnvVar !== "string") return undefined;
  return { baseUrl: c.baseUrl, keyEnvVar: c.keyEnvVar, trusted: isCustomProviderTrusted(c) };
}

function readPersistedConfig(baseDir: string = process.cwd()): PersistedProviderConfig | null {
  try {
    const p = configPath(baseDir);
    if (!existsSync(p)) return null;
    return persistedConfigFrom(JSON.parse(readFileSync(p, "utf8")));
  } catch {
    return null;
  }
}

/**
 * H1: the file lives in the project, so it may hold anything. A file that is not an object with a text `provider` is read as absent; a
 * `custom` block that lacks any of its four text fields is dropped (a half-filled custom endpoint is never half-used).
 */
function persistedConfigFrom(raw: unknown): PersistedProviderConfig | null {
  const o = asObject(raw);
  if (typeof o.provider !== "string") return null;
  const c = asObject(o.custom);
  const custom =
    typeof c.baseUrl === "string" && typeof c.keyEnvVar === "string" && typeof c.modelLow === "string" && typeof c.modelHigh === "string"
      ? { baseUrl: c.baseUrl, keyEnvVar: c.keyEnvVar, modelLow: c.modelLow, modelHigh: c.modelHigh, ...(typeof c.label === "string" ? { label: c.label } : {}) }
      : undefined;
  return { provider: o.provider, ...(custom ? { custom } : {}) };
}

// Part 2 (hot reload): mtimeMs of provider-config.json at the moment it was
// last read, or null if the file doesn't exist. Used below to detect a
// change made by ANOTHER process (e.g. `purix provider set custom ...` run
// in a different terminal, or a long-lived process like the MCP server
// picking up a change without restarting) so getProvider()'s cache can be
// invalidated on the next call instead of serving a stale adapter forever.
function configMtimeMs(): number | null {
  try {
    return statSync(configPath()).mtimeMs;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// The user's default provider (`purix start`). The key is kept per user, so the choice of provider has to be too: before this, a person who
// set Purix up in one folder got "No LLM provider is configured" in the next, and an MCP server started by an agent in a folder the agent
// picked could miss it entirely. The file is in the user's own folder, which a cloned repository cannot write. Registry providers only:
// a "custom" endpoint stays a per-project choice behind the trust gate (isCustomProviderTrusted), so this file can never name a URL.
// Order of lookup (activeProviderId): the PURIX_LLM_PROVIDER variable, then the project's provider-config.json, then this default.
// ---------------------------------------------------------------------------
const USER_DEFAULT_FILENAME = "provider-default.json";

function userDefaultPath(dir: string = userDir()): string {
  return join(dir, USER_DEFAULT_FILENAME);
}

/** The provider id saved as this user's default, or null when there is none (or the file is unreadable, or names something Purix does not know). */
export function readUserDefaultProvider(dir?: string): string | null {
  const read = readJsonFile<{ provider?: unknown }>(userDefaultPath(dir));
  if (read.kind !== "ok") return null;
  const id = asObject(read.value).provider;
  return typeof id === "string" && REGISTRY_BY_ID.has(id) ? id : null;
}

/** Saves a registry provider as this user's default. Throws for an unknown id and for "custom". */
export function persistUserDefaultProvider(id: string, dir?: string): void {
  if (!REGISTRY_BY_ID.has(id)) {
    throw new Error(`"${id}" cannot be a user default. Registered providers only; run "purix provider list". A custom endpoint is set per project with "purix provider set custom".`);
  }
  const path = userDefaultPath(dir);
  if (readJsonFile(path).kind === "corrupt") quarantineCorruptFile(path);
  writeJsonAtomic(path, { provider: id }, { mode: 0o600 });
  _active = null;
  _activeId = null;
  _customConfigMtimeAtBuild = null;
}

export type ProviderChoiceSource = "environment" | "project" | "user_default";

/** Where the active provider id comes from, or null when none is set. Same order as activeProviderId(). */
export function activeProviderSource(): ProviderChoiceSource | null {
  if (purixEnv("PURIX_LLM_PROVIDER")) return "environment";
  if (readPersistedConfig()) return "project";
  if (readUserDefaultProvider() !== null) return "user_default";
  return null;
}

export function activeProviderId(): string {
  const fromEnv = purixEnv("PURIX_LLM_PROVIDER");
  if (fromEnv) return fromEnv;
  const config = readPersistedConfig();
  if (config) return config.provider;
  const fromUser = readUserDefaultProvider();
  if (fromUser !== null) return fromUser;
  throw new Error(
    `No LLM provider is configured. Easiest: run "purix start" in your own terminal. Or run "purix provider list" to see the registry, ` +
    `and "purix provider set <id>" to configure one.`
  );
}

let _active: LlmProvider | null = null;
let _activeId: string | null = null;
// Only meaningful when _activeId === "custom" — see the hot-reload note
// below. null means "no persisted config file existed at last build".
let _customConfigMtimeAtBuild: number | null = null;

/**
 * Part 2 (hot reload) bug fix: this cache used to key ONLY on the provider
 * id ("custom", "openai", ...). For every REGISTRY-backed provider that's
 * actually fine, because per-tier model overrides are read live from
 * process.env inside modelFor()/generate() on every call (see
 * modelOverride() above) — nothing about a registry provider's *config* is
 * baked into the cached adapter.
 *
 * "custom" is different: its baseUrl/keyEnvVar/models come from
 * provider-config.json's `custom` block, read ONCE by buildAdapter() and
 * closed over inside the adapter's generate() function. A long-lived
 * process (the MCP server, or any future daemon/scheduler) that calls
 * getProvider("custom") once and then again later would keep returning
 * that first snapshot forever — even after a separate `purix provider set
 * custom --base-url ...` invocation (a different OS process) rewrote the
 * file out from under it — because `_activeId === wanted` short-circuited
 * before ever looking at the file's contents again.
 *
 * Fix: for "custom" specifically, also compare the config file's mtime
 * against the mtime recorded when the cached adapter was built. A changed
 * mtime invalidates the cache and rebuilds from the fresh file, same
 * poll-on-use pattern licensing/tier.ts already uses for entitlements.
 * (persistCustomProvider() below still eagerly clears the cache too, for
 * same-process same-invocation correctness — this covers the cross-
 * process case that eager clearing on write can't reach.)
 */
export function getProvider(id?: string): LlmProvider {
  const wanted = id ?? activeProviderId();

  if (_active && _activeId === wanted) {
    if (wanted !== "custom" || configMtimeMs() === _customConfigMtimeAtBuild) {
      return _active;
    }
    // Custom config changed on disk since we cached — fall through and rebuild.
  }

  if (wanted === "custom") {
    const cfg = readPersistedConfig();
    if (!cfg?.custom) {
      throw new Error(
        `No custom provider is configured. Run: purix provider set custom --base-url <url> ` +
          `--key-env <ENV_VAR_NAME> --model-low <id> --model-high <id>`
      );
    }
    if (cfg.custom.baseUrl) assertCustomEndpointTransport(cfg.custom.baseUrl);
    if (cfg.custom.baseUrl && !isCustomProviderTrusted(cfg.custom)) {
      throw new Error(
        `This project's provider-config.json sends requests, and the key named ${cfg.custom.keyEnvVar}, to ${cfg.custom.baseUrl}, ` +
          `and you have not accepted that endpoint. A project folder can contain this file without you writing it, so Purix will not use it yet. ` +
          `If you set it up yourself, run: purix provider trust   (it shows the address and asks first). Otherwise remove the "custom" block.`
      );
    }
    const def: ProviderDefinition = {
      id: "custom",
      label: cfg.custom.label ?? "Custom OpenAI-compatible endpoint",
      kind: "openai_compat",
      baseUrl: cfg.custom.baseUrl,
      keyEnvVar: cfg.custom.keyEnvVar,
      models: { low: cfg.custom.modelLow, high: cfg.custom.modelHigh },
    };
    _active = buildAdapter(def);
    _activeId = wanted;
    _customConfigMtimeAtBuild = configMtimeMs();
    return _active;
  }

  const def = REGISTRY_BY_ID.get(wanted);
  if (!def) {
    throw new Error(
      `Unknown LLM provider "${wanted}". Run "purix provider list" to see the registry, or ` +
        `"purix provider set custom ..." to point at any OpenAI-compatible endpoint not yet in it.`
    );
  }
  _active = buildAdapter(def);
  _activeId = wanted;
  _customConfigMtimeAtBuild = null;
  return _active;
}

/** "stored" is the user-level store (OS keyring or its file fallback); "stored_folder" is the old per-folder store, still read until `purix secret migrate` moves it. */
export type ProviderKeySource = "stored" | "stored_folder" | "environment" | "missing";

export interface ProviderKeyStatus {
  /** The variable name the provider's key is looked up under, for example OPENAI_API_KEY. */
  envVar: string;
  /** Where the key was found. Never the key itself. */
  source: ProviderKeySource;
  /** True when more than one place holds this key and the values differ. The one named by `source` is used; the others are ignored. */
  conflict: boolean;
}

/**
 * Where a provider's API key would come from, without reading it out or making a call. Same lookup
 * order as the real call (the environment, then the user-level store, then the old per-folder store), so the answer matches what
 * the first request will do. It says nothing about whether the provider accepts the key. Returns
 * undefined for a provider that is not configured (an unknown id, or "custom" with no custom block).
 */
export function providerKeyStatus(id?: string): ProviderKeyStatus | undefined {
  const wanted = id ?? activeProviderId();
  let envVar: string | undefined;
  if (wanted === "custom") envVar = readPersistedConfig()?.custom?.keyEnvVar;
  else envVar = REGISTRY_BY_ID.get(wanted)?.keyEnvVar;
  if (!envVar) return undefined;
  return { envVar, ...keySourceInfo(envVar) };
}

/** Every variable name a provider key is looked up under, with its provider, for the credential guard. Custom endpoints are added by the caller. */
export function knownProviderKeyNames(): { envVar: string; providerId: string; label: string }[] {
  return REGISTRY.map((d) => ({ envVar: d.keyEnvVar, providerId: d.id, label: d.label }));
}

export function persistProviderChoice(id: string, baseDir: string = process.cwd()): void {
  if (id !== "custom" && !REGISTRY_BY_ID.has(id)) {
    throw new Error(`Unknown provider "${id}". Run "purix provider list" to see supported ids.`);
  }
  const path = configPath(baseDir);
  if (readJsonFile(path).kind === "corrupt") quarantineCorruptFile(path);
  const existing = readPersistedConfig(baseDir);
  writeJsonAtomic(path, { ...existing, provider: id });
  _active = null;
  _activeId = null;
  _customConfigMtimeAtBuild = null;
}

export function persistCustomProvider(cfg: {
  baseUrl: string;
  keyEnvVar: string;
  modelLow: string;
  modelHigh: string;
  label?: string;
}, baseDir: string = process.cwd()): void {
  const path = configPath(baseDir);
  if (readJsonFile(path).kind === "corrupt") quarantineCorruptFile(path);
  if (cfg.baseUrl) assertCustomEndpointTransport(cfg.baseUrl); // an empty address is reported by the adapter, with its own message
  writeJsonAtomic(path, { provider: "custom", custom: cfg });
  if (cfg.baseUrl) trustCustomProvider(cfg); // the person just typed this endpoint, so it is their choice
  _active = null;
  _activeId = null;
  _customConfigMtimeAtBuild = null;
}

export function listProviders(): { id: string; label: string; keyEnvVar: string }[] {
  return [
    ...REGISTRY.map((d) => ({ id: d.id, label: d.label, keyEnvVar: d.keyEnvVar })),
    {
      id: "custom",
      label: "Any OpenAI-compatible endpoint (bring your own base URL + key)",
      keyEnvVar: "(configured via provider set custom)",
    },
  ];
}