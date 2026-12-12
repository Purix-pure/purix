// src/llm/context/cache_floors.ts
//
// Minimum cacheable prompt prefix per provider/model (ADR-057, as amended 2026-09-28). Why this exists: provider prompt caching FAILS
// SILENTLY below a per-model minimum — Anthropic's docs state a shorter prefix "will be processed without caching, and no error is
// returned" — and the cheap tiers have had the HIGHEST floors. Restructuring a prompt for caching when its shared prefix is under the
// floor buys nothing, so restructuring is gated on this answer.
//
// WP-1.1: the figures no longer live here. They are records in ../capabilities.ts, each with the date it was read and the vendor page.
// This function is the old entry point kept so its callers and tests do not change. Anything not positively recognised returns null
// ("unknown"), and unknown means DON'T restructure — the safe direction.
//
// What the 2026-12-06 reading changed against the 2026-09-28 table (the vendor's caching page, "Cache limitations"):
//   claude-sonnet-5-5   1,024 -> 512   (the old pattern /sonnet-(5|4-[56]|4)\b/ also matched it)
//   claude-haiku-5-5    unknown -> 512
//   claude-opus-4-7     unknown -> 2,048; claude-opus-4-8 unknown -> 1,024; Opus 5 / 5.5 and Fable / Mythos 5.x unknown -> 512
//   claude-sonnet-4-5   1,024 -> unknown (the page no longer lists it, it is retired on Anthropic's own platforms)
//   OpenAI              any gpt-* / o* model 1,024 -> only gpt-4.1, gpt-4.1-mini and GPT-5.6 and later; the page says earlier models
//                       "vary by model from 1,024 to 2,048", so a blanket 1,024 for every model name is not supported
//   Gemini              unchanged for 3.5 to 3.8 Flash and 3.1 Pro (4,096); 2.5 Flash / Pro 2,048 added; Flash-Lite stays unknown
import { capabilitiesFor } from "../capabilities.js";
import type { ModelTier } from "../providers.js";

export function cacheFloorTokens(providerId: string, model: string): number | null {
  return capabilitiesFor(providerId, model).minCacheablePrefixTokens;
}

export type { ModelTier };
