# Handoff 2026-12-11, Session 2: models and registry before the OpenAI shutdown (PD-12, WP-1.1, WP-1.2)

## Status

**Research and recommendations done; nothing applied.** The session prompt says to apply edits only after your yes, so this session changed two documents and no source file. The OpenAI shutdown (2027-01-14) is already handled by the 2026-12-10 session's applied defaults; this session re-checked them and found no reason to reverse any.

## Changed

| File | Change |
| --- | --- |
| `docs/MODEL_CANDIDATES-2026-12-09-ADDENDUM.md` | A status note at the top and a new section 11 (re-read 2026-12-11): status of E1 to E9, four corrections to earlier sections, request parameters for the GPT-6 and Anthropic 5.5 models, thinking-token reporting per provider, and the registry defaults that look dead or moved |
| `docs/DECISIONS.md` | New. Eight decisions (Q1 to Q8), each with options, evidence, cost, reversibility and one recommendation, plus what I will do after a yes |
| `docs/internal/history/HANDOFF-2026-12-11-S2-MODELS.md` | This file |

No source, test, lockfile or generated file changed. No git history exists, so no `git show --stat` is claimed.

## What the research found

1. **Groq's two registry defaults passed a published shutdown date (2026-08-16).** The deprecations page names `openai/gpt-oss-20b` and `openai/gpt-oss-120b` as replacements; the models page still lists the old ids as production, so whether a call fails today is not established. Highest urgency (Q4).
2. **OpenRouter's high default** `anthropic/claude-sonnet-4.5` is a model Anthropic retired on 2026-11-30; OpenRouter still shows it live via one host. `anthropic/claude-sonnet-5.5` is listed at $2 / $10 (Q6).
3. **DeepSeek's two ids** are not on the current pricing page; current ids and prices are in Q5. I changed my own earlier proposal: use peak prices, because a cap should over-count.
4. **Moonshot and xAI** defaults are marked deprecated or are not on the current page; I could not name priced replacements, so the recommendation is a note, not an edit (Q7).
5. **Anthropic 5.5 models think by default** (effort `high` for Sonnet, `medium` for Haiku) and Purix sends no effort and a 4,096 first-call limit. This is why I recommend measuring before moving (Q1). Prices: Haiku 5.5 is about 7.7 times cheaper than Haiku 4.5 on the same text; Sonnet 5.5 costs the same as Sonnet 5.
6. **GPT-6 request parameters.** Nothing Purix sends is refused by Luna or Sol. Luna reasons at `medium` by default, Sol refuses effort `none`, function calling on Chat Completions needs `none` on Luna, and OpenAI says to omit sampling parameters. Reasoning cost is unmeasured (Q2).
7. **Corrections to the 2026-12-09 addendum:** the truncation retry is the model's table maximum (128,000 for these records), not 8,192; OpenRouter's own page does not mark `max_tokens` deprecated; E3 to E8 are mostly applied already.
8. **Gemini:** 3.8 Flash has the same price as 3.6 Flash; no shutdown is listed for the three registry-relevant models, but the deprecations copy I could read is from 2026-11-02. Thinking tokens are now supported by the page wording as well as the SDK types.

## Checks run (documents only)

`registry-check:test`, `checks-page:check`, `env-docs-check`, `version-check` all exit 0; `check-claims.mjs` reports ok. These confirm the document edits broke nothing; they do not test model behaviour.

## Not verified

No key, no call. Every vendor fact comes from a first-party page read through a tool that serves stored copies (copy times are in addendum section 11). Not established: whether Groq's old ids answer, what Anthropic's `usage.output_tokens` includes when thinking, reasoning-token reporting on xAI, Groq, Moonshot and DeepSeek, DeepSeek's `/v1` path, Moonshot prices, OpenRouter's low default, Gemini lifecycle after 2026-11-02. Cost comparisons are arithmetic on page prices.

## Decisions needed from you

Q1 to Q8 in `docs/DECISIONS.md`. A "yes" to the recommendations means: Q4 B, Q5 B, Q6 B, Q8 yes, Q1 C, Q2 A, Q3 A, Q7 A.

## Unblocks

On a yes, the apply step (registry and table edits, tests, regenerated checks) is small. Session 9 should include `claude-haiku-5-5`, `claude-sonnet-5-5` and `gemini-3.8-flash` as candidates if Q1 and Q3 are accepted. Sessions 3 and 4 do not depend on this one.
