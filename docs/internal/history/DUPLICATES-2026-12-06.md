# Duplicates found while merging the sessions' work (2026-12-06)

Scope: the merged tree (the original `packages.zip`, the delta, WP-1.3, WP-4.0, the Phase 4 delta, and the Phase 0 / WP-2.8 / WP-3.1 zip). Nothing was deleted from the original code base. Where a duplicate was resolved, it was a file or change set from a session, and the table says which side was kept and why.

## 1. The same package built twice by different sessions

| What | Where it showed up | Decision | Why |
| --- | --- | --- | --- |
| **WP-0.1, WP-0.2 and WP-0.3 were each implemented twice**, on different bases | `purix-phase0-changes.zip` (built on the original only) and `purix-phase0-2.8-3.1-changed-files.zip` (built on the original plus the WP-1.3 overlay) | **Kept the second.** The first is not applied. | The second contains every line the WP-1.3 overlay added to `providers.ts` and `providers_adapters.test.ts`, and all but two rewritten lines in `call_log.ts` and `classify.ts` (checked line by line). It has more tests in every test file the two share (for example `l2.test.ts` 29 against 24, `classify_truncation.test.ts` 10 against 8, `call_log_wp03.test.ts` 12 against 8), a paired McNemar comparison in the L2 report, and a test that the live path leaves the real budget ledger untouched. The first was built without WP-1.3, so applying it over the overlay would overwrite `providers.ts`, `classify.ts` and `call_log.ts` and drop the cost fixes in them. |
| Files only the first one has, **not applied** | `eval/l2/cases.ts`, `eval/l2/l2_live.test.ts`, `llm/providers_stop_reason.test.ts`, the `OUTPUT_RETRY_LIMIT` and `OutputTruncatedError` additions in `llm/call_failure.ts`, `APPLY.md` | Left out | The second session replaced each with its own: `cases/seed.json` and `reference.json`, `live.test.ts`, `stop_reason.test.ts`, and `OutputTruncatedError` in `llm/stop_reason.ts`. Applying both would have left two `OutputTruncatedError` classes and two case sources in the tree. |
| What the first had that the second does not | The retry for a cut-off reply is made only where Purix set the limit and the provider takes one (Anthropic). Per its handoff, the second also sends a limit to the 11 other OpenAI-compatible providers as `max_tokens`, which its own report says is unverified. The retry ceiling is 16,384 in the first and 8,192 in the second; both are called provisional (WP-1.1 replaces them). | Kept the second, **and this is a difference to review** | The plan says to retry once with a larger limit and does not say which providers. A provider that rejects `max_tokens` would answer the retry with an error, not a second truncation. |
| WP-1.3 (cost) and Phase 0 both changed `call_log.ts`, `classify.ts`, `providers.ts`, `providers_adapters.test.ts` | Four overlapping files | Three-way merged: no conflict in `providers.ts` or its test; two conflicting hunks in `classify.ts` and four in `call_log.ts`, in every case the second session's side already contained the overlay's lines | Checked by listing every line the overlay added and looking for it in the Phase 0 versions: 70 of 72 present, the other two rewritten to carry extra fields. |

## 2. The same fact defined in more than one place (in the merged tree)

| Item | Places | Why it matters |
| --- | --- | --- |
| **3.5 characters per token** | `llm/context/tokens.ts:12` (exported `CHARS_PER_TOKEN`); `eval/runner.ts:62` (a private copy); `eval/dry.ts:21` (literal); `eval/l2/dry.ts:38` (literal, new in Phase 0) | WP-1.4 plans to calibrate this number per model in one place. Three of the four copies would not follow it. All four hold the same value today, so nothing is wrong yet. |
| **How long an intent may be** | `manifest/mentions.ts:19` `MAX_INTENT_LENGTH = 2000`; the MCP `intent` limit 4000 (`input_limits.ts`, and `change_set_steps.ts:38` for a step instruction) | **A behaviour gap, not only a number.** Mention extraction does `intent.slice(0, MAX_INTENT_LENGTH)` (`mentions.ts:59, 107, 145`), so characters 2,001 to 4,000 of an accepted intent are never searched for component names. This predates the merge. |
| **How long a component name or id may be** | `change_set_steps.ts:42` `MAX_COMPONENT_NAME_CHARS = 120` (a new component name in a change set); MCP `componentId` 200 (`input_limits.ts`, which also covers `purix_create`'s `name`); `change_set_steps.ts:41` `MAX_STEP_ID_CHARS = 64` | An MCP `purix_create` name of 150 characters is accepted by the tool and would be refused in a change set. The Phase 4 session records its limits as decisions, not as measurements. |
| **How long a path may be** | `gates/path_match.ts:28` `MAX_PATH_LENGTH = 8192`; MCP path inputs 1024 | A path between 1,025 and 8,192 characters is matched by the gate but refused by the tool. |
| **How long an approval id is** | `approvals/pending.ts:36` `^apr-[0-9a-f]{12}$` (16 characters); MCP `approvalId` limit 64 | Looser than the format, harmless; a pattern would say it exactly. |

## 3. Same exported name, different meaning (new through the merge)

The original has 23 exported names defined in more than one source file. The merge adds three, each a different thing with the same name, none a copy:

| Name | First definition | Second definition |
| --- | --- | --- |
| `ChangeOutcome` | `core/src/llm/call_log.ts:225`, a union: how a change ended in the event log (`landed`, `rolled_back`, `blocked`, `not_landed`, `unknown`) | `mcp-server/src/outcome.ts:16`, an interface: what one tool call did (`status`, `approvalId`, `notTested`, `notChecked`). The two vocabularies overlap (`landed` / `applied`, `blocked` / `refused`). |
| `CheckResult` | `core/src/eval/l2/graders.ts:32`, one grader's pass or fail | `core/src/verify/outcome.ts:44`, a verification check's result |
| `GenerateOptions` | `core/src/llm/providers.ts:111`, per-call request settings (the output limit) | `core/src/eval/mutations.ts:36`, settings for the L1 mutation generator |

A rename would be a separate change. No package imports both of a pair, so nothing is ambiguous today (typecheck passes in all three packages).

## 4. Byte-identical files (all in the original)

- Five compliance documents exist twice: `docs/compliance/<name>.md` and a copy under `docs/compliance/iso-42001/` or `docs/compliance/eu-ai-act/` (`ai-management-system-scope`, `ai-system-lifecycle-controls`, `data-and-dependency-governance`, `post-market-monitoring`, `technical-documentation`). Both copies are referenced (`check-claims.mjs` reads the root ones; `docs/WHAT_PURIX_CHECKS.md` cites the `eu-ai-act/` ones), so I did not remove either. Which is the source of truth is a decision for Mian.
- `LICENSE` and `NOTICE` appear four times (root and three packages). That is what npm packaging needs; not a defect.

## 5. Token-level clones

Scanned with `jscpd` 4 (non-test TypeScript and `.mjs` in `packages/*/src` and `scripts`; minimum 60 tokens and 6 lines). The original has 38 clones covering 0.56% of lines; the merged tree has 37 covering 0.53%, across 20 more source files. One clone pair is new: `eval/report.ts:12` and `eval/l2/report.ts:15`, 11 lines, a table helper copied from the L1 report, which the plan's "copy the L1 pattern" asks for. The largest clones are old and all in core: `commit_change_set.ts` against `commit_change_set_items.ts` (19 and 17 lines), `api_surface.ts` against `breaking_change.ts` (16), and `breaking_change.ts` against `guard_removal.ts` (15). None was touched.

## 6. A dangling reference, fixed

A comment in `mcp-server/src/input_limits.ts` pointed to `docs/HANDOFF-2026-12-05-WP-4.2.md`, which does not exist. It now points to `docs/MCP_SURFACE.md`, section 2, where the limits are recorded.

## What this scan did not cover

Comparison was by exported name and by token sequence. Two functions that do the same thing in different words, or the same rule written in prose in two documents, would not show up here. The test files were excluded from the clone scan.
