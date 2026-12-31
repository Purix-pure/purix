# Handoff, 2026-12-09: round 3 merge 2 (sessions A, B, C, D, E and F on packages.zip)

Base: `packages.zip` as uploaded (it already holds the round 3 merge of 2026-12-08, `docs/internal/history/HANDOFF-2026-12-08-ROUND3-MERGE.md`). Delivered as an overlay of changed and new files only. No git history, so no commit is claimed.

## What went in

| Session | Package | What it brought | Overlap with the others |
| --- | --- | --- | --- |
| A | WP-3.4 finish (error text) | `scripts/collect-errors.mjs`, `docs/internal/history/ERROR_REVIEW-2026-12-09.md` (597 rows decided), `docs/error-review-decisions.json`, about 36 message fixes in 20 source files, a bug fix (a licensing message named `purix tier`; the command is `purix tier-status`), help golden file from 47 to 99 pages | none |
| B | WP-5.2 preparation (real-client scripts) | new files only: `docs/real-client-runs/` (a README and one script each for Claude Code, Claude Desktop, Cursor, VS Code, Codex), a proposal `HARNESS_CHANGES_PROPOSED.md` with a tested patch (not applied), its handoff | none (its `APPLY-R3-B.md` not needed) |
| C | WP-5.6, WP-5.5, WP-1.4 script, WP-0.4 run sheet | new files only: the 29-case corpus `benchmark/corpus/` and its runner, the live L2 workflow and compare scripts, `scripts/calibrate-tokens.ts`, the run sheet, 95 tests | none (only its `APPLY.md`, replaced here) |
| D | WP-1.2 finish, WP-5.4 | `docs/MODEL_CANDIDATES-2026-12-09-ADDENDUM.md`, `docs/TELEMETRY_NAMES-2026-12-09.md`, its handoff | see below |
| E | WP-3.5 (hook pages re-read whole) | `docs/HOOKS_FORMAT_CHECK-2026-12-09-REREAD.md`, `docs/HOOKS.md` and `docs/HOOK_REAL_RUN.md` edits, fuller Cursor and Antigravity payloads in `scripts/ci-hook-flow.mjs`, one test in `agents.test.ts` | none |
| F | gaps left by the merged sessions | 3 test files new, 2 edited, `docs/MCP_RESULT_EXPOSURE.md` quotes refreshed (87 checked, 0 mismatched) | none |

The code overlays touch none of the same source files. Only `APPLY.md` appeared in more than one zip; this merge writes a new one. A's and E's patches apply cleanly to the base (`patch -p1`), and their overlays hold exactly the files the patches produce.

## Session D: two versions arrived, one was used

Two Session D runs were uploaded. One (the first upload) held only a telemetry document built from a pinned commit; I finished D from it with a summarising fetch tool. The second (`purix-round3-session-D-2026-12-09`) read the OpenTelemetry repository directly (commit `398396e`, 2026-12-08), read vendor SDK sources from npm and PyPI, and covers more. **The second one is used as is.** My own two documents were dropped, because on two points the second has better evidence: for Alibaba Qwen it quotes the vendor notice that `max_tokens` is equivalent to `max_completion_tokens` for new models (my copy called `max_tokens` deprecated there), and for Perplexity it reads the SDK type (my copy read a Gateway page). Four things only my run had were added as section 10 of the addendum: the Anthropic status table (Haiku 4.5 Active; Opus 4.5 retires 2027-01-22), Gemini 3.8 Flash on the Gemini API, the GPT-6 half-price table question, and the `gpt-5` shutdowns on 2026-12-11. Its proposed edits E1 to E8 (registry and adapter changes) are **not applied**: they wait for PD-12 and PD-4, and E3 and E4 must go in together. E9 (a pointer line at the top of the 12-06 document) is applied.

Findings that need the owner (all inputs to PD-12; no default model id or price was changed):

1. **OpenAI shuts `gpt-4.1` and `gpt-4.1-mini` on 2027-01-14** (notice 2026-10-14, replacement `gpt-6-luna`). They are the registry's `openai` entries. 36 days from today.
2. **The Anthropic price PDF agrees with the registry** (Sonnet 5 is $2 / $10; the $2.50 / $12.50 pair belongs to other models). The 12-06 "disagreement" is closed.
3. **Gemini output may be under-counted when the model thinks**: the adapter reads `candidatesTokenCount` only. One real call with the raw usage logged would settle it (E8).
4. **Four providers get a deprecated output-limit field**: moonshot, groq, xai, openrouter. Nobody tested whether they still accept it.
5. **DeepSeek**: `deepseek-chat` and `deepseek-reasoner` are not on the current reference; the registry prices match neither listed id. Left `unverified`.
6. **OpenAI GPT-6 reasoning and cache writes**: reasoning counts inside `max_completion_tokens`; cache writes cost 1.25 times input and are reported as `cache_write_tokens`, which `costOfUsage` does not read.
7. **Gemini intro prices end 2026-12-31**; the registry's 1.50 / 7.50 is right from 2027-01-01.
8. **Telemetry**: only some columns have a standard name, and `gen_ai.usage.input_tokens` is defined to include cached tokens while Purix's Anthropic `input_tokens` excludes them. See `docs/TELEMETRY_NAMES-2026-12-09.md`.

## Session B: what it brought and what was decided

Documents only; no client was run and no result is recorded. I checked its cited facts against the merged tree: `HOOK_AGENT_FOR` (in `connect_extras.ts`, which session A edited), `CONNECT_ID` in `real-agent-kit.mjs` and the version test in `release-check.mjs` are all as it describes, and its patch still applies to the merged tree (`patch --dry-run`). **The harness patch is not applied.** It changes four scripts, changes what the support table shows, and would make the public claim README-017 ("exactly one passing row") untrue once the OpenCode row is marked not current. B itself leaves that to you. Findings that need your answer:
1. The OpenCode row in `docs/client-runs.json` stores the Purix version (`0.4.0-beta.0`) where the client's belongs, and `release-check` and the checks page both accept it as real. No command can mark a row not current; the patch adds one.
2. A failed run is hidden by the support table (only passing rows are listed).
3. Can an MCP-only pass make a client "Supported"? Today only a hook pass does, so Claude Desktop and VS Code can never be Supported. The plan's MC-10 can be read either way.
4. VS Code's current docs call `.vscode/mcp.json`, the file `purix connect vscode` writes, a deprecated format; the script tests both. Claude Desktop's start folder is not documented, so its first check is whether `purix_status` lists component `a`. Cursor's pages were not reachable (redirected to a Grok Build page), so Cursor statements are marked unverified.
5. A first `purix_index` call with no approval form is logged as `declined mcp_index_full`; Claude Code expects a form only from v2.1.287.
The scripts do not overlap with `docs/HOOK_REAL_RUN.md` (that covers the edit-blocking hook; B's cover the MCP tools); the five scripts share three prompts word for word because they come from one template.

## Session C: what it brought and what it found

29 constructed cases on the replay path (no model, no key), a live-eval workflow with a required cost ceiling, a compare rule, a token calibration script that has never made a request, and a run sheet for WP-0.4. Re-run here on the merged tree: the corpus replay gave 29 cases, 28 as expected, 1 known gap, 0 failed (same as its own report); its 95 new tests all pass (corpus 22, compare, workflow and candidates 51, calibration 22).

Points that change plans:
- **A product finding for the owner.** `bad-hardcoded-secret` expects refuse and gets hold: the model's reply is scrubbed of known secret formats before the patch compiler sees it (`llm/classify.ts` lines 122 to 124), so the write-time secret rule is never reached for a known format. Whether such a change could land unasked on a machine with isolation was not observed.
- On a machine without isolation the TrustGate holds every change, so "land" was only observed after a scripted yes (0 of 9 good cases landed unasked here).
- There is no `--live` flag in `scripts/eval-l2.ts`; a live run is a run without `--dry`. The compare rule's thresholds (10 points, one-sided p under 0.05) are a judgement; no live run exists to measure run-to-run variation. The optional variable `PURIX_L2_CONFIG` was added so baseline and weekly run pair by name.
- The count-tokens endpoint headers are unsettled (the doc's example uses `Authorization: Bearer` and version 2026-10-21; the adapter uses `x-api-key` and 2023-06-01); the script takes flags and has never been run.
- WP-5.5 is done only when the workflow has run once on GitHub and its result is recorded. It has not.

## Coordinator-owned files: what I changed

| File | Change | Why |
| --- | --- | --- |
| `package.json`, `.github/workflows/publish.yml` | F's guard `exposure-quotes:check`, and one release step | F's proposal. Before F's fix 46 of 86 quotes in `docs/MCP_RESULT_EXPOSURE.md` no longer matched the code and nothing told anyone. The script reads files only and passes. The cost: any edit to `server.ts` or `outcome.ts` that moves the quoted lines needs the document refreshed before a release. |
| `package.json` | C's five scripts: `e2e-corpus`, `e2e-corpus:test`, `eval-l2-compare:test`, `calibrate-tokens`, `calibrate-tokens:test` | C's proposal; each runs and passes |
| `scripts/purix-04-run-all.mjs` | C's stage `eval-preparation` after `checks-page` (5 minute limit) | claims the five new test files; no other stage ran them |
| `.gitignore` | `.eval/` | run results go there; `eval/` stays tracked |
| `docs/compliance/CHANGELOG.md` | lines for A, B, C, D, E, F | |
| `docs/MODEL_CANDIDATES-2026-12-06.md`, `docs/internal/history/ERROR_REVIEW-2026-12-08.md`, `docs/HOOKS_FORMAT_CHECK-2026-12-07.md` | one note line each saying which newer file replaces them | the overlay cannot delete files, so the old ones are marked |
| `docs/claims.json`, `docs/ENVIRONMENT.md`, `docs/WHAT_PURIX_CHECKS.md`, core exports | none | no session needed one; `check-claims` (215 rows), `env-docs-check` (40 variables), `exports-check`, and `generate-checks-page --check` confirm |

## Duplicates

Method as in `docs/internal/history/DUPLICATES-2026-12-06.md`: byte-identical files, exported names defined in more than one source file, top-level helpers repeated in test files, the 3.5-characters-per-token constant. Run on the base and on the merged tree and compared.

- **Byte-identical files:** 25 in the base, 25 after. No new ones.
- **Exported names:** one new collision, `formatReport`, now in `eval/report.ts`, `scripts/benchmark-analyze.ts` and `scripts/calibrate-tokens.ts`. They format three different reports and are in separate scripts, so nothing is shared by accident. Not changed.
- **Test helpers:** `run` is in 14 test files (was 15; F moved its runner into `lifecycle_harness.test.ts`). `entry` is in 20 (was 19): F's new `escalate_no_approver.test.ts` is the fifth copy of the escalation fixture block, as F says. A shared `escalate_harness.test.ts` would leave one copy; that edits four existing tests and is **not done**. `stub` is in 4 (was 3, C's calibration test).
- **3.5 characters per token:** one definition, `CHARS_PER_TOKEN`; C's script imports it. No copy came in.
- **Fake model and project helper (C):** `startReplayModel` and `prepareProject` in `scripts/e2e-corpus.mjs` do the same kind of job as `startFakeModel` in `lifecycle_harness.test.ts`. Both kept: the repo's copy is a `.test.ts` inside the cli package and cannot be imported from `scripts/`; moving it out is an edit to six other cli tests. The two differ (C's serves a recorded reply per case and answers repair requests with a 400). Not merged.
- **Estimate-over-reported ratio (C):** `buildCallReport().estimateRatios` in core and `summarizeCallLog` in `scripts/calibrate-tokens.ts` compute similar things. Core's opens the project database read-write and does not select `prompt_chars`; the script reads read-only and groups by model family and call type. Kept apart.
- **Two Session D runs:** one dropped (above). **Superseded documents:** the 12-08 error review, the 12-07 hook check and the 12-06 model candidates (their OpenAI parts) each carry a note.

## Checks run on the merged tree (Linux, fake models, no real model, no real agent)

- Builds of core, mcp-server and cli pass; `tsc --noEmit` 0 errors in each.
- Tests (run after A, E, F, D were applied; C added only new script files and edited no code): core 4,602 run, 4,599 pass, 0 fail, 3 skipped; cli 689 of 689; mcp-server 225 of 225. Counts equal the sums the sessions reported. C's 95 tests were run separately after it was added: all pass. The registry and version tests: 19 of 19.
- Guards after C and D were added: boundary, cycles (383 files, 0 groups), exports (137), single-point (R1 38), env-docs (40), tool-boundary (767 files, 0 violations), artifact, version-check (24), claims (215 rows), checks-page up to date, exposure quotes (87, 0 mismatched), `ci-hook-flow`; smoke test 6 of 6. `eslint` on the changed code files of A, E, F: clean.
- The overlay is unzipped over a fresh copy of `packages.zip` and compared with the tested tree: no difference (310 files in the overlay).
- Not run: the full lint over the whole repo, `typecheck` over the new scripts (they are outside what it covers; C type-checked its script alone), Windows, macOS, `turbo` (still "Exec format error", H-3 of the session 5 housekeeping handoff), a real agent client, any real model, the GitHub workflow.

## Final checks run after the merge (2026-12-09 and 10)

Run on the merged tree: whole-repo lint (0 errors, 207 warnings, 198 before), coverage gate (lines 96.93, branches 91.79, functions 91.65 against 90), `ci-lock-flow`, `ci-bypass-flow`, speed (scale 2 of 2; commands, hooks and MCP 175 of 177), language conformance. Two code fixes came out of it, both in files the sessions did not touch: `packages/cli/src/cli/commands/lifecycle.ts` (one import made lazy; help pages of five commands 500 ms to 130 ms; CLI tests 689 of 689 again) and `scripts/speed-test.mjs` (eight commands registered). Open results:
- **Conformance: one Python fixture fails** (`dependency_audit`, "could not execute") because this container cannot reach the OSV advisory service (HTTP 403 from the proxy). Not proven by a passing run; rerun on a machine with network access.
- **Speed: `budget show` and `evidence sbom` were 2 to 3 percent over budget**; fixed on 2026-12-10, see `docs/internal/history/HANDOFF-2026-12-10-DECISIONS-MERGE3.md`.
- `docs/internal/history/PURIX_PLAN_STATUS-2026-12-10.md` is the updated plan (the 12-09 file is a pointer to it) (status of every package, decisions, next sessions).

## Still not completed

- WP-5.2 itself: the scripts exist but no client has been run (needs you, your keys and the clients). The OpenCode row stays as it is until you decide on the harness patch.
- WP-5.5 real run on GitHub, the baseline file `eval/l2-baseline.jsonl`, WP-0.4 and WP-1.4 steps 2 to 4 (need keys, PD-3, PD-4 and real call data).
- `create --json` success path has no test: the preflight wants Purix's own TypeScript toolchain, so it needs an offline toolchain in the harness or a preflight seam (F).
- 25 error messages not fixed, among them the `cli.ts` catch-all "Unhandled error" with no next step (A; proposed texts are in `docs/internal/history/ERROR_REVIEW-2026-12-09.md`).
- Hook findings with no change: OpenCode V2 plugin shape, Cursor `failClosed` with silence on allow, both settled by the real-run checklist (E).
- D's E1 to E8 registry and adapter edits; no telemetry exporter; the live-read of the telemetry conventions is as of commit `398396e`.
- Shared `escalate_harness.test.ts` (F).
- Blocked on the owner, unchanged: Phase 2 (keys, PD-3, PD-4), WP-4.5 to WP-4.8 (PD-8, PD-9, PD-10, PD-14), WP-5.2 runs, WP-5.3.

## Plan status after this merge

The plan document itself was not in either upload, so it was not edited. Rows ready to paste:

| Package | Status now | Evidence |
| --- | --- | --- |
| WP-3.4 error text | Done except 25 messages | session A |
| WP-3.5 hook pages | Done (two pages read in part) | session E; no engine change |
| WP-1.2 model facts | Facts done; decisions are PD-12 (date-bound: 2027-01-14) | D addendum |
| WP-5.4 telemetry naming | Done as a mapping; export not started | `TELEMETRY_NAMES-2026-12-09.md` |
| WP-5.6 corpus | Done on replay; 28 of 29 as expected, 1 known gap (secret scrub); live paired runs need a key | session C, re-run here |
| WP-5.5 preparation | Prepared, not run on GitHub | session C |
| WP-1.4 script half | Written, never run against the endpoint | session C |
| WP-0.4 run sheet | Written; the run needs keys, PD-3 and PD-4 | session C |
| Session F gaps | Done except `create --json` success | session F |
| WP-5.2 | Scripts written for 5 clients, none run; harness patch proposed, not applied | session B |

## For the owner to decide

1. PD-12, with findings 1 to 7 above (the 2027-01-14 OpenAI shutdown first), and whether E3 and E4 (output-limit field) go in.
2. The hardcoded-secret finding from session C: should a known secret format in a model reply be refused instead of scrubbed and held?
3. Whether the exposure-quotes release step stays.
4. `create --json`: an offline toolchain in the harness, or a preflight seam. And the `cli.ts` catch-all message.
5. Session B: apply `docs/real-client-runs/harness-changes-proposed.patch` or not (findings 1 to 3 above; if applied, reword README-017 as its section 6 says and regenerate the checks page), and choose the three to five clients.
6. PD-3 and PD-4, then run the WP-0.4 run sheet. Earlier open decisions are unchanged: PD-7(b), PD-8, PD-9, PD-10, PD-11, PD-14, PD-15, the WP-5.1 `structuredContent` patch, the SDK 1.32.2 bump.
