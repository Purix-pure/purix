# Decisions waiting for Mian

How this file works: a session researches a question, writes the options, the evidence, what each costs, what cannot be undone, and one recommendation. Nothing is applied until Mian answers. A "yes" or "no" per row is enough. Newest session first. Evidence for every row of session 2 is in `docs/MODEL_CANDIDATES-2026-12-09-ADDENDUM.md` section 11 (vendor pages read 2026-12-11; the fetch tool serves stored copies and the copy time is given there).

## Session 2 (2026-12-11): models and registry (PD-12, WP-1.1, WP-1.2)

### What is already in the tree (applied 2026-12-10, not waiting for anything)

OpenAI defaults `gpt-6-luna` / `gpt-6.2-sol`; their capability records; `max_completion_tokens` for `openai`, `xai`, `groq`, `moonshot`, `openrouter`; Gemini thinking tokens counted. The 2026-12-10 decisions file explains each. This session re-read the pages and found nothing that reverses them.

### Nothing here is one-way

Every change below is an edit to `providers.ts`, `capabilities.ts` or a doc, and is reversed by editing it back. None changes a public name, an exit code or a JSON field, so the PD-1 rule (additions only) is not touched. The only irreversible thing in this file is money spent in a live run, which the cap (PD-3) bounds.

### Summary

| # | Question | Recommendation | Urgency |
| --- | --- | --- | --- |
| Q1 | Anthropic defaults | **C**: keep both, add the 5.5 pair as measured candidates, decide in session 13 | none: no notice from Anthropic |
| Q2 | OpenAI defaults and reasoning effort | **A**: keep as applied; send no effort now; compare efforts in session 13 | none |
| Q3 | Gemini defaults | **A**: keep; add `gemini-3.8-flash` as a candidate | none |
| Q4 | Groq defaults (both ids past a 2026-08-16 shutdown date) | **B**: `openai/gpt-oss-20b` and `openai/gpt-oss-120b`, with the prices read | **high** |
| Q5 | DeepSeek ids and prices | **B**: current ids, peak prices, page's base URL | medium |
| Q6 | OpenRouter high default (a model Anthropic retired) | **B**: `anthropic/claude-sonnet-5.5` | medium |
| Q7 | Moonshot, xAI | **A**: change no ids; add a visible "ids not confirmed" note | low |
| Q8 | Comment-only and table-only edits (E3 rest, E6, E7, E9) | **yes** | none |

---

### Q1. Anthropic defaults (PD-12, provisional)

Today: low `claude-haiku-4-5-20251001`, high `claude-sonnet-5`. Both are Active. The lifecycle page gives `claude-haiku-4-5-20251001` a tentative retirement of "not sooner than October 15, 2026"; that date has passed, status is still Active and there is no deprecation notice. The page promises "at least 60 days' notice before retirement" for public models. `claude-sonnet-5`: not sooner than 2027-06-30.

| Option | What it means | Cost and risk | Reversible |
| --- | --- | --- | --- |
| A. Keep both | No change | No price or behaviour change. Haiku 4.5 may get a deprecation notice at any time; you would then have at least 60 days | yes |
| B. Move both to `claude-haiku-5-5` and `claude-sonnet-5-5` now | Haiku $1/$5 to $0.10/$0.50 (about 7.7 times cheaper on the same text, because the tokenizer counts about 30% more tokens). Sonnet price unchanged, cache reads halve ($0.20 to $0.10), retirement floor moves from 2027-06-30 to 2027-09-28 | Both 5.5 models run adaptive thinking **on by default** (Sonnet at effort `high`, Haiku at `medium`) and Purix sends no effort. Thinking counts against `max_tokens`, and Purix's first call sends 4,096. A long think ends the reply early; Purix retries once at 128,000. So every such call costs two requests and extra output tokens. Not measured. Capability records for both ids already exist, so no other edit is needed | yes |
| C. Keep A's defaults, add the 5.5 pair as candidates in the baseline run (sessions 9 and 13), switch only if they are not worse | The decision uses a measurement | Two more candidates in the live run, inside the cap. The price of waiting is nothing today | yes |

**Recommendation: C.** The one unknown that decides it is how often default thinking truncates or slows Purix's calls, and only a run answers that. Switch to B at once if Anthropic announces a Haiku 4.5 deprecation. If you prefer to move without measuring, B is safe to revert, but I would expect more retries at first.

### Q2. OpenAI defaults and reasoning effort (PD-12)

Applied: `gpt-6-luna` (low), `gpt-6.2-sol` (high). Facts re-read: Luna's default effort is `medium`; function calling on Chat Completions needs effort `none` (Purix sends no tools); Sol refuses effort `none`; OpenAI says to omit `temperature`/`top_p`/`logprobs` on Chat Completions with GPT-6.2 models (Purix sends none). So nothing Purix sends is refused. What changes is cost: reasoning runs at `medium` on every call and is billed as output; on the first call Purix sends no output limit, so the only bound is the spend ceiling.

| Option | Cost and risk | Reversible |
| --- | --- | --- |
| A. Keep as applied, send no effort | Reasoning cost unmeasured; fewer moving parts | yes |
| B. Also send `reasoning_effort: "low"` on every OpenAI call (`none` is not allowed for Sol) | Cheaper and faster, possibly less accurate; a new request field for all OpenAI users; not tested against the API | yes |

**Recommendation: A now, and test B in session 13** (the effort comparison is already its job). One real call per model in the live run settles the open facts in `SESSION-2026-12-10-DECISIONS.md` section 4.

### Q3. Gemini defaults

Today `gemini-3.5-flash-lite` / `gemini-3.6-flash`. Pages: `gemini-3.8-flash` (released 2026-09-02) has the same prices as 3.6 ($0.75 / $3.75 until 2026-12-31, then $1.50 / $7.50); 3.6 is "a previous-generation Flash model that remains available for production use"; no shutdown listed for either (deprecations copy is from 2026-11-02, so old). The registry already holds the January price, so the cap over-counts for 20 more days.

| Option | Risk |
| --- | --- |
| A. Keep, add `gemini-3.8-flash` as a candidate | None; the newer model is measured, not assumed |
| B. Move high to `gemini-3.8-flash` now | Same price, newer; unmeasured; it has no capability record (3.6 Flash and 3.5 Flash-Lite do), so every feature stays off for it until one is added |

**Recommendation: A.**

### Q4. Groq defaults: high urgency

Today `llama-3.1-8b-instant` / `llama-3.3-70b-versatile`. The deprecations page lists both as Deprecated with shutdown **08/16/26**, 117 days ago, naming `openai/gpt-oss-20b` and `openai/gpt-oss-120b` (or `qwen/qwen3.6-27b`). The models page, read the day before, still lists both as production with price "Contact sales". The two disagree, so **I could not establish whether a call fails today.** The models page gives prices for the replacements: `openai/gpt-oss-20b` $0.17 / $0.36, `openai/gpt-oss-120b` $0.33 / $0.71 per million tokens.

| Option | Cost and risk | Reversible |
| --- | --- | --- |
| A. Leave | A default Groq setup may fail with "model not found" | yes |
| B. Set low `openai/gpt-oss-20b`, high `openai/gpt-oss-120b`; prices as read; no capability records (every feature stays off); price entry carries the date and source | Both are reasoning models, and I did not establish how Groq reports reasoning tokens, so spend may be under-counted. Mitigation: one live call with usage logged before anyone relies on it | yes |
| C. Remove Groq from the registry | A breaking removal for anyone using it, against PD-1 | no (removal of a published name) |

**Recommendation: B.** It is what the vendor's own page names as the replacement, and A's failure mode is a dead default.

### Q5. DeepSeek ids and prices (E5)

Today `deepseek-chat` / `deepseek-reasoner` (the vendor scheduled their end for 2026-07-24; the current page does not mention them). Current ids: `deepseek-flash` and `deepseek-v4-pro`. Prices per million tokens, input miss / cache hit / output: Flash $0.30 / $0.006 / $1.20 peak and $0.15 / $0.003 / $0.60 off-peak; Pro $1.32 / $0.044 / $3.96 peak and $0.66 / $0.022 / $1.98 off-peak. Peak is 01:00 to 04:00 and 06:00 to 10:00 UTC on weekdays. Base URL on the page: `https://api.deepseek.com` (the registry has `/v1`).

**Recommendation B:** current ids; **peak** prices, not the off-peak ones the addendum proposed, because a spend cap should over-count rather than under-count, and `PriceTable` cannot hold two prices; base URL as the page gives it. Keep a note that peak prices apply. A (leave `unverified`) keeps a probably dead default. Reversible. Not tested: whether `/v1` is still accepted; whether the new ids work with the adapter's reply format.

### Q6. OpenRouter high default

Today `anthropic/claude-sonnet-4.5`. Anthropic retired its own `claude-sonnet-4-5-20250929` on 2026-11-30. OpenRouter's page for it still shows the model live through Amazon Bedrock only, at $3 / $15 (copy 2026-12-10), so it may work but is a hold-over. `anthropic/claude-sonnet-5.5` exists on OpenRouter at $2 / $10 through several hosts (page copy 2026-12-10 11:40 UTC). The low default `meta-llama/llama-3.1-8b-instruct` was not checked.

| Option | Risk |
| --- | --- |
| A. Leave | Depends on one remaining host |
| B. `anthropic/claude-sonnet-5.5` | Thinking on by default, as in Q1; OpenRouter says reasoning tokens are billed as output and count inside `max_tokens` on most providers |

**Recommendation: B for the high default; leave the low one and mark it unverified.**

### Q7. Moonshot and xAI

Moonshot: the registry ids are marked "Deprecated" with no sunset date; the docs moved to `platform.kimi.ai`; current ids `kimi-k3.1-pro` and `kimi-k3`; their prices were empty in the page copy; the base URL for them was not shown. xAI: the models page lists `grok-4.6` and `grok-4.5` ($2.00 / $6.00); the registry's `grok-code-fast-1` and `grok-4` are not on it, with no deprecation notice found. In both cases I cannot name a replacement default with a price, so I would be guessing.

**Recommendation A:** change no ids; keep the entries `unverified` and add a one-line note in the registry pointing at this file. When you have a key, `GET /v1/models` on each (the vendors expose it) settles it in one call, and the choice returns to you.

### Q8. Table and comment edits

- E3 rest: set `max_tokens` in `PROVIDER_OUTPUT_LIMIT_FIELD` for `deepseek`, `qwen`, `zhipu`, `mistral`, `together`, `fireworks`, `perplexity`, each with the SDK quote in addendum section 7 (the quote-only fields; `yi` stays `unknown`). The existing test then compares the table with the adapter, which already sends `max_tokens` for these.
- E6: replace the Gemini retirement comment with the Gemini-API-versus-Vertex note.
- E7: add the Anthropic price PDF as a source comment (it agrees with the docs page).
- E9: already done. `MODEL_CANDIDATES-2026-12-06.md` carries the pointer line at its top (checked 2026-12-11); no edit needed.
- Record this session's evidence dates in the price provenance (`asOf`) of every entry whose figures are changed.

**Recommendation: yes to all.** No behaviour changes except what the Q-rows above approve.

---

### If you say yes: what I will do, in this order

1. Make the edits you approve (Q4, Q5, Q6, Q8 as recommended; Q1 to Q3 and Q7 need only the doc note).
2. `pnpm run typecheck`, the llm test folder, `scripts/check-registry`, `pnpm run registry-check:test`, `claims`, `checks-page:check`; regenerate `docs/WHAT_PURIX_CHECKS.md` if a claim row changes; the coverage gate for `llm/`.
3. `docs/HANDOFF-<date>-S2-APPLY.md` with the full diff.

### Not verified

No call was made. Not established: whether Groq's two old ids still answer; what Anthropic's `usage.output_tokens` includes when the model thinks; whether `completion_tokens` includes reasoning on xAI, Groq, Moonshot and DeepSeek; whether DeepSeek accepts the `/v1` path now; Moonshot and OpenRouter-low model facts; Gemini lifecycle after 2026-11-02. Cost figures are arithmetic on the vendor page prices, not a measurement.
