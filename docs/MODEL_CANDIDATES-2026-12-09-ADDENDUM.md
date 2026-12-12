# Model candidates addendum (WP-1.2 finish, round 3 session D), read 2026-12-09

Base: `packages.zip` (it already holds the merged round 3 tree). This file adds to `docs/MODEL_CANDIDATES-2026-12-06.md` and replaces nothing in it. **No source file was changed and no default model id was changed (PD-12 is the owner's).** Every proposed registry or capability edit is in section 8, for the coordinator.

> **Status on 2026-12-11 (session 2).** Sections 2 to 8 were written on 2026-12-09. Since then the 2026-12-10 session applied E1 (OpenAI defaults), E2 (GPT-6 capability records), E3 and E4 for `moonshot`, `groq`, `openrouter` and E8 (Gemini thinking tokens); they are in the tree. Section 11 at the end of this file re-reads the vendor pages on 2026-12-11, corrects four points above, and lists what is still open. The recommendations and the exact edits that wait for a yes are in `docs/DECISIONS.md`.

## 0. Four findings that need the owner before anything else

| # | Finding | Why it matters | Section |
| --- | --- | --- | --- |
| 1 | OpenAI's own deprecation page lists `gpt-4.1` and `gpt-4.1-mini`, the two OpenAI defaults in `REGISTRY`, as **Deprecated with a shutdown date of Jan 14, 2027**, 36 days after this file's date. The page names `gpt-6-luna` as the replacement for both. | After that date a default OpenAI setup fails. The earlier files only saw a "Deprecated" label on a model page and could not say when. | 2 |
| 2 | The Anthropic price PDF dated 2026-10-22 does **not** list Sonnet 5 at $2.50 / $12.50. Its Sonnet 5 row for the Claude API, Standard, Global says $2.00 / $10.00. The $2.50 / $12.50 figures in that PDF belong to batch rows of other models. The earlier "disagreement" (docs 2.1) is closed. | The registry's $2 / $10 is right. | 4 |
| 3 | The Gemini adapter reads only `candidatesTokenCount` for output tokens. Google's SDK types say thinking tokens are counted separately (`thoughtsTokenCount`), and Google's pricing page says the output price includes thinking tokens. | Output cost and the spend ceiling are **under-counted** for Gemini whenever the model thinks, which is the unsafe direction. Outside session D's scope: reported, not changed. | 6 |
| 4 | Four registry providers send a deprecated output-limit field: `moonshot`, `groq`, `xai`, `openrouter`. | A deprecated field can stop being accepted without notice. | 7 |

## 1. How each source was read

| Label | Meaning |
| --- | --- |
| page text | Text returned by the fetch tool for the URL, a stored copy with the retrieval date the tool gave. |
| search excerpt | A passage returned by the search tool from a first-party URL. The rest of the page was not read. |
| SDK source | The vendor's own SDK package downloaded from the npm or PyPI registry and its type definitions read. Package name, version and publish date are given. Authorship was checked in the package metadata. |
| third party | Not a vendor page. Used only to point at something to check, never as a fact. |
| not reached | No page was read. Nothing is filled in from memory. |

Calls made for this file: 14 web searches and 4 page fetches, plus the OpenTelemetry repository cloned from GitHub and the vendor SDK packages downloaded from npm and PyPI (those are not web-tool calls).

## 2. OpenAI

### 2.1 What the pages say about `gpt-4.1` and `gpt-4.1-mini` (nothing changed, PD-12)

Source: `https://developers.openai.com/api/docs/deprecations` (page text, retrieved 2026-12-08). The page defines "Deprecated" as: "OpenAI has announced the model's retirement. You can still use it until its shutdown date."

| Shutdown date | Affected model | Status | Recommended replacement | Notice date |
| --- | --- | --- | --- | --- |
| Jan 14, 2027 | GPT-4.1 (`gpt-4.1-2025-04-14`) | Deprecated | `gpt-6-luna` | Oct 14, 2026 |
| Jan 14, 2027 | GPT-4.1 mini (`gpt-4.1-mini-2025-04-14`) | Deprecated | `gpt-6-luna` | Oct 14, 2026 |

What the page does not say: whether the short id `gpt-4.1` (the one in `REGISTRY`) is shut down on the same day. The rows name the dated snapshots only. Not established. `GET /v1/models` has an optional `shutdown_date` field per the same page; nobody called it (no key, no call made).

The pricing page (page text) also shows `gpt-4.1-2025-04-14` and `gpt-4.1-mini-2025-04-14` with the label "Deprecated" in its fine-tuning table. The two labels the earlier file saw ("Deprecated" in one copy, "Default" in another) are therefore explained by the deprecation page: Deprecated is the lifecycle state. "Default" was not found on any page read today.

### 2.2 Candidates

| Role | Model id | Price per 1M tokens (Standard, short context) | Page and how read |
| --- | --- | --- | --- |
| low | `gpt-6-luna` | input $0.10, cached input $0.01, cache write (30 min) $0.125, output $0.50 | `https://developers.openai.com/api/docs/models/gpt-6-luna.md`, search excerpt |
| high | `gpt-6.2-sol` | input $2.00, cached input $0.10, cache write (30 min) $2.50, output $10.00 | pricing page `https://developers.openai.com/api/docs/pricing` (page text, standard table row) and `.../models/gpt-6.2-sol.md` (search excerpt) |

Why these two. The low pick is not a judgement: the deprecation page names `gpt-6-luna` as the replacement for both `gpt-4.1` and `gpt-4.1-mini`. The high pick is a judgement: the Sol page calls it "Our go-to model for everyday work, from coding to powering agents at scale", and the deprecation page names it as the replacement for `gpt-5`, `o3`. `gpt-6.1-terra` sits between them; its Standard price was **not** read from a first-party page (the fetched pricing text showed only its batch row, $0.50 / $2.50), so it is not priced here.

Facts read for the capability records:

| Field | `gpt-6-luna` | `gpt-6.2-sol` |
| --- | --- | --- |
| Context window | 1,050,000 | 1,050,000 |
| Max output tokens | 128,000 | 128,000 |
| Chat Completions endpoint | Supported (`v1/chat/completions`) | Supported (`v1/chat/completions`) |
| Structured outputs | Supported | Supported (stated in a translated copy of the page, `zh-Hans`; the English excerpt did not show the line) |
| Reasoning | "`reasoning.effort` supports `none`, `low`, `medium` (default), `high`, `xhigh`, and `max`." | "The API rejects requests that set reasoning effort to `none`." The default effort for 6.2 Sol was not shown; the older `gpt-6-sol` page says `medium` (default). |
| Prompts over 272K input tokens | Priced at 2x input and cache rates and 1.5x output for the full request | Same rule, stated on the Sol page |
| Sampling parameters | not read | not read |

Two consequences for Purix, stated as facts and left to the owner:

1. **Reasoning is on by default.** Purix sends no effort setting (`openAiCompatibleAdapter` builds `{ model, messages, ...limitField }`). The Luna page says the default is `medium`, so a classification call would spend reasoning tokens. OpenAI's SDK types (openai 7.71.0, published 2026-12-05) say `max_completion_tokens` is "An upper bound for the number of tokens that can be generated for a completion, including visible output tokens and reasoning tokens". Reasoning therefore competes with the visible reply for the output limit Purix sets on its one truncation retry (8,192).
2. **Chat Completions function calling is limited** on Luna: "Chat Completions supports function calling only with reasoning_effort set to none" (search excerpt, Luna page). Purix's model calls send no tools, so this is a note, not a conflict today.

### 2.3 Cache writes are now billed (OpenAI, GPT-5.6 and later)

Source: `https://developers.openai.com/api/docs/guides/prompt-caching` (search excerpts). "For GPT-5.6 and later, cache writes cost 1.25× the standard, uncached input-token rate for the default 30-minute lifetime." The same page says "Prompt caching is enabled by default for supported OpenAI models", that implicit caching is available next to explicit breakpoints, that "When automatic caching is enabled, it may write an eligible prefix to cache", and that usage reports `cache_write_tokens` for GPT-5.6 and later. In the Responses API example, "When no explicit breakpoints are placed, the request does not use prompt caching or create cache writes."

Not established: whether a plain Chat Completions request without any caching option writes to the cache by default on `gpt-6-luna` or `gpt-6.2-sol`. If it does, `costOfUsage` charges those tokens at the plain input price while the vendor charges 1.25 times, and `cachedField` does not read `cache_write_tokens`. Purix's classify system prompt is about 1,417 tokens (Document 1), above the 1,024-token minimum the page gives for GPT-5.6 and later. This needs one real call with usage logged before any cost claim is made. No call was made here.

## 3. Gemini 3.6 Flash

| Question | What the pages say |
| --- | --- |
| Introductory price on Vertex | Google Cloud's Model Garden pricing page (search excerpt): "Gemini 3.8 Flash, Gemini 3.7 Flash, Gemini 3.6 Flash, and CodeMender using these models are offered with introductory pricing of $0.75 / $3.75 per 1M tokens input / output through December 31, 2026." A Vertex pricing page excerpt shows rows of $1.50 input and $7.50 output ("Text output (response and reasoning)") for global and $1.65 and $8.25 for non-global, but the model each row belongs to is not legible in the excerpt, so they are not attributed. |
| Introductory price on the Gemini API | `ai.google.dev` pricing excerpt: input "$0.75 through December 31, 2026. $1.50 starting January 1, 2027."; output (including thinking tokens) "$3.75 through December 31, 2026. $7.50 starting January 1, 2027." The registry's $1.50 / $7.50 is right from 2027-01-01 and over-counts until 2026-12-31. |
| Retirement date 2026-11-19 | Vertex model page `https://docs.cloud.google.com/vertex-ai/generative-ai/docs/models/gemini/3-6-flash` (search excerpt): "Release date: July 21, 2026", "Retirement date†: November 19, 2026". Its footnote: "† Listed retirement dates refer to retirement of support in Gemini Enterprise Agent Platform. Models may remain accessible through the Gemini API after these dates have passed. The Gemini API is not a Google Cloud offering and is subject to its own terms of service." |
| Gemini API status | `aistudio.google.com/docs/models/gemini-3.6-flash` (search excerpt): "Gemini 3.6 Flash (`gemini-3.6-flash`) is a previous-generation Flash model that remains available for production use. For our newest Flash model, see Gemini 3.8 Flash." |

**The two earlier "disagreeing" pages do not disagree.** The Vertex date is for Vertex (Google's cloud product). Purix calls `generativelanguage.googleapis.com` (the Gemini API), which the Vertex footnote says is a separate offering. For the Gemini API no retirement date was found: **not reached**, so "remains available" is the only statement and it carries no end date. A third-party package index (`pypi.org/project/model-pin-check`) lists a different date for this model (2027-01-28); it is a third party, unchecked, and not used.

## 4. Anthropic: the price PDF against the docs page

| Source | What it says for Sonnet 5, Claude API, Standard, Global |
| --- | --- |
| Price PDF `https://assets.claude.com/5633dc848caa431115468f31c7085d695bbfb9cc.pdf`, "Prices Effective: October 22, 2026 (2026-10-22)" (page text, extracted PDF text) | `$2.00 $10.00 $2.50 $4.00 $0.20` for input, output, 5-minute write, 1-hour write, cache hit |
| Docs page `https://platform.claude.com/docs/en/about-claude/pricing` (page text, retrieved today) | Claude Sonnet 5: $2 / MTok input, $10 / MTok output, $2.50 / MTok 5m writes, $4 / MTok 1h writes, $0.20 / MTok hits and refreshes |

The two agree. The $2.50 / $12.50 pair appears in the same PDF in the **batch** rows of Opus 5, Opus 4.8, 4.7, 4.6, 4.5 (Claude API: "Batch processing Global All $2.50 $12.50 $3.125 $5.00 $0.25") and in Bedrock batch rows. In the PDF's text those rows sit directly above the next model's heading, so a reader who takes the nearest rows above or below a "Claude Sonnet 5" heading can pick up a different model's batch row. That is a possible explanation of the earlier note, not an established cause; the earlier session's source text was not available here. Sonnet 5's own batch row is $1.00 / $5.00.

The docs page also says for Sonnet 5.5: $2 input, $10 output, 5m writes $2.50, 1h writes $4, cache hits $0.10.

### Cache-write prices, as facts only (docs page and PDF, Claude API, Standard, Global; per MTok)

| Model | Input | Output | 5m write | 1h write | Cache hit |
| --- | --- | --- | --- | --- | --- |
| `claude-haiku-4-5-20251001` | $1 | $5 | $1.25 | $2 | $0.10 |
| `claude-sonnet-5` | $2 | $10 | $2.50 | $4 | $0.20 |
| `claude-sonnet-5-5` | $2 | $10 | $2.50 | $4 | $0.10 |
| `claude-haiku-5-5`, prompt up to 100,000 tokens | $0.10 | $0.50 | $0.125 | $0.20 | $0.01 |
| `claude-haiku-5-5`, prompt over 100,000 tokens | $0.50 | $2.50 | $0.625 | $1 | $0.05 |
| `claude-opus-5-5` | $4 | $20 | $5 | $8 | $0.20 |

Purix prices no cache-write tokens and has no `cacheCreation` field. For Anthropic the adapter reads `usage.input_tokens` and `usage.cache_read_input_tokens` only. The docs page's own sample usage block has `cache_creation_input_tokens`, so the field exists in replies; Purix ignores it. Today Purix sends no `cache_control`, so no write is made (Phase 2 would change that).

Haiku 5.5 is priced by prompt length, and "A request's prompt length counts all of its input tokens, including cache reads and cache writes". `PriceTable` has no tier by length. Under 100,000 tokens, which every Purix call is, the figures above apply.

## 5. DeepSeek

Sources: `https://api-docs.deepseek.com/quick_start/pricing` (search excerpts of several copies of the same page), `https://api-docs.deepseek.com/updates.md` (change log), `https://api-docs.deepseek.com/api/create-chat-completion.md` (reference).

| Fact | Quoted line |
| --- | --- |
| The two registry ids were scheduled for removal | Change log: "The two legacy API model names, `deepseek-chat` and `deepseek-reasoner`, will be discontinued in three months (2026-07-24). During the current period, these two model names point to the non-thinking mode and thinking mode of `deepseek-v4-flash`, respectively." That date has passed. Nothing read says what a call to `deepseek-chat` does today. |
| The reference lists only two ids | Request schema model enum: `["deepseek-flash","deepseek-v4-pro"]`. |
| Current ids and versions | Pricing page: MODEL `deepseek-flash` (DeepSeek-V4.1-Flash-1017), `deepseek-v4-pro` (DeepSeek-V4-Pro-0813). Note (1): "The legacy names deepseek-v4-flash and deepseek-v4-flash-vision-exp are still accepted, but the corresponding models have been retired, their requests are served by the DeepSeek-V4.1-Flash-1017 model and billed at the Flash price." |
| Base URL | "BASE URL (OpenAI Format) https://api.deepseek.com". The registry has `https://api.deepseek.com/v1`. The page read does not mention `/v1`; whether it is accepted was not tested. |

Prices per 1M tokens, pricing page. "Off-peak rates are half of the peak rates. Peak hours are 01:00 - 04:00 and 06:00 - 10:00 UTC, Monday through Friday, excluding Chinese public holidays."

| | `deepseek-flash` off-peak | `deepseek-flash` peak | `deepseek-v4-pro` off-peak | `deepseek-v4-pro` peak |
| --- | --- | --- | --- | --- |
| Input, cache hit | $0.003 | $0.006 | $0.022 | $0.044 |
| Input, cache miss | $0.15 | $0.30 | $0.66 | $1.32 |
| Output | $0.60 | $1.20 | $1.98 | $3.96 |

Both models: context 1M, "MAXIMUM: 384K" output, "Supports both non-thinking and thinking (default) modes". The reference says the thinking effort default is `high` and `max_tokens` when unset defaults to 8K in non-thinking mode and 64K in thinking mode.

**Result for the registry entry.** The numbers in `REGISTRY` (0.07 / 0.28 and 0.14 / 0.55) match none of the current prices, and the ids are not the current ids. The entry should stay `unverified` until the owner decides whether DeepSeek stays as a registry provider and which of the two current ids is the low and the high default (section 8, E5). Peak and off-peak pricing means one fixed price per tier is always partly wrong for this provider; `PriceTable` cannot express it.

## 6. A finding outside this session's scope: Gemini output tokens

Reported, not changed (this session edits no source file).

* The adapter (`providers.ts`, in `geminiAdapter`) sets `outputTokens: tokenCount(meta.candidatesTokenCount)`.
* Google's SDK, `@google/genai` 3.8.0 (published 2026-12-08, from `github.com/googleapis/js-genai`), defines `GenerateContentResponseUsageMetadata` with `candidatesTokenCount` ("The total number of tokens in the generated candidates"), `thoughtsTokenCount` ("The number of tokens that were part of the model's generated 'thoughts' output, if applicable") and `totalTokenCount` ("the sum of `prompt_token_count`, `candidates_token_count`, `tool_use_prompt_token_count`, and `thoughts_token_count`").
* The Gemini API pricing page labels the output price "Output price (including thinking tokens)".
* `gemini-3.6-flash` and `gemini-3.5-flash-lite` have default thinking levels `medium` and `minimal` in the capability records (read 2026-12-06).

So `thoughtsTokenCount` is billed as output and the adapter does not count it. Not tested: whether `thoughtsTokenCount` is also included in `candidatesTokenCount` in real replies (the SDK type's own sum says it is not). One real call with the raw `usageMetadata` logged would settle it.

## 7. The output-limit field name, per registry provider

"Adapter sends" is from `providers.ts` (`limitField`: `max_completion_tokens` for `openai`, `max_tokens` for every other OpenAI-compatible entry; `generationConfig.maxOutputTokens` for Gemini; `max_tokens` for Anthropic).

| Provider | Vendor field | Adapter sends | Verdict | Evidence (quoted) and source |
| --- | --- | --- | --- | --- |
| anthropic | `max_tokens` | `max_tokens` | agrees | Recorded 2026-12-06 from the caching page; not re-read today. |
| openai | `max_completion_tokens` | `max_completion_tokens` | agrees | openai 7.71.0 SDK source: `max_tokens` is "@deprecated ... deprecated in favor of `max_completion_tokens`, and is not compatible with o-series models". |
| gemini | `generationConfig.maxOutputTokens` | the same | agrees | `@google/genai` 3.8.0, `GenerateContentConfig`: "Maximum number of tokens that can be generated in the response." REST reference page not re-read. Whether the limit includes thinking tokens: not established. |
| deepseek | `max_tokens` | `max_tokens` | agrees | Reference page: "The maximum number of tokens that can be generated in the chat completion." Range 1 to 384K (393216). |
| qwen | `max_tokens` (accepted), `max_completion_tokens` | `max_tokens` | agrees | Alibaba Cloud Model Studio notice of 2026-11-02: "starting with qwen4-max-preview, max_tokens for new Qwen models is equivalent to max_completion_tokens ... The behavior of existing models before qwen4-max-preview remains unchanged." Registry models are `qwen-turbo` and `qwen-max`. dashscope 2.1.5 (Alibaba Cloud) sends `max_tokens` on the compatible-mode protocol. |
| moonshot | `max_completion_tokens` | `max_tokens` | **looks wrong** | `platform.moonshot.cn/docs/api/chat`, row `max_tokens`: "已废弃,请参考 max_completion_tokens" (deprecated, see max_completion_tokens). |
| zhipu | `max_tokens` | `max_tokens` | agrees | `zai-sdk` 0.2.3 (author field "Z.ai") and `zhipuai` 2.1.5 (author "Zhipu AI"), chat completions `create`: parameter `max_tokens`; base URL `https://open.bigmodel.cn/api/paas/v4` is in `zhipuai/_client.py`. |
| yi | unknown | `max_tokens` | **not reached** | No first-party page. Third-party index pages name the base URL `https://api.lingyiwanwu.com/v1`, while the registry has `https://api.01.ai/v1`. Unchecked. |
| mistral | `max_tokens` | `max_tokens` | agrees | `@mistralai/mistralai` 4.1.0, chat request: "The maximum number of tokens to generate in the completion." wire name `max_tokens`. |
| groq | `max_completion_tokens` | `max_tokens` | **looks wrong** | `groq-sdk` 1.6.0 (published 2026-08-26): `max_tokens` is "@deprecated Deprecated in favor of `max_completion_tokens`." |
| together | `max_tokens` | `max_tokens` | agrees | `together-ai` 1.3.0: "The maximum number of tokens to generate." |
| fireworks | `max_tokens` (and an alias) | `max_tokens` | agrees | `fireworks-ai` 1.2.44 (author "Fireworks"): "max_completion_tokens: Alias for max_tokens. Cannot be specified together with max_tokens." |
| xai | `max_completion_tokens` | `max_tokens` | **looks wrong** | `docs.x.ai/developers/rest-api-reference/inference/chat-completions.md`: "`max_tokens` (integer \| null) [DEPRECATED] ... Deprecated in favor of `max_completion_tokens`." and `max_completion_tokens` "only applies to visible output tokens (i.e. does not apply to tokens used for reasoning or function calls)". The page also calls Chat Completions "the stateless, OpenAI-compatible predecessor of the Responses API". |
| openrouter | `max_completion_tokens` | `max_tokens` | **looks wrong** | `@openrouter/sdk` 1.5.199 (published 2026-12-08): "Maximum tokens (deprecated, use max_completion_tokens). Note: some providers enforce a minimum of 16." |
| perplexity | `max_tokens` | `max_tokens` | agrees | `@perplexity-ai/perplexity_ai` 0.46.0, chat completions request type: `max_tokens`. |

"Deprecated" is not "rejected". Nobody tested whether any of the four still accepts `max_tokens`; no call was made.

Adapter looks wrong for: **moonshot, groq, xai, openrouter**. Two extra notes from the same reading: the xAI limit does not cap reasoning tokens (so it cannot bound the whole reply), and Moonshot's and Qwen's keys are region-bound (a third-party page says Moonshot's global and China platforms issue region-locked keys; the registry points to `api.moonshot.cn`).

A third-party page (promptfoo) says the `moonshot-v1` family "sunset platform-wide on August 31, 2026". The Moonshot page above still lists `moonshot-v1-8k` and `moonshot-v1-128k`. The two disagree and neither settles it: **not established**. The registry defaults for `moonshot` are exactly those two ids.

## 8. For the coordinator: proposed edits (none applied)

Each is a proposal with its evidence above. None changes a default model id.

| # | File | Proposed change | Evidence |
| --- | --- | --- | --- |
| E1 | owner decision PD-12 | Replace `gpt-4.1-mini` and `gpt-4.1` with `gpt-6-luna` and `gpt-6.2-sol` (or another high id) before 2027-01-14. | 2.1, 2.2 |
| E2 | `packages/core/src/llm/capabilities.ts` | Add records for `gpt-6-luna` and `gpt-6.2-sol` **above** the existing `GPT-5.6 and later` record (its pattern `/^gpt-(5\.(?:[6-9]\|[1-9]\d)\|[6-9](?:\.\d+)?)(?:-\|$)/` already matches both ids, and `find` returns the first match). Fields: `maxOutputTokens: 128000`, `outputLimitField: "max_completion_tokens"`, `schemaOutput: "openai_json_schema"` (page: structured outputs supported; the request shape was not re-read), `sampling: "unknown"`, `minCacheablePrefixTokens: 1024`, `cachingMode: "unknown"` (paid writes and explicit breakpoints now exist, see 2.3), `defaultEffort: "medium"` for Luna and `null` for 6.2 Sol (default not shown), `asOf: "2026-12-09"`, `source` the model page. | 2.2, 2.3 |
| E3 | `capabilities.ts`, `PROVIDER_OUTPUT_LIMIT_FIELD` | Set `moonshot`, `groq`, `openrouter` to `max_completion_tokens` with the quotes in section 7. `xai` is already `max_completion_tokens`. Set `zhipu`, `mistral`, `together`, `fireworks`, `perplexity`, `qwen`, `deepseek` to `max_tokens` with their quotes. Leave `yi` `unknown`. | 7 |
| E4 | `providers.ts`, `openAiCompatibleAdapter` | The send side: `limitField` should use `max_completion_tokens` for `openai`, `xai`, `groq`, `moonshot`, `openrouter`, so the adapter agrees with the table. A test already compares the table with the adapter (`capabilities.test.ts`), so the table edit E3 will force this edit. Needs the owner because it changes what is sent to four vendors and no call can be made here. | 7 |
| E5 | `providers.ts`, `REGISTRY` deepseek | Keep `unverified`. If the owner keeps DeepSeek: ids `deepseek-flash` (low) and `deepseek-v4-pro` (high), prices off-peak 0.15 / 0.60 and 0.66 / 1.98 with cached 0.003 and 0.022, base URL without `/v1` unless tested. | 5 |
| E6 | `providers.ts`, `REGISTRY` gemini | Keep $1.50 / $7.50. Update the comment: the Vertex retirement date does not apply to the Gemini API. | 3 |
| E7 | `providers.ts`, `REGISTRY` anthropic | Keep $2 / $10 for Sonnet 5; the PDF does not contradict it. Add a comment pointing to the PDF. | 4 |
| E8 | `providers.ts`, `geminiAdapter` | Count `thoughtsTokenCount` in `outputTokens`, after one real call confirms the field is not already inside `candidatesTokenCount`. Without this, section 6 stays open. | 6 |
| E9 | `docs/MODEL_CANDIDATES-2026-12-06.md` | Its section 2.1 and its OpenAI row of section 4 are superseded by this file. Leave the file; add one line at its top pointing here. | 2, 4 |

## 9. Not done

* No real call. No key was used. Nothing about request acceptance (`max_tokens` on the four providers, the DeepSeek legacy ids, `gpt-4.1` after its date) was tested.
* OpenAI: the Standard-price rows of `gpt-6-luna` and `gpt-6.1-terra` were not in the fetched pricing text; Luna's price is from its model page. The GPT-6.2 Sol default effort was not shown.
* Gemini: no Gemini API retirement date was reached. Gemini 3.8 Flash was not read.
* Anthropic: the model overview pages for Haiku 5.5 and Sonnet 5.5 were not re-read; section 4 relies on the pricing page and the PDF.
* Yi, Moonshot model lifecycle, xAI model ids (`grok-code-fast-1`, `grok-4`), Together, Fireworks, Mistral, Groq, Perplexity, OpenRouter model lifecycles: no model page read. Output-limit fields for the last six come from vendor SDK source only.

## 10. Added at merge (from a second, shorter session D that was not used otherwise)

Read 2026-12-09 through a summarising tool. Nothing here contradicts the sections above.

- Anthropic status table (`platform.claude.com/docs/en/about-claude/model-deprecations`, whole page seen). `claude-haiku-4-5-20251001`: Active, not deprecated, tentative retirement "not sooner than October 15, 2026" (the date has passed and the page still says Active). `claude-sonnet-5`: Active, not sooner than 2027-06-30. `claude-sonnet-5-5`: Active, not sooner than 2027-09-28. `claude-opus-4-5-20251101`: deprecated 2026-11-23, retires 2027-01-22, replacement `claude-opus-5-5`.
- Gemini API pricing page: `gemini-3.8-flash` has the same introductory prices as `gemini-3.6-flash` (input 0.75 then 1.50, output 3.75 then 7.50, change on 2027-01-01). This closes the "Gemini 3.8 Flash was not read" item in section 9 for the Gemini API.
- A model-page pair disagrees by a factor of 2 on GPT-6 prices (model pages: luna 0.10 / 0.50, terra 1.00 / 5.00, sol 2.00 / 10.00; an "All models" table on the pricing page shows half of each). The luna page says Batch and Flex are 50% of Standard, so the halved table is probably that rate, but the pricing page does not label it. Use the model-page figures for a ceiling.
- The 12-09 OpenAI deprecations page also lists the `gpt-5`, `gpt-5-mini`, `gpt-5-nano` and `gpt-5-pro` shutdowns on 2026-12-11.

## 11. Re-read on 2026-12-11 (session 2): what changed, what is still open

How read: the fetch tool returns a stored copy of each page and reports when the copy was taken. The copy time is given with each source. A vendor can change a page afterwards. No key was used and no model was called.

### 11.1 Status of the proposed edits in section 8

| # | State on 2026-12-11 | Note |
| --- | --- | --- |
| E1 | applied 2026-12-10 | `gpt-6-luna`, `gpt-6.2-sol` |
| E2 | applied 2026-12-10 | records above the generic GPT-5.6 record |
| E3 | partly applied | `moonshot`, `groq`, `openrouter`, `xai`, `openai` are `max_completion_tokens` in the table. `deepseek`, `qwen`, `zhipu`, `mistral`, `together`, `fireworks`, `perplexity` are still `unknown` although section 7 holds vendor SDK evidence for `max_tokens` |
| E4 | applied 2026-12-10 | adapter set `MAX_COMPLETION_TOKENS_PROVIDERS` |
| E5 | open | DeepSeek, see 11.5 |
| E6, E7, E9 | open | comment-only edits |
| E8 | applied 2026-12-10 | Gemini counts `thoughtsTokenCount`. 11.4 adds a second source |

### 11.2 Corrections to sections above

1. **Section 2.2, point 1, said the retry limit is 8,192.** Not any more for models with a capability record: `truncationRetryCeiling` in `classify.ts` uses the record's `maxOutputTokens` (128,000 for both GPT-6 records and for the Anthropic 5.5 records), and 8,192 only for a model with no record. The first call to an OpenAI-compatible model sends no limit at all. The Anthropic adapter always sends one: `ANTHROPIC_DEFAULT_MAX_OUTPUT_TOKENS` = 4,096 (`providers.ts` line 120), and for Anthropic models that think, the thinking counts against it (section 11.3).
2. **Section 7, `openrouter`: "looks wrong" is weaker than written.** OpenRouter's own parameters page (stored copy 2026-12-11 read; page text) lists `max_tokens` and `max_completion_tokens` as optional integers with minimum 1, says `max_completion_tokens` "shares `max_tokens` semantics", and does **not** mark `max_tokens` deprecated. The deprecation wording is in the `@openrouter/sdk` 1.5.199 types only. Both fields are documented as accepted, so the 2026-12-10 change is harmless but was not required.
3. **Section 10, Groq and the 2026-08-16 date, is a finding, not a note.** See 11.5.
4. **Section 2.2 said Luna's default reasoning is a Purix consequence to settle.** Still true; 11.3 says what to do about it.

### 11.3 Request parameters: what `gpt-6-luna` and `gpt-6.2-sol` change, and the Anthropic 5.5 pair

Purix sends, per adapter (read in `providers.ts` today): OpenAI-compatible `{ model, messages, [limit field on a retry] }`; Anthropic `{ model, max_tokens, [system], messages }` with headers `x-api-key` and `anthropic-version: 2023-06-01`. No temperature, top_p, top_k, reasoning effort, thinking setting, tools or caching option is sent by any adapter.

| Model | What the vendor page says (source, copy time) | Effect on what Purix sends |
| --- | --- | --- |
| `gpt-6-luna` | "`reasoning.effort` supports `none`, `low`, `medium` (default), `high`, `xhigh`, and `max`." "Chat Completions supports function calling only with `reasoning_effort` set to `none`." Cache writes $0.125. Snapshots: only `gpt-6-luna` is listed. (`developers.openai.com/api/docs/models/gpt-6-luna.md`, copy 2026-12-11 02:55 UTC) | Nothing is rejected. Reasoning runs at the default `medium`, so reasoning tokens are billed as output (reasoning guide, copy 2026-12-10 23:06 UTC: "billed as output tokens") and are counted inside the usage number the adapter already reads. Purix sends no tools, so the function-calling limit does not apply. |
| `gpt-6.2-sol` | "The API rejects requests that set reasoning effort to `none`." Cache writes $2.50. (`.../models/gpt-6.2-sol.md`, copy 2026-12-10 12:17 UTC). The latest-model guide (copy 2026-12-10 17:45 UTC) says: "When migrating Chat Completions requests, omit `temperature`, `top_p`, `logprobs`, and `top_logprobs`" and "GPT-6.2 Astra and GPT-6.2 Sol support Chat Completions, but tool calling requires Responses." | Nothing is rejected: Purix sends none of those. If Purix ever sends an effort for these models, `none` is allowed on Luna and refused on Sol. |
| both | Sampling parameters and `max_completion_tokens` semantics are not on the two model pages | Reasoning tokens inside the limit is stated by OpenAI for the Responses API (`max_output_tokens` "including reasoning tokens"); for Chat Completions it rests on the SDK types (openai 7.71.0, section 2.2) |
| `claude-sonnet-5-5` | "Setting `temperature`, `top_p`, or `top_k` returns a 400 error." "Adaptive thinking is on by default." Default effort `high`. Minimum cacheable prompt 512 tokens. (`platform.claude.com/docs/en/models/sonnet-5-5/overview.md`, page text read live) | Nothing is rejected (none of those is sent). Thinking is on by default and Purix sends no effort, so every call runs adaptive thinking at `high`. Thinking counts against `max_tokens` (the capability table quotes this from the caching page, 2026-12-06). With the 4,096 default, a long think can end the reply with a stop reason of `max_tokens`, which `callJson` treats as truncation and retries once at 128,000. |
| `claude-haiku-5-5` | "Omit `temperature`, `top_p`, and `top_k`." Adaptive thinking on by default, default effort `medium`. 1M context, 128K output. Prompts over 100,000 tokens cost five times as much; new tokenizer: "the same text counts as approximately 30 percent more tokens than on Claude Haiku 4.5". | Same as above at `medium`. Under 100,000 tokens, which every Purix call is, the low prices apply. |

What these mean for cost, as arithmetic on page prices only (no call made): Haiku 4.5 to Haiku 5.5 is $1.00 / $5.00 to $0.10 / $0.50 per million tokens, a factor of 10 on price and about 1.3 on token count for the same text, so about 7.7 times cheaper on the same text before any thinking tokens. Sonnet 5 to Sonnet 5.5 is the same $2 / $10; cache reads are $0.10 against $0.20.

### 11.4 Thinking and reasoning tokens: what each vendor reports (and what Purix does)

| Provider | What the pages say | What the adapter reads | Verdict |
| --- | --- | --- | --- |
| Anthropic | Thinking counts against `max_tokens` (caching page quote, 2026-12-06). The pricing page read today does not mention thinking tokens. Not re-read today: whether `usage.output_tokens` includes them. | `usage.output_tokens` | **Not established.** Settle in the live run: compare `output_tokens` with the visible text length on a call that thinks. |
| OpenAI | Reasoning tokens are "billed as output tokens" and appear in `output_tokens_details.reasoning_tokens` (Responses API example: 1,024 reasoning of 1,186 output). OpenRouter's page says, for Chat Completions, to subtract `completion_tokens_details.reasoning_tokens` from `completion_tokens`, so they are inside `completion_tokens`. | `completion_tokens` | Agrees. Chat Completions wording on OpenAI's own page not found. |
| Gemini | Tokens page (copy 2026-11-02): "response pricing is the sum of output tokens and thinking tokens"; `thoughtsTokenCount` is separate from `candidates_token_count` ("output tokens"). Pricing page: "Output (including thinking tokens)". | `candidatesTokenCount` plus `thoughtsTokenCount` since 2026-12-10 | Agrees with two sources now (page and SDK types). The remaining doubt, that Google also folds thoughts into `candidatesTokenCount`, is contradicted by the page wording; one call would close it. |
| OpenRouter | "considered output tokens and charged accordingly"; limit "applies to reasoning and visible output combined" on most providers; reasoning can use the whole budget and return `finish_reason: "length"` with empty content (copy 2026-11-05) | `completion_tokens` | Agrees; a cut-off with empty content is already a truncation. |
| xAI | The addendum (2026-12-09) quotes that `max_completion_tokens` "does not apply to tokens used for reasoning". The usage field for reasoning was not read. | `completion_tokens` | **Not established** whether `completion_tokens` includes reasoning. |
| Groq, Moonshot, DeepSeek | Not read for this question. Groq's recommended replacements are reasoning models (`openai/gpt-oss-*`). | `completion_tokens` | Not established. |

### 11.5 Registry defaults that look dead or moved, read 2026-12-11

| Provider | Registry default | What a first-party page says | Not established |
| --- | --- | --- | --- |
| groq | `llama-3.1-8b-instant`, `llama-3.3-70b-versatile` | Deprecations page (copy time not shown): both "Deprecated", shutdown `08/16/26`, replacements `openai/gpt-oss-20b` and `openai/gpt-oss-120b or qwen/qwen3.6-27b`. The models page (copy 2026-12-10 14:26 UTC) still lists both as production models with price "Contact sales", and lists `openai/gpt-oss-20b` at $0.17 / $0.36 and `openai/gpt-oss-120b` at $0.33 / $0.71 per million tokens (131,072 context, 65,536 max completion). | Whether a call to either id fails today. The two pages disagree and the shutdown date is 117 days past. A third-party article says `llama-3.3-70b-versatile` was retired on 2026-08-16; not used as fact. |
| deepseek | `deepseek-chat`, `deepseek-reasoner` | Pricing page (copy 2026-12-10 23:00 UTC) lists only `deepseek-flash` (V4.1-Flash-1017) and `deepseek-v4-pro` (V4-Pro-0813); prices as in section 5; base URL `https://api.deepseek.com` (and `/anthropic`); "The legacy names deepseek-v4-flash and deepseek-v4-flash-vision-exp are still accepted". The 2026-07-24 discontinuation of the two registry ids (section 5) has passed and the page does not mention them. | What a call to the two registry ids does |
| moonshot | `moonshot-v1-8k`, `moonshot-v1-128k` | Docs moved to `platform.kimi.ai`. Models page: both "Deprecated", no sunset date. Current ids `kimi-k3.1-pro`, `kimi-k3` (1,048,576 context). K2 series "planned for retirement by end of December 2026". Prices: the page's tables were empty in the copy read. | Prices, the base URL for the new ids, whether `api.moonshot.cn` still serves them |
| xai | `grok-code-fast-1`, `grok-4` | Models page (redirects from `docs.x.ai` to `docs.grok.com`, copy 2026-12-10 18:59 UTC) lists `grok-4.6` ($2.00 / $6.00, cached $0.50) and `grok-4.5` ($2.00 / $6.00, cached $0.30), 500k context, higher price at 200k+ prompt tokens. The registry ids are not on that page. No deprecation notice for them was found. | Whether the registry ids still work; the price of a cheap tier |
| openrouter | `meta-llama/llama-3.1-8b-instruct`, `anthropic/claude-sonnet-4.5` | Anthropic's page: `claude-sonnet-4-5-20250929` retired 2026-11-30 on Anthropic-operated platforms; replacement `claude-sonnet-5-5`. OpenRouter routes to several hosts; its model list was not read. | Whether OpenRouter still serves the high id, and the slug of the replacement |
| gemini | `gemini-3.5-flash-lite`, `gemini-3.6-flash` | Pricing page (Gemini API): `gemini-3.6-flash` and `gemini-3.8-flash` both $0.75 / $3.75 until 2026-12-31 then $1.50 / $7.50 (cached $0.075, then $0.15); `gemini-3.5-flash-lite` $0.30 / $2.50, cached $0.03. Deprecations page (copy 2026-11-02, so old): no shutdown for these three; `gemini-3.8-flash` released 2026-09-02. 3.6 Flash is described elsewhere as "a previous-generation Flash model that remains available for production use" (section 3). | Anything announced after 2026-11-02 |
| anthropic | `claude-haiku-4-5-20251001`, `claude-sonnet-5` | Lifecycle table (page text, live): `claude-haiku-4-5-20251001` Active, tentative retirement "Not sooner than October 15, 2026" (date past, status still Active, no deprecation notice); `claude-sonnet-5` Active, not sooner than 2027-06-30; `claude-haiku-5-5` Active, not sooner than 2027-10-07; `claude-sonnet-5-5` Active, not sooner than 2027-09-28. "For publicly released models, Anthropic gives at least 60 days' notice before retirement." | Whether a retirement notice for Haiku 4.5 comes |
| openai | `gpt-6-luna`, `gpt-6.2-sol` | Active. Deprecations page (copy 2026-12-10 04:46 UTC): `gpt-5`, `gpt-5-mini`, `gpt-5-nano`, `gpt-5-pro`, `o3`, `o3-pro` shut down **today**, 2026-12-11; `gpt-4.1` and `gpt-4.1-mini` (dated snapshots) 2027-01-14. Purix uses none of the first group. | Whether short id `gpt-4.1` follows the dated one (no longer matters: it is not a default) |

### 11.6 Not done in this session

No key, no call. Not read: OpenRouter's model list, Moonshot prices, xAI usage fields and cheap tier, Groq's deprecations copy time, the Gemini deprecations page after 2026-11-02, Qwen, Zhipu, Yi, Mistral, Together, Fireworks and Perplexity model lifecycles (only their output-limit field names, from SDKs, section 7).

