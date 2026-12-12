# Telemetry names: call-log columns against the OpenTelemetry GenAI conventions (WP-5.4), read 2026-12-09

**Status: a mapping table for a decision. No code was changed and no exporter exists.** It answers one question: for each column of `llm_call_log`, is there an attribute name that the OpenTelemetry GenAI conventions list, or is there no standard name. A name appears below only if the convention text read lists it, and the line that lists it is quoted.

**This file replaces the earlier `docs/TELEMETRY_NAMES-2026-12-09.md` (the version in `purix-round3-session-D-telemetry-2026-12-09.zip`).** That version was written from a summarising tool and a pinned commit of 2026-10-23, and its section 5 listed the repository's current main branch as "not reached". It is reached now. Four of its rows were wrong or incomplete against the current text; section 4 says which.

## 1. Where the conventions live, and how stable they are

| Fact | Evidence |
| --- | --- |
| Location | The repository `https://github.com/open-telemetry/semantic-conventions-genai`, cloned in full (default branch). Commit read: `398396e1b3244aeb1792a29eb64fef25b5339acb`, committed 2026-12-08 05:58:04 +0000 ("Suppress native telemetry in ADK A2A reference (#801)"). The old pages on opentelemetry.io are redirect notices (earlier file, not re-fetched). |
| Read how | The text files themselves, line by line, from the clone. Not a summarising tool. Files: `docs/gen-ai/client-inference.md` (1,504 lines), `docs/gen-ai/gen-ai-spans.md`, `docs/gen-ai/anthropic.md`, `docs/gen-ai/openai.md`, `model/gen-ai/registry.yaml`, `model/manifest.yaml`, `CHANGELOG.md`. |
| Stability of the inference span | `client-inference.md`, span `gen_ai.client.inference`: "**Status:** ![Development]". `gen-ai-spans.md`: "**Status**: [Development][DocumentStatus]". |
| Stability of the whole repository | `model/manifest.yaml`: `stability: development`, `schema_url: https://opentelemetry.io/schemas/semconv-genai-dev/0.2.0-unreleased`. |
| Release state | `CHANGELOG.md`: "## v0.1.0 ... First standalone release of the GenAI semantic conventions." Unreleased changes exist above it. |
| Stable pieces | `error.type`, `server.address` and `server.port` carry the Stable badge on the span table. Every `gen_ai.*` attribute carries Development. |

Consequence: names can still change (the previous version of this file already used a name that has since been renamed, see 4). Re-read the repository before any exporter is written.

## 2. The call-log columns

From `packages/core/src/llm/call_log.ts` (the `CREATE TABLE` and the `ALTER TABLE` lines): `id, session_id, created_at, call_type, tier, provider, model, est_input_tokens, input_tokens, output_tokens, cached_input_tokens, retry, latency_ms, cost_usd, status, prompt_chars, verdict_operation`, then `change_id, prompt_version, stop_reason, verdict_confidence`. 21 columns. One row is written per provider call, "failed calls and retries included". Failed calls are written with `input_tokens` 0 and `output_tokens` 0.

## 3. Mapping

"Fit" says how well Purix's meaning matches the convention's. "Judgement" means a name exists but the meaning differs a little.

| Column | Attribute (or metric) the convention lists | Level | Quoted line from the convention | Fit and caveat |
| --- | --- | --- | --- | --- |
| `provider` | `gen_ai.provider.name` | Required | "If one of them applies, then the respective value MUST be used; otherwise, a custom value MAY be used." | **Values need a map.** Listed values include `anthropic`, `deepseek`, `groq`, `mistral`, `moonshot_ai`, `openai`, `perplexity`, `x_ai` and `gcp.gemini` ("Used when accessing the 'generativelanguage.googleapis.com' endpoint"). Purix `gemini` maps to `gcp.gemini`, `moonshot` to `moonshot_ai`, `xai` to `x_ai`. Purix ids with no listed value: `qwen`, `zhipu`, `yi`, `together`, `fireworks`, `openrouter`, and a custom endpoint. For those a custom value is allowed. |
| `model` | `gen_ai.request.model` | Conditionally Required, if available | "If the model is supplied by a vendor, then the value must be the exact name of the model requested." | Fits. `call_log` records `provider.modelFor(tier)`, the requested model, so this is the right name. `gen_ai.response.model` ("The model name returned in the response") has no column. |
| `input_tokens` | `gen_ai.usage.input_tokens` | Recommended | "This value SHOULD include cached tokens and input tokens of all modalities." | Fits for OpenAI-compatible providers and Gemini, where Purix's count already holds the cached part (see `costOfUsage`). **Does not fit for Anthropic.** `anthropic.md`: "Anthropic `input_tokens` excludes cached tokens. Compute: `gen_ai.usage.input_tokens = input_tokens + cache_read_input_tokens + cache_write_input_tokens`". Purix has no cache-write column, so for an Anthropic call that used caching the exported value cannot be computed. Today Purix sends no cache setting, so the missing part is zero. |
| `output_tokens` | `gen_ai.usage.output_tokens` | Recommended | "This value SHOULD include reasoning tokens and tokens of all modalities." | Fits where the provider reports reasoning inside its output count. **Does not fit for Gemini**: the adapter reads only `candidatesTokenCount` and Google's SDK types list thoughts separately (see `MODEL_CANDIDATES-2026-12-09-ADDENDUM.md` section 6). |
| `cached_input_tokens` | `gen_ai.usage.cache_read.input_tokens` | Recommended, when available and non-zero | "The value SHOULD be included in `gen_ai.usage.input_tokens`." | Fits. Purix fills it from OpenAI `prompt_tokens_details.cached_tokens`, Anthropic `cache_read_input_tokens` and Gemini `cachedContentTokenCount`. |
| (none) | `gen_ai.usage.cache_write.input_tokens` | Recommended, when available and non-zero | "The number of input tokens written to a provider-managed cache, as reported by the provider for this inference operation." | Purix has no column. OpenAI now bills cache writes and reports `cache_write_tokens` for GPT-5.6 and later (addendum 2.3). |
| `stop_reason` | `gen_ai.response.finish_reasons` | Recommended, string[] | "Values correspond to generations in the same order as the returned choices/candidates." Examples: `["stop"]`, `["stop", "length"]`. The registry text adds `interrupted` and `error`. | Judgement. Purix stores one normalised word (complete, truncated, refused, other), not the provider's own reason and not an array. `truncated` corresponds to the `length` example; the others have no listed equivalent. |
| `status` | `error.type` | Stable. Conditionally Required, if the operation ended in an error | "The `error.type` SHOULD match the error code returned by the Generative AI provider or the client library, the canonical name of exception that occurred, or another low-cardinality error identifier." Only well-known value: `_OTHER`. The span example list includes `timeout`. | Judgement. Only `provider_error` and `timeout` are errors in that sense. `format_error` and `truncated` describe a reply that arrived. |
| `prompt_version` | `gen_ai.prompt.version` | Conditionally Required, when `gen_ai.prompt.name` is set and a version is available | "The version string can follow any versioning scheme chosen by the application (e.g., SemVer, date-based, or platform-specific tags)." | Fits better than the earlier file said: a hash is "any versioning scheme". Caveat in `call_log.ts`: only the system text is hashed. |
| `call_type` | `gen_ai.prompt.name` | Conditionally Required, when a named prompt template is used | "The name of the prompt that uniquely identifies it." Example `analyze-code`. | Judgement. `call_log.ts` calls the call type "a one-to-one stand-in for the prompt builder". `gen_ai.operation.name` (Required) is a different thing, see 5. |
| `latency_ms` | metric `gen_ai.client.inference.duration` (histogram, unit `s`) | Recommended | "When this metric is reported alongside a `gen_ai.client.inference` span, the metric value SHOULD be the same as the span duration." | Corrected from the earlier file ("no standard name"): a metric name exists. It is not a span attribute; the span's own start and end carry it. Convert milliseconds to seconds. See the retry caveat in 6. |
| `created_at` | none (the span's start time) | | | No attribute. |
| `session_id` | none | | `gen_ai.conversation.id`: "When no identifier for the conversation is available, instrumentations SHOULD NOT populate conversation id. For example, a new UUID, a trace identifier, or a hash of request content SHOULD NOT be used as a fallback value." | **Must not** be mapped to `gen_ai.conversation.id`. Purix's `session_id` is one random UUID per process. No standard name. |
| `change_id`, `tier`, `retry`, `cost_usd`, `est_input_tokens`, `prompt_chars`, `verdict_operation`, `verdict_confidence`, `id` | none | | A search of `model/gen-ai/registry.yaml` for cost, retry and latency found no cost or retry attribute; the only hits were descriptions of `gen_ai.request.service_tier` and `gen_ai.response.time_to_first_chunk`. | No standard name. `retry` is covered in 6. |

**Totals (21 columns):** 6 have a listed name that fits (`provider` after a value map, `model`, `input_tokens` and `output_tokens` with the provider caveats shown, `cached_input_tokens`, `prompt_version`); 3 have a listed name with a judgement (`stop_reason`, `status`, `call_type`); 1 maps to a metric (`latency_ms`); 1 is the span start time (`created_at`); 10 have no standard name (`id`, `session_id`, `tier`, `retry`, `cost_usd`, `est_input_tokens`, `prompt_chars`, `verdict_operation`, `change_id`, `verdict_confidence`). Choosing a Purix-owned namespace for those 10 is not done here.

## 4. What changed from the earlier version of this file

| Earlier version | Current text |
| --- | --- |
| Listed `gen_ai.usage.cache_creation.input_tokens` as an attribute Purix has no column for | The name is `gen_ai.usage.cache_write.input_tokens`. A search of the model and registry text for `cache_creation` found nothing. |
| `latency_ms`: "No standard name" | `gen_ai.client.inference.duration` is a listed metric. |
| `model`: "not decided" between request and response model | Decided by the text: the "exact name of the model requested", which is what Purix stores. |
| `input_tokens`: "Whether it should include cached tokens was not read" | Read: it SHOULD include them; for Anthropic the text says to add the cache parts. |
| `provider`: "values not checked" | Checked, with the three mismatches above. |
| `session_id`: "No standard name" | Same, plus the explicit rule not to use a per-process UUID as a conversation id. |
| Source: a pinned commit of 2026-10-23 through a summarising tool | The current default branch, 2026-12-08, read directly. |

## 5. Attributes the convention lists that Purix has no column for

* `gen_ai.operation.name` is **Required** on the span and Purix stores nothing for it. It can be derived from the provider, not read from a column. Values the page lists: `chat` ("Chat completion operation such as OpenAI Chat API") and `generate_content` ("Multimodal content generation operation such as Gemini Generate Content"). Which one the convention expects for an Anthropic Messages call was not found on `anthropic.md` beyond the example list `chat`, `generate_content`, `realtime_inference`.
* `gen_ai.usage.cache_write.input_tokens` (see 3), `gen_ai.usage.reasoning.output_tokens`, `gen_ai.request.max_tokens`, `gen_ai.request.reasoning.level`, `gen_ai.request.temperature`, `gen_ai.response.id`, `gen_ai.response.model`, `gen_ai.request.service_tier`, `gen_ai.response.service_tier`, `server.address`, `server.port`.
* The Opt-In content attributes (`gen_ai.input.messages`, `gen_ai.output.messages`, `gen_ai.system_instructions`, `gen_ai.tool.definitions` and their `_ref` forms, `gen_ai.prompt.variables`). They carry prompt and reply text. `call_log.ts` states that no prompt text, reply text or file content is ever stored, so an exporter built on this log could not fill them. That matches the log's rule and is not a gap to close.

## 6. Two structural mismatches an exporter would have to decide

1. **One row per attempt, one span per logical call.** The span text: "The span SHOULD cover the logical operation as observed by the caller, including automatic retries, until the response is fully received or the operation fails or is cancelled." Purix writes a row for every attempt, with `retry` set on the later ones. An exporter has to either group the rows of one logical call into one span or emit one span per attempt, which departs from that SHOULD. Not decided here.
2. **Failed rows hold zeros.** A failed row has `input_tokens` 0 and `output_tokens` 0, but the usage attributes are "Recommended" and carry the provider's reported numbers. Sending 0 for a call that reported nothing would be a false figure; an exporter should omit the usage attributes for `provider_error` and `timeout` rows.

## 7. Not done, and for the owner

* Whether to export at all, and the namespace for the 10 columns with no standard name.
* `gen_ai.operation.name` values for Anthropic and for OpenAI-compatible providers other than OpenAI: the page's own provider pages were read only for the attribute tables.
* The repository is in `Development`; re-read it when an exporter is scheduled.
