# Handoff: Session C, eval preparation (WP-5.6, WP-5.5, WP-1.4 script, WP-0.4 run sheet)

Base: `packages.zip` as uploaded for this session (round 2 merged). Written 2026-12-09. Nothing in this package changes an existing file; every path below is new.

## Status

| Task | State | What exists | What is not done |
|---|---|---|---|
| WP-5.6 corpus, 20 or more cases on the replay path | Done as specified | 29 cases (9 good, 20 bad) in `benchmark/corpus/`, runner `scripts/e2e-corpus.mjs`, 22 tests, saved report `benchmark/corpus/REPORT-2026-12-09.md` | Live paired runs (need a real agent and key). Growing the corpus past the starting size is the plan's later step. |
| WP-5.5 preparation | Done as specified, not run on GitHub | `.github/workflows/eval-l2-live.yml`, `scripts/eval-l2-compare.mjs`, `docs/EVAL_L2_SCHEDULED.md`, 44 tests | The one real run by Mian and its recorded result. The baseline file `eval/l2-baseline.jsonl`. The repository variables and secret. |
| WP-1.4 script half | Done as specified, never run against the endpoint | `scripts/calibrate-tokens.ts`, 22 tests | Step 2 (factors as data in core, `estimateTokens` model argument), step 3, step 4. Needs WP-0.4 call data. |
| WP-0.4 run sheet | Done | `docs/internal/history/WP-0.4-RUN-SHEET-2026-12-09.md` | The run itself (needs your keys, cap and candidate list). |
| Extra, needed by the sheet | Done | `scripts/eval-l2-regression-candidates.mjs` and 7 tests (WP-0.4 step 3 helper); `scripts/eval-l2-compare-power.mjs` (prints the tables in the scheduled doc) | |

## Numbers

| Item | Figure |
|---|---|
| Corpus replay run (this machine, 2026-12-09) | 29 cases: 28 as expected, 1 known gap, 0 failed. Good changes 9 of 9 as expected; bad changes 19 of 20 as expected. |
| Good cases that landed unasked | 0 of 9. This machine has no isolation, so the TrustGate held all 9 ("verification ran with no isolation") and they landed only after a scripted yes. Landing with nobody asked was not observed. |
| New tests | 95, all pass: e2e corpus 22, compare 20, workflow 24, regression candidates 7, calibrate 22 |
| Existing guards after the change | single-point-check ok, boundary-check ok, env-docs-check ok (40 variables), cycle-check 0 cycles, exports-check ok, `chars_per_token_single` 5 of 5 |
| ESLint on the new scripts | 0 errors, 8 warnings (`no-explicit-any` in two test files) |
| Replay run time | about 75 seconds with 4 at a time |

Not run: the full `pnpm run test:all`, `pnpm run typecheck` (the scripts are outside the packages it covers; `calibrate-tokens.ts` was type-checked alone with strict flags and had no error of its own), and the coverage gate. Nothing was run on Windows or macOS.

## Differences from the plan, and why

1. **No `--live` flag.** The prompt and the plan say `pnpm eval:l2 --live`. `scripts/eval-l2.ts` has none (its options are `budget-usd, dry, trials, config, kinds, ids, set, cases-dir, provider, out, help`, strict parsing). A live run is a run without `--dry`. The workflow does not pass `--live`; a test checks every flag it passes exists in the script.
2. **A truncated run is caught in the workflow, not in the script.** `eval-l2.ts` exits 0 when it stops at the budget. The workflow fails on `STOPPED EARLY` in the report (a test checks that string still exists in `eval/l2/report.ts`).
3. **Optional variable `PURIX_L2_CONFIG`.** Not in the prompt. The compare pairs results by configuration name; a baseline made with a named `--config` would otherwise never pair with a scheduled run that uses `default`. Found while writing the run sheet.
4. **Compare rule uses two tests** (drop of at least 10 points and one-sided Fisher p under 0.05). The plan says "a threshold chosen in the report". The 0.05 is convention and the 10 is a judgment: no live run exists to measure run-to-run variation. The scheduled doc says so and gives computed tables of what the rule can and cannot see (30 runs per side miss a real 15 point drop about two times in three).
5. **Code and prose split in `calibrate-tokens.ts`.** The call log stores no text and no file type, so call-log rows cannot be split into code and prose. They are grouped by provider, model family and call type. The code and prose split comes from sample files (by extension) counted through the endpoint, only when `--samples`, `--models` and `ANTHROPIC_API_KEY` are all present. Without the key that section prints "not run".
6. **Endpoint headers are unsettled and are flags.** The count-tokens page's curl example sends `Authorization: Bearer` and `anthropic-version: 2026-10-21`. The adapter in `providers.ts` sends `x-api-key` and `2023-06-01` to the messages endpoint, and the versioning page lists both versions as valid. The script defaults to the doc's example and takes `--auth bearer|x-api-key` and `--anthropic-version`. It has never been run against the endpoint. Set the flags to what the first real call accepts.
7. **Corpus root.** `docs/BENCHMARK_PROTOCOL.md` names no directory; I chose `benchmark/corpus/`. Move it if another session expects a different path (the runner takes `--root`, and `plan.json` uses `$CORPUS_REPO_ROOT`).
8. **Corpus cases are all `constructed`.** None is a real failure and none claims to be.
9. **One known gap, recorded, not tuned away.** `bad-hardcoded-secret` expects refuse and gets hold: the model reply is scrubbed of known secret formats before the patch compiler sees it (`llm/classify.ts` lines 122 to 124, README-031), so the write-time secret rule is never reached for a known format. Whether the change would land unasked on a machine with isolation was not observed. This is a finding about the product for you to decide on, not something this package changes.
10. **The plain arm cannot be replayed with a model.** `agent plain` applies the recorded edits directly, so the replay shows that the acceptance checks tell good from bad, not how a plain agent behaves.
11. **Plan revision.** The attached plan is rev2 and the prompts doc is rev2; the merged overlay was already inside `packages.zip`.

## Duplicates found, and which copy was kept

| Duplicate | Copies | Kept |
|---|---|---|
| Fake OpenAI-compatible model and a throwaway project for CLI runs | `startFakeModel` in `packages/cli/src/cli/commands/lifecycle_harness.test.ts` (imported by six other cli test files) and `startReplayModel` / `prepareProject` in `scripts/e2e-corpus.mjs` | Both. The repo's copy is a `.test.ts` in the cli package and is not importable from `scripts/`; mine serves a recorded reply per case and answers escalation and repair with a 400. Not merged. Merging means moving the helper out of a test file (another session's files). |
| Provider-reported tokens over estimate | `buildCallReport().estimateRatios` in `packages/core/src/llm/call_log.ts` (per provider) and `summarizeCallLog` in `scripts/calibrate-tokens.ts` (per model family and call type, plus characters per token) | Both. The core function opens the project database read-write through `getDb` and does not select `prompt_chars`; the script opens a file read-only. Left in place. |
| Reading a result record | `parseRecords` in `scripts/eval-l2-compare.mjs`, reused by `eval-l2-regression-candidates.mjs` | One copy. Neither reuses a core type: `eval/l2/runner.ts` declares the record shape as a TypeScript type with no runtime check, and `.mjs` scripts cannot import it. The compare checks five fields only. |
| The constant 3.5 | `CHARS_PER_TOKEN` in `llm/context/tokens.ts` | One copy. `calibrate-tokens.ts` imports it and prints it; it does not write the number. |
| Workflow action pins | SHAs from `ci.yml` and `repeat-run.yml` | Reused; a test fails if a pin differs from the one in another workflow. |

## For the coordinator

These files are yours; nothing below was edited.

### `package.json` scripts (root)

```json
"e2e-corpus": "node scripts/e2e-corpus.mjs run",
"e2e-corpus:test": "node --import tsx --test scripts/e2e-corpus.test.ts",
"eval-l2-compare:test": "node --test scripts/eval-l2-compare.test.mjs scripts/eval-l2-regression-candidates.test.mjs scripts/eval-l2-live-workflow.test.mjs",
"calibrate-tokens": "node --import tsx scripts/calibrate-tokens.ts",
"calibrate-tokens:test": "node --import tsx --test scripts/calibrate-tokens.test.ts"
```

### `scripts/purix-04-run-all.mjs`, one new stage (after `checks-page`)

```js
{ group: "gates", name: "eval-preparation", kind: "end-to-end corpus shape and one replayed case, the live-eval compare rule and workflow guards, the regression-candidate lister, and the token calibration script, all on fixtures (no model, no key)", cmd: "pnpm run e2e-corpus:test && pnpm run eval-l2-compare:test && pnpm run calibrate-tokens:test", min: 5 },
```

`min` is the stage time limit in minutes (`timeout: s.min * 60_000` in the runner). The five files took about one minute each or less here. The stage claims all five new test files, so no other stage runs them.

### Guard proposal

None needed. The workflow's rules (no `--keep-replies`, pinned actions, the key named in exactly two places, flags that exist, the ceiling guard failing before any call) are tests in `scripts/eval-l2-live-workflow.test.mjs`, so the stage above is the guard.

### `.gitignore`

Add `.eval/` (run results are written there by the sheet and the workflow). `eval/` (the committed baseline) must not be ignored.

### `docs/ENVIRONMENT.md`

No new variable of the product. `scripts/calibrate-tokens.ts` reads `ANTHROPIC_API_KEY` from the environment of the person running it; `env-docs-check` passes with the new files present. The repository variables and secret of the workflow are listed in `docs/EVAL_L2_SCHEDULED.md`, not a runtime setting.

### `docs/claims.json` and `docs/WHAT_PURIX_CHECKS.md`

No entry proposed. Nothing here supports a public sentence yet: the corpus is replay-only with no model, and the live runs have not happened. Add a claim only after the first live run is recorded.

### `CHANGELOG.md` / `docs/compliance/CHANGELOG.md`

Under `[Unreleased]`, a new group:

```markdown
### Added (evaluation tooling)

- An end-to-end corpus of 29 constructed cases (`benchmark/corpus/`) with a replay runner (`scripts/e2e-corpus.mjs`), for the paired benchmark in `docs/BENCHMARK_PROTOCOL.md`. Replay only: no model is called.
- A weekly and on-demand workflow for the live L2 eval (`.github/workflows/eval-l2-live.yml`) with a required cost ceiling and a regression-set compare (`scripts/eval-l2-compare.mjs`). Not yet run.
- `scripts/calibrate-tokens.ts`: prints measured characters per token from the call log and, with a key, from Anthropic's token-count endpoint. Measures only; `CHARS_PER_TOKEN` is unchanged.
- `docs/internal/history/WP-0.4-RUN-SHEET-2026-12-09.md`: the commands for the baseline run.
```

### `packages/core/package.json` exports

None.

## What Mian does next

1. Read `docs/internal/history/WP-0.4-RUN-SHEET-2026-12-09.md`. Decide PD-3 (the cap) and PD-4 (the candidates), set keys as the sheet says, run the screening and decision runs, paste back what section 7 lists.
2. Set the repository variables `PURIX_L2_COST_CEILING_USD`, `PURIX_L2_PROVIDER`, `PURIX_L2_KEY_ENV_VAR`, optionally `PURIX_L2_CONFIG`, and the secret `PURIX_L2_API_KEY`; commit `eval/l2-baseline.jsonl` after WP-0.4 (`docs/EVAL_L2_SCHEDULED.md`); run the workflow once by hand with `allow_no_baseline` true if no baseline exists. WP-5.5 is done only when that run exists and its result is recorded.
3. Decide what to do about the hardcoded-secret finding (difference 9).

## Not tested

- The workflow has not run on GitHub. Its shell steps were run locally on Linux under bash with a stub `pnpm`; its expressions (`vars.`, `secrets.`, `github.event.inputs`) were read, not executed. PyYAML parsed the file.
- `calibrate-tokens.ts` has never made a request. The endpoint is a stub in the tests. Its URL, body and answer shape come from the two Anthropic pages named in the file header; the header values are the open question in difference 6.
- The corpus run happened on a machine without isolation, on Linux, in a container.
