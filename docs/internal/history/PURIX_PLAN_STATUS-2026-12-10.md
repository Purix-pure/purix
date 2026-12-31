# Purix AI Layer plan: status after merge 3 of round 3 (10 December 2026)

This is the plan document brought up to date. Please read the next two paragraphs first.

**What changed on 10 December.** The test overlay (real-user test guide, preflight script) was merged. Nine open questions were researched and the evidence-backed ones applied: OpenAI default models, the output-limit field of four providers, Gemini thinking tokens, the lock-free `budget show` and `evidence sbom`, and the client-run harness patch. The speed stage is now 177 of 177. A new defect was found on npm (the `latest` tag installs a mixed set of versions). The full reasoning is in `docs/internal/history/SESSION-2026-12-10-DECISIONS.md`. Sections 1.1 and 3 to 6 below are rewritten; the package tables in section 2 are as of 9 December except where section 3 says otherwise.

**How it was made.** The plan document (build and fix plan, rev2) and its prompts file were never in the uploads of this session, so I could not edit them. I rebuilt the plan's work packages from the 70 handoff files inside the code base, from the code, and from what I ran today. Package numbers (WP-x.y) and decision numbers (PD-n) are the plan's own, as quoted by those handoffs. Package titles are as the handoffs name them. Where a handoff never says what a decision number means, this file says so instead of guessing. If you paste the original plan next to this file, the status column can be merged into it row by row.

**Code base.** Version 0.4.0-beta.5 (published). Base is `packages.zip` plus the overlay `purix-round3-merge3-overlay-2026-12-10.zip`, which carries sessions A, B, C, D, E and F, the test overlay of 10 December and the decisions of that day. Everything below was run on Linux in a cloud container with faked models. Nothing was run with a real model, a real agent client, Windows or macOS.

## 1. What was checked today, and the result

| Check | Result |
| --- | --- |
| Builds of core, mcp-server, cli; `tsc --noEmit` on each | pass, 0 errors |
| Core tests | 4,602 run, 4,599 pass, 0 fail, 3 skipped (plus a second run of 19, all pass) |
| CLI tests | 689 of 689 |
| MCP server tests | 225 of 225 |
| New session C scripts (corpus 22, compare and workflow 51, calibration 22) | 95 of 95 |
| 29-case corpus replay (no model) | 28 as expected, 1 known gap, 0 failed |
| Whole-repo lint (`eslint .`) | 0 errors, 207 warnings (was 198; session C's scripts add 9) |
| Coverage gate (90 percent on llm, licensing, gates, sandbox, verify) | pass: lines 96.93, branches 91.79, functions 91.65; 2,142 tests, 0 fail |
| Guards: boundary, import cycles (383 files), exports (137), single-point (R1 38), env-docs (40), tool-boundary (767 files), artifact, version (24), claims (215), checks page, exposure quotes (87 of 87) | all pass |
| `ci-hook-flow`, `ci-lock-flow`, `ci-bypass-flow` | pass |
| Smoke test (MCP server) | 6 of 6 |
| Speed: scale stage | 2 of 2 pass |
| Speed: commands, hooks, MCP stage | 177 pass, 0 fail after three fixes, see section 1.1 |
| Language conformance suite | **fails on one fixture, for an environment reason**, see section 1.1 |

### 1.1 Two results that need a sentence

- **Language conformance: certified false.** One of the Python fixtures, `dependency_audit`, reported "Dependency scan could not execute" (`ran: false`). The scan sends its query to the OSV advisory service. From this container that address answers 403 from the network proxy (checked with a direct request), and the sandbox here has no isolation tool. So the cause is the container, not a code change, but **I could not prove that by a passing run**. The other fixtures in the suite passed. Please run `pnpm exec tsx packages/core/src/language/conformance/run.ts` on a machine with normal network access before release. I did not run it on the earlier base, so "same as before" is not established either.
- **Speed, commands, hooks and MCP (177 items, on a 2-CPU container whose Node start-up floor is 32 ms against the 25 ms reference, so budgets are scaled by 1.28).** The first run gave 168 pass, 13 fail, for two real reasons and one noise reason. (a) Eight commands (`doctor`, `evidence sbom`, `waive list`, `waive add`, `waive remove`, `git-hooks status`, `install`, `uninstall`) were never registered in `scripts/speed-test.mjs`, so its coverage check failed on purpose; they were already missing in your base (the file is unchanged from it). They are registered now. (b) The help pages of `change`, `create`, `modify`, `delete` and `ingest` took 450 to 590 ms against 80 ms for the others, also in the base. Cause: `lifecycle.ts` imported `protection_summary` at the top, which loads the TypeScript compiler. It is now loaded when a run prints its summary. Help for those five is now 120 to 150 ms. CLI tests 689 of 689 after the change. (c) After both fixes: **175 pass, 0 warn, 2 fail**, both by 2 to 3 percent: `budget show` (513 ms against 500) and `evidence sbom` (511 against 500). Both were missing from `READ_ONLY_COMMANDS` in `cli.ts`, so they took the repository lock and ran reconcile. On 10 December the evidence was read (section 2.4 of the decisions file) and both were added; after the rebuild the stage reads **177 pass, 0 warn, 0 fail**.

### 1.2 Not run, and why

Windows and macOS (no such machine here); a real terminal (pseudo-terminal) for approval prompts; any real agent client; any call to a model vendor (no key); the workflow `eval-l2-live.yml` on GitHub; `turbo` (still "Exec format error" in this container, so builds and typechecks ran per package, with the same outcome); bubblewrap isolation (not installed here, so every change that needs verification is held by the TrustGate and cannot be seen landing unasked).

## 2. Where each package stands

Status words: **Done** (its "done when" list is met by code or documents, and tested), **Partly** (some steps exist), **Not started**, **Blocked** (needs the owner or a real run). "Done" never means "tried with a real model or client" unless the row says so.

### Phase 0: measure

| Package | Status | What exists | What is left |
| --- | --- | --- | --- |
| WP-0.1 L2 classification eval | Partly | harness, graders, 40 cases, `pnpm eval:l2`, 36 tests, spending cap required | no live run: no model has been measured |
| WP-0.2 stop reason and truncation | Done (code, offline) | normalised stop reason, typed truncation error, one retry with a larger limit, 8192 chosen by the session | the output-limit field name per provider, see WP-1.2 |
| WP-0.3 call log fields | Done | stop reason, prompt version, change id in the call log | |
| WP-0.4 budgeted live run | Blocked | run sheet `docs/internal/history/WP-0.4-RUN-SHEET-2026-12-09.md` (session C), helper for regression candidates | your keys, PD-3 (cap), PD-4 (candidates); then the run and the paste-back |

### Phase 1: models and cost

| Package | Status | What exists | What is left |
| --- | --- | --- | --- |
| WP-1.1 capability table | Done | `llm/capabilities.ts`, cache floor and truncation retry read it | records for the GPT-6 ids (E2 of the D addendum) |
| WP-1.2 model refresh | Facts done, decisions open | `MODEL_CANDIDATES-2026-12-06.md` and `-2026-12-09-ADDENDUM.md` | PD-12; edits E1 to E8 of the addendum are not applied |
| WP-1.3 cost labels and prices | Done | fallback-priced figures labelled "(estimate)"; two registry price corrections | the other 10 providers keep estimate labels; DeepSeek prices unverified |
| WP-1.4 token calibration | Script half done | `scripts/calibrate-tokens.ts`, 22 tests, never run against the endpoint | steps 2 to 4 (factors as data, model argument) need real call data from WP-0.4 |

### Phase 2: scale foundations

| Package | Status | What exists | What is left |
| --- | --- | --- | --- |
| WP-2.8 context map per call type | Done | `docs/CONTEXT_MAP.md`, 14 tests | three call types send input with no cap; a list, no harm shown |
| Other Phase 2 packages | Blocked | none | keys, PD-3 and PD-4 (as recorded in the handoffs); the original plan text is needed to list them |

### Phase 3: command line contract

| Package | Status | What exists | What is left |
| --- | --- | --- | --- |
| WP-3.1 `--json` on commands | Mostly done | `change`, `create`, `modify`, `delete`, `undo`, `approve --list`, secret status | `status --json` (PD-15); `create --json` success path has no test (needs an offline toolchain in the harness or a preflight seam) |
| WP-3.2 exit-code contract | Partly | `docs/EXIT_CODES.md`, doc-to-code test, every enveloped document carries `exitCode` | code 6 for "nobody can answer" is a patch only (`proposed/WP-3.2-code6.patch`), waits for PD-7(b) |
| WP-3.3 non-interactive contract | Done | `--no-input`, `PURIX_NO_INPUT`, `docs/NON_INTERACTIVE.md`, 18 tests | exit code of an unanswerable question follows PD-7 |
| WP-3.4 help and error text | Done except 25 messages | 597 rows decided (session A), about 36 messages rewritten, help golden file of 99 pages | 25 messages not fixed, among them the catch-all "Unhandled error" in `cli.ts`; proposed texts are in `docs/internal/history/ERROR_REVIEW-2026-12-09.md`; core messages beyond those collected were not reviewed |
| WP-3.5 hook payload re-check | Done | six vendor pages re-read (two in part), docs and test payloads updated (session E) | OpenCode V2 plugin shape and Cursor `failClosed` are open until a real-agent run |
| WP-3.6 output stability | Done | `OUTPUT_STABILITY.md`, schema snapshot (19 schemas), 11 tests | five inline schemas are not in the snapshot yet |
| WP-3.7 command surface evidence | Done | `COMMAND_SURFACE-2026-12-07.md`: 49 top level, 58 sub, 107 total | PD-11 (naming); the plan said about 33 top level and the cause of the difference is not established |

### Phase 4: MCP contract

| Package | Status | What exists | What is left |
| --- | --- | --- | --- |
| WP-4.0 | Done | done in an earlier session | |
| WP-4.1 output schemas | Built, provisional | built on the plan's proposal | PD-10 |
| WP-4.2 input limits, pinned surface | Done | limits, fingerprint `docs/mcp-fingerprint.txt`, result lists bounded to 20 names | the limits were chosen by the session; you may want to confirm |
| WP-4.3 tool descriptions | Test only | descriptions unchanged | not tried with a real agent |
| WP-4.4 | Done | | |
| WP-4.5 approval design | Design written | `docs/MCP_APPROVAL_DESIGN-2026-12-05.md` | PD-8 |
| WP-4.6 speed | Done | worst case 2.37 s | |
| WP-4.7 | Not started | | PD-9 and gate G2 |
| WP-4.8 policy | Tests done | | policy text in `docs/MCP_SURFACE.md` awaits approval (PD-10, PD-14) |
| WP-4.9 SDK and client cells | Partly | cells 1 to 3 done, cell 4: 2 of 22 clients have a first-party statement; SDK 1.32.2 works but is not applied | step 3 not started; SDK move is PD-14 |
| Gate G4 | Not met | | WP-4.5 to 4.8 |

### Phase 5: real use and evaluation

| Package | Status | What exists | What is left |
| --- | --- | --- | --- |
| WP-5.1 MCP result exposure | Done | `docs/MCP_RESULT_EXPOSURE.md`, 15 tools; quotes now guarded in the release workflow | the `structuredContent` patch is not applied (owner) |
| WP-5.2 real-client runs | Scripts written, none run | `docs/real-client-runs/` for Claude Code, Claude Desktop, Cursor, VS Code, Codex (session B); harness patch proposed, not applied | the runs themselves; the OpenCode row stays as it is until you decide on the patch |
| WP-5.3 | Blocked | | the plan text is needed; the handoffs list it only as blocked on the owner |
| WP-5.4 telemetry names | Done as a mapping | `TELEMETRY_NAMES-2026-12-09.md` read from the conventions repository at commit `398396e` | no exporter exists; 12 call-log columns have no standard name; the Anthropic `input_tokens` differs from the convention |
| WP-5.5 live L2 workflow | Prepared, not run | `.github/workflows/eval-l2-live.yml`, compare script, `docs/EVAL_L2_SCHEDULED.md`, 44 tests | one real run on GitHub, `eval/l2-baseline.jsonl`, repository variables and secret |
| WP-5.6 end-to-end corpus | Done on replay | 29 constructed cases, runner, 22 tests, report | live paired runs need a key |

## 3. Findings that came out of this round

| # | Finding | State on 10 December |
| --- | --- | --- |
| 1 | A secret in a known format is scrubbed from the model's reply before the secret rule sees it, so the change is held, not refused | **Settled, not changed.** Not a leak (only the placeholder can land), and it is what README-031 promises. A follow-up makes the stop message name the cause. Decisions file 3.1 |
| 2 | OpenAI shuts `gpt-4.1` and `gpt-4.1-mini` on 2027-01-14 | **Applied.** Defaults are now `gpt-6-luna` and `gpt-6.2-sol`. One real call still to do. Decisions file 2.1 |
| 3 | Gemini introductory prices end 2026-12-31 | **Closed.** The registry already holds the January price, so it over-counts for 21 days and is right after. No change |
| 4 | Four providers got a deprecated output-limit field | **Applied** for moonshot, groq, xai, openrouter. Not tested against the servers. Decisions file 2.2 |
| 5 | Gemini output under-counted when the model thinks | **Applied.** Thinking tokens are now added. Decisions file 2.3 |
| 6 | The OpenCode row stores Purix's version | **Open by design** until the real OpenCode run is recorded; then `mark`. Decisions file 2.5 |
| 7 | A failed client run was hidden by the support table | **Applied** (harness patch). A failed run now shows as FAILED |
| 8 | `budget show` and `evidence sbom` took the write path | **Applied.** Speed stage 177 of 177 |
| 9 | Five help pages loaded the TypeScript compiler; eight commands were missing from the speed test | **Fixed** (9 December) |
| 10 | **New.** `latest` on npm points at cli and mcp-server 0.4.0-beta.3 and core 0.4.0-beta.1; a plain install resolves core 0.4.0-beta.5 | **Open, needs your npm login.** Decisions file 3.9 |
| 11 | **New.** The gpt-5 family and `o3` shut down on 2026-12-11. Purix uses none of them | **Closed.** Nothing to do |
| 12 | **New.** The MCP SDK 1.x line has had no release since 2026-10-23; the vendor promises fixes for at least six months after v2 (2027-01-27 by arithmetic) | **Open.** Schedule the v2 move for January. Decisions file 3.6 |
| 13 | **New.** The registry's Anthropic models are Active, but newer `claude-haiku-5-5` and `claude-sonnet-5-5` exist | **Open.** Add them as candidates in the live run. Decisions file 3.10 |

## 4. Decisions waiting for you

Each has a recommendation and its evidence in `docs/internal/history/SESSION-2026-12-10-DECISIONS.md`. A "yes" or "no" is enough.

| Id | What it asks | My recommendation, from the evidence | Decisions file |
| --- | --- | --- | --- |
| PD-7(b) | exit code 6 for "nobody could answer" | Do not apply the patch now: it moves published codes, against the PD-1 answer. Define code 6 additively; move the old sites in the next version that may break | 3.2 |
| PD-11 | command naming | No renames; improve help only | 3.3 |
| PD-15 | `status --json` shape | Keep the array; add an enveloped form beside it when asked | 3.4 |
| PD-8, PD-9 | approval over MCP | Accept the design: an answer alone never counts as a human approval. PD-9 and gate G2 are not defined in the files I have | 3.5 |
| PD-10 | output-schema list, default `refused`, `purix_adopt` left out | Accept as built; no new evidence | 3.7 |
| PD-14 | the MCP SDK move | Schedule v2 for January, finish before 2027-01-27; take the 1.32.2 patch any time | 3.6 |
| PD-3, PD-4 | cap and candidates for the live run | Cap $5 per run (worst case $30 for three candidates); candidates in section 3.10 | 3.10 |
| New | `latest` dist-tag | Move all three to the new release after the gate, or to beta.5 now | 3.9 |
| New | MCP-only pass as "Supported" | No; keep the hook-run definition | 3.8 |
| Answered | PD-1: a version is published, so names, codes and fields change only by addition | | |
| Answered by evidence | PD-12 default models | Applied (section 3, finding 2). Say so if you want different ids | 2.1 |

Still without a definition in the files I have: PD-2, PD-5, PD-6, PD-13, PD-9 (beyond its name) and gate G2. I did not guess them.

## 5. What can be finished without you, and what cannot

**Can be done in a next session, no keys needed:**
1. WP-3.4: the last 25 error messages, the `cli.ts` catch-all, the shared `escalate_harness` test helper, and the stop message for finding 1.
2. WP-3.1: the `create --json` success-path test and the five inline schemas into the snapshot.
3. The additive definition of exit code 6 (decisions file 3.2).
4. Pinning exact versions between the three packages in the next release.

**Needs a person with a machine or a login:**
1. The test ladder of the real-user guide: preflight, the 33-stage runner on Windows, the GitHub run (Parts A to C), conformance with network access.
2. The npm work: the `latest` tag, the 0.4.0-beta.6 release (Part D).
3. The live model run (keys, cap): it also settles the four unproven provider facts in decisions file section 4.
4. The real OpenCode and Codex runs, then `mark` for the old OpenCode row.
5. Your answers to section 4.

## 6. Before you call the code base final

Four things stand between the tree and a release. (1) The ladder above, in order, with every FAIL read. (2) A run with real isolation, so a good change can be seen landing. (3) The live run for the new OpenAI defaults and the other provider changes, because they are proved with faked models only. (4) A version number, 0.4.0-beta.6 or higher, because beta.5 is taken on npm, the tree differs from the published beta.5, and `purix_index` no longer returns `components` and approve and deny failures moved to stderr. None of the four can be done by a cloud session alone.
