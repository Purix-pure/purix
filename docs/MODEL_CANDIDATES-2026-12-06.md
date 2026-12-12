# Model candidates and price facts (WP-1.1, WP-1.2), read 2026-12-06

**Its section 2.1 and its OpenAI row of section 4 are superseded by `docs/MODEL_CANDIDATES-2026-12-09-ADDENDUM.md`.**

Base: `packages.zip` (already contains the merged Phases 0 to 4 tree). Every figure below was read from the page in its row on 2026-12-06. A figure marked "not read" was not. Nothing here changes a default model id (PD-12 is Mian's).

## 1. What the registry names today, against the pages

| Registry entry | Registry price (in / out per MTok) | Page says | Page |
| --- | --- | --- | --- |
| anthropic low `claude-haiku-4-5-20251001` | 1.00 / 5.00, cached 0.10 | $1 / $5; 5m cache write $1.25; 1h write $2; cache read $0.10. Max output 64K, context 200K | `platform.claude.com/docs/en/build-with-claude/prompt-caching` (price table), `.../models/haiku-4-5/overview` |
| anthropic high `claude-sonnet-5` | 2.00 / 10.00, cached 0.20 | $2 / $10; 5m write $2.50; 1h write $4; cache read $0.20. Max output 128K. Status "Active (legacy)", Sonnet 5.5 is "the current Sonnet" | caching page, `.../models/sonnet-5/overview` |
| openai low `gpt-4.1-mini` | 0.40 / 1.60, cached 0.10 | Input $0.4, cached $0.1, output $1.6; 32,768 max output | `developers.openai.com/api/docs/models/gpt-4.1-mini` |
| openai high `gpt-4.1` | 2.00 / 8.00, cached 0.50 | Input $2, cached $0.5, output $8; 32,768 max output | `developers.openai.com/api/docs/models/gpt-4.1` |
| gemini low `gemini-3.5-flash-lite` | 0.30 / 2.50 | Input $0.30 (DeepMind Flash-Lite page); output price not re-read. 65,536 max output | `deepmind.google/models/gemini/flash-lite/`, `ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite` |
| gemini high `gemini-3.6-flash` | 1.50 / 7.50 | **See 2.2.** 65,536 max output | `aistudio.google.com/docs/models/gemini-3.6-flash` |
| deepseek low/high `deepseek-chat` / `deepseek-reasoner` | 0.07 / 0.28 and 0.14 / 0.55 | **Not confirmed. See 2.3.** | `api-docs.deepseek.com/quick_start/pricing` |

The other ten providers have no price (WP-1.3 labels them "estimate").

## 2. Disagreements, and how they were settled

**2.1 Anthropic Sonnet 5 price.** The earlier session found a price PDF dated 2026-10-22 listing $2.50 / $12.50. That PDF was not re-read today. Three pages read today say $2 / $10: the caching page's price table ("Claude Sonnet 5 | $2 / MTok | $2.50 / MTok | $4 / MTok | $0.20 / MTok | $10 / MTok"), the Sonnet 5 overview, and the Sonnet 5.5 overview's comparison table. The registry keeps $2 / $10. The PDF claim stays unverified.

**2.2 Gemini 3.6 Flash.** The Gemini API's own page lists, for input, "$0.75 through December 31, 2026. $1.50 starting January 1, 2027", for output "$3.75 through December 31, 2026. $7.50 starting January 1, 2027", and for context caching "$0.075 through December 31, 2026. $0.15 starting January 1, 2027". Google Cloud's page (the one the earlier session saw) shows the same introductory figures. The registry keeps $1.50 / $7.50: it over-counts by half until 2026-12-31 and is right from 2027-01-01. It is the safe side for a spend ceiling. The Vertex page also shows "Retirement date: November 19, 2026" for `gemini-3.6-flash`, a date that has passed; the Gemini API page says the model "remains available for production use" and names Gemini 3.8 Flash as the newest. These two pages disagree and nothing here settles it. It is an input to PD-12.

**2.3 DeepSeek.** The official pricing page read today lists `deepseek-flash` (DeepSeek-V4.1-Flash-1017) at $0.15 / $0.60 off-peak and `deepseek-v4-pro` at $0.66 / $1.98 off-peak (peak is double), and does not name `deepseek-chat` or `deepseek-reasoner`. An older page (`.../pricing-details-usd`) that does name them lists chat at $0.07 cache hit / $0.27 cache miss / $1.10 output and reasoner at $0.14 / $0.55 / $2.19. So the registry's 0.07 and 0.14 "input" figures are the old cache-HIT prices, and the output figures (0.28, 0.55) match neither page. A third-party release note says the two names are retired on 2026-07-24; the official page does not say it. Result: the registry entry now carries `unverified` instead of `asOf` and `source`, and its numbers are unchanged. Someone must decide which page is current for these ids.

**2.4 Sonnet 5.5 cache read.** A search snippet showed $0.20 for Sonnet 5.5; the page fetched directly says $0.10, and the caching page's footnote says "Cache hits and refreshes on Claude Opus 5.5 and Claude Sonnet 5.5 are priced at 0.05x the base input price". $0.10 is used. (Document 1 says the same.)

## 3. Deprecation and retirement notes (inputs to PD-12; nothing changed)

- OpenAI: the `gpt-4.1` and `gpt-4.1-mini` model pages carry a "Deprecated" label in one copy (`?site_locale=en`) and `gpt-4.1` shows "Default" in another. Both say "we recommend starting with GPT-5" (mini: "GPT-5 Mini"). The `gpt-4.1-nano` snapshot is listed "Deprecated". Not settled.
- Anthropic: Haiku 4.5 is listed "Retirement: Not sooner than October 15, 2026" in one language copy of its page. That date has passed. The English page copy read today did not show the line, so this is unconfirmed. Sonnet 5 is "Active (legacy)".
- Google: see 2.2.

## 4. Candidates

| Provider | Role | Model id | Price in / out per MTok | Capability record it would get | Page (read) |
| --- | --- | --- | --- | --- | --- |
| Anthropic | low | `claude-haiku-5-5` | 0.10 / 0.50 up to 100K-token prompts; 0.50 / 2.50 above. Cache read 0.01 (0.05 above); 5m write 0.125 (0.625); 1h write 0.20 (1.00) | in the table: floor 512, max output 128000, effort `medium`, sampling `omit`, schema `anthropic_output_config` | `.../models/haiku-5-5/overview`, caching page |
| Anthropic | high | `claude-sonnet-5-5` | 2.00 / 10.00. Cache read 0.10; 5m write 2.50; 1h write 4.00 | in the table: floor 512, max output 128000, effort `high`, sampling `rejected` | `.../models/sonnet-5-5/overview`, caching page |
| Anthropic | above high | `claude-opus-5-5` | 4 / 20. Cache read 0.20; 5m write 5; 1h write 8 | in the table: floor 512, 128000, effort `medium` | caching page |
| OpenAI | low / high | not read | not read | none yet | The OpenAI models page was not read today. Document 1 names GPT-6 variants. A CLI reference example shows `gpt-6.2-astra`, and the gpt-4.1 pages recommend GPT-5 and GPT-5 Mini ("GPT-5 Mini | $0.25 | $0.025 | $2"). None of this is a candidate until its model page is read. |
| Gemini | newest Flash | `gemini-3.8-flash` | not read | floor 4,096 (caching page table) | `ai.google.dev/gemini-api/docs/caching`; the 3.6 page names it as the newest Flash |

Anthropic cache-WRITE prices are a fact here and are not used by any cost code (WP-1.3, "not settled"): the cost code charges cache-write tokens nothing because the adapter does not report them.

## 5. Output-limit field names (what the vendor's page says, what the adapter sends)

The adapter sends `max_completion_tokens` to `openai` and `max_tokens` to every other OpenAI-compatible entry (`providers.ts`, near line 410). There are twelve such entries (deepseek, qwen, moonshot, zhipu, yi, mistral, groq, together, fireworks, xai, openrouter, perplexity), not eleven.

| Provider | Vendor field | Adapter sends | Verdict | Quote |
| --- | --- | --- | --- | --- |
| anthropic | `max_tokens` | `max_tokens` | agrees | caching page request examples, "max_tokens" |
| openai | `max_completion_tokens` | `max_completion_tokens` | agrees | "max_tokens ... Deprecated ... in favor of max_completion_tokens" |
| gemini | `generationConfig.maxOutputTokens` | the same | not re-read today (adapter comment quotes the page) | |
| xai | `max_completion_tokens` | `max_tokens` | **looks wrong**: the page marks `max_tokens` "[DEPRECATED]" | docs.x.ai chat-completions reference |
| groq | `max_completion_tokens` | `max_tokens` | **looks wrong**: the API reference marks `max_tokens` "Deprecated" | console.groq.com/docs/api-reference |
| deepseek, qwen, moonshot, zhipu, yi, mistral, together, fireworks, openrouter, perplexity | unknown | `max_tokens` | no vendor page reached | |

"Deprecated" is not "rejected": whether xAI and Groq still accept `max_tokens` was not tested and no call was made.
