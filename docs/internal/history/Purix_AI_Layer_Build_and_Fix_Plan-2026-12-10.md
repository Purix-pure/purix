# Purix AI Layer: Build and Fix Plan

Dec 5, 2026 · @Mian · status updated Dec 10, 2026

## 0. Where the plan stands (10 December 2026)

This section and the status line under each work package replace the 9 December status file. Where an older sentence in the body disagrees with them, they win.

### Act on these dates

| Date | What happens | Effect on Purix |
| --- | --- | --- |
| 31 December 2026 | Gemini introductory prices end (read from the vendor page on 6 December, not rechecked) | The registry already holds the later price, so figures become correct |
| 14 January 2027 | OpenAI removes `gpt-4.1` and `gpt-4.1-mini` (rechecked on OpenAI's deprecations page, 10 December) | Both are the registry's OpenAI defaults. OpenAI names `gpt-6-luna` as the replacement |
| Late January 2027 | Date recorded in the handoffs for the MCP SDK move (not rechecked) | PD-14 |

### Code base

Version 0.4.0-beta.5, published. The tree is `packages.zip` plus `purix-changed-files-2026-12-10.zip`.

- The 10 December merge added the updated testing scripts and docs, and restored `benchmark/corpus/`.
- The 9 December status said the slow-help fix in `lifecycle.ts` and eight speed-test registrations were in. They were not. Both were re-applied on 10 December. Four of the eight are registered as help-only.
- `proposed/` is not in `packages.zip`. The patches this plan points to need to be found.

### Checks on the 10 December tree (Linux, no real model or agent)

Build and typecheck pass. 15 gate stages and 5 flow stages pass. MCP server tests 225 of 225. CLI tests: 48 of 94 files finished with no failures. Lint: 0 errors, 208 warnings. Not run on this tree: the other CLI files, core tests, coverage, speed, conformance, Windows, macOS. On 9 December, before this merge, core had 4,599 passes and 0 failures, and coverage passed.

### Gates

| Gate | State | What is missing |
| --- | --- | --- |
| G0 | Not met | Baseline from a real model |
| G1 | Not met | PD-4, PD-12, calibration on real data |
| G2 | Not met | WP-2.1 to WP-2.7 |
| G3 | Not met | PD-7 implemented, rest of WP-3.1 and WP-3.4 |
| G4 | Not met | PD-8, PD-10, approval of the WP-4.5 design and WP-4.8 policy |
| G5 | Not met | Real client runs, planner evidence, one scheduled live run |

### Open findings

1. A hardcoded secret in a known format is scrubbed from the model's reply before the secret rule sees it, so the change is held instead of refused (`llm/classify.ts`, around lines 122 to 124).
2. moonshot, groq, xai and openrouter get a deprecated output-limit field. Not tested against their servers.
3. Gemini output may be under-counted when the model thinks (`thoughtsTokenCount` is not read).
4. The OpenCode client-run row stores the Purix version where the client version belongs, and the release check accepts it.
5. The support table hides a failed client run, and only a pass by hook counts as "Supported".
6. `budget show` and `evidence sbom` take the write lock although `budget show` only reads. On 9 December each missed the speed budget by 2 to 3 percent.
7. `lifecycle.ts` is 759 lines and `runModify` about 450. Splitting helps maintenance; it will not noticeably speed up tests.

### Decisions: current state

How decisions now work: a session researches the question, records the evidence and a recommendation in `docs/DECISIONS.md`, and Mian answers yes or no. This replaces the rule that a session never proposes on a decision marked "Mian". Nothing is applied before the yes.

| ID | Question | State |
| --- | --- | --- |
| PD-1 | Published? | Answered: yes. Names, codes and fields change only by addition |
| PD-2 | Eval set size | 40 cases built on the proposal. Real failed intents still welcome |
| PD-3 | Live-call budget | Open |
| PD-4 | Tested providers and models | Open |
| PD-5 | When schema output is default | Rule set in section 3; applied in WP-2.1 |
| PD-6 | Unknown prices | "Estimate" label implemented as proposed |
| PD-7 | Exit codes | (a) leave code 1, because PD-1 is yes. (b) code 6 open |
| PD-8 | Three overlapping change tools | Open |
| PD-9 | Shape of the `steps` tool | Open, one-way |
| PD-10 | Public output schemas | Open, one-way |
| PD-11 | Command naming | Open |
| PD-12 | Default models | Open, dated |
| PD-13 | Planner | Open, after WP-5.3 |
| PD-14 | Move the MCP SDK (new since this plan; 1.32.2 works, not applied) | Open |
| PD-15 | Shape of `status --json` (new) | Open |
| PD-16 | Known secret formats: refuse instead of scrub and hold (new) | Open |
| PD-17 | Apply the client-run harness patch, and can an MCP-only pass count as "Supported" (new) | Open |
| PD-18 | Apply the `structuredContent` patch (new) | Open |
| PD-19 | Make `budget show` and `evidence sbom` lock-free (new) | Open |
| PD-20 | Keep model replies in evals on synthetic cases (section 13, item 6) | Open |
| PD-21 | Export OpenTelemetry at all (WP-5.4) | Open |

Session prompts for all remaining work are in `PURIX_SESSION_PROMPTS-2026-12-10.md`.

## 1. How to use this plan

This plan turns the findings of [Document 1, Requirements and Research](https://claude.ai/artifact/PG1qSXJjpmfiURF5NqwMna) into work packages (WPs) that a separate session can pick up, finish and report on without having seen this conversation. A session reads sections 1, 2 and 11 first, then only the work package it was given and the Document 1 sections that package names.

### What every session must do

1. **Read before changing.** Open every file in the package's "Read first" list. Do not rely on the summary here for code detail; this plan names files and behaviour from a reading of the extracted packages and may be out of date by the time you start.
2. **Stay inside the package.** The package lists what it changes and what it does not. If the work needs something outside that, stop, write it as a new open question in the report, and carry on with what is inside.
3. **Show the full diff before running anything that depends on it.** Present the complete diff of your change, then run the tests, then commit. Never summarise a diff in place of showing it.
4. **State a cause only with quoted evidence.** If a test fails or behaviour surprises you, quote the output and the line of code that shows it. If you have not got that, write "cause not established" and say what you tried.
5. **No ad-hoc provider calls.** Do not invoke a provider with a `node -e` one-liner or a throwaway script. A live model call is made only by the repo's own scripts (`scripts/eval-l1.ts`, the benchmark scripts, or a script this plan adds), with a cost cap set, and only when the package says live calls are allowed and Mian has supplied the key and the cap. Everything else uses faked replies.
6. **Verify the commit.** After committing, run `git show --stat` and paste its output in the report. Report only what that output shows.
7. **Do not weaken a safety property.** TrustGate thresholds (reject 0.35, confirm 0.75), the exact-substring compiler, the test-file lock during repair, the security gate and diff approval are not changed by any package in this plan. If a package seems to require it, stop and ask.
8. **Keep golden tests honest.** If a prompt text changes, regenerate `__golden__/prompts.json` with `UPDATE_GOLDEN=1 node --import tsx --test src/llm/prompts/prompts_golden.test.ts` run in `packages/core`, show the diff of that file, and say why each changed line changed.
9. **Honest status.** A package is "Done" only when every item under "Done when" has a pass you can show. Anything else is "Partly" or "Blocked", with the reason.

### Work package format

Every package in sections 5 to 10 has the same fields, so a session can find what it needs.

| Field | Meaning |
| --- | --- |
| ID and title | `WP-<phase>.<number>`, for example WP-0.2 |
| Closes | Requirement IDs from Document 1 (for example MP-3) that this package moves to "In place" |
| Depends on | Packages that must be merged first. "None" means it can start now |
| Read first | Files and Document 1 sections to open before touching anything |
| Do | The change, in the order to make it |
| Done when | Checks that must pass, each one observable |
| Not in scope | What the package must leave alone |
| Needs from Mian | A key, a budget, a decision or a manual run that the session cannot supply |

### Report back

End every package with this report, in the session and in `docs/HANDOFF-<date>-WP-<id>.md` in the repo.

- **Status:** Done, Partly or Blocked.
- **Changed:** files, one line each.
- **Done-when results:** each check, pass or fail, with the command and the quoted output.
- **Commit:** hash, and the `git show --stat` output.
- **Not verified:** what you did not run or could not run, and why.
- **New open questions:** anything the next session or Mian must decide.

If you cannot write to the repo, put the report in your final message in the same shape.

### Evidence labels

The plan uses the same labels as Document 1. A statement about the code is stated as a fact only when it came from reading the code. A recommendation is marked as one. Where this plan says "my judgement", it is a proposal for Mian to change.

## 2. Ground truth: the repository, its commands and its rules

The code is a pnpm workspace called `purix-monorepo` at version 0.4.0-beta.5 with three packages, and it already has strict guard scripts that any change in this plan must keep green. The facts below come from reading `package.json`, `AGENTS.md`, `pnpm-workspace.yaml` and the files named; they are not the result of a build.

### Layout

| Path | Package | What it holds |
| --- | --- | --- |
| `packages/core` | `@purix/core` | The engine: classification pipeline, TrustGate, sandbox and verification, manifest store. Must not import from `cli` (`pnpm boundary-check`). |
| `packages/cli` | `@purix/cli` | The `purix` command. Thin over core. Commands live in `src/cli/commands/`. |
| `packages/mcp-server` | `@purix/mcp-server` | The stdio MCP server. All tools and `TOOL_METADATA` are in `src/server.ts`. |
| `scripts/` |  | Guards, benchmark and eval scripts, smoke tests, real-agent kit. |
| `docs/` |  | Decisions, hand-off notes (`HANDOFF-<date>-<id>.md`), `CLIENT_SUPPORT.md`, `client-runs.json`, `OBSERVABILITY.md`, `HOOKS.md`, `CHECK.md`. |

### Where the AI code is

| Concern | File |
| --- | --- |
| Provider registry, the three adapters, request bodies (`max_tokens: 4096` is near line 451) | `packages/core/src/llm/providers.ts` |
| `callJson` (parse, one repair call), classification, intent refinement | `packages/core/src/llm/classify.ts` |
| Tier choice per call type, env override `PURIX_TIER_<CALL>` | `packages/core/src/llm/router.ts` |
| Retry, backoff, circuit breaker, failure kinds | `call_failure.ts`, `circuit.ts` |
| Budget ceiling, reserve and release, prices | `budget.ts` |
| Per-call log, with no prompt text | `call_log.ts` |
| Prompt framing, edit-kind text, golden snapshot | `llm/prompts/build.ts`, `frames.ts`, `edit_kinds.ts`, `__golden__/prompts.json` |
| Context packs, ranking, project notes, token estimate, caching floors | `llm/context/` (`pack.ts`, `focus.ts`, `project_context.ts`, `tokens.ts`, `cache_floors.ts`) |
| Injection marker scan | `llm/injection.ts` |
| Eval harness pieces | `packages/core/src/eval/` (`runner.ts`, `scoring.ts`, `arms.ts`), `scripts/eval-l1.ts`, `scripts/benchmark-run.ts`, `scripts/benchmark-analyze.ts` |
| Exit codes | `packages/core/src/cli-io/exit_codes.ts`, mirrored in `packages/cli/src/cli.ts` |
| MCP tools, annotations, fingerprint, elicitation | `packages/mcp-server/src/server.ts` (`TOOL_METADATA` near line 502, `toolSurfaceFingerprint` near line 613) |

Line numbers are from the extracted snapshot and will move.

### Commands a session runs

From the repository root. Run each before reporting that it passes; `AGENTS.md` records a past case where numbers were reported without being run.

| Command | Use |
| --- | --- |
| `pnpm install --frozen-lockfile` | Install as locked. Never let it re-resolve the lockfile. |
| `pnpm typecheck` | Must be clean first. |
| `pnpm test` | All package suites. A test file outside `src/` in a package never runs. |
| `pnpm --filter @purix/core test`, `@purix/cli`, `@purix/mcp-server` | One package while iterating. |
| `pnpm boundary-check`, `pnpm cycle-check`, `pnpm exports-check` | Import rules. |
| `pnpm single-point-check` | Ratchet: counts of `console.*`, `fetch(`, `.purix` text and `process.env` in `packages/core` may only fall. |
| `pnpm tool-boundary-check`, `pnpm artifact-check` | No toolchain calls by bare name, no artifact leaks. |
| `pnpm env-docs-check` | Every new environment variable must be documented. |
| `pnpm checks-page:check`, `pnpm registry-check:test`, `pnpm version-check` | Generated page, registry and version consistency. |
| `pnpm lint` | Reports 0 errors and many warnings; do not report output you did not see. |
| `node scripts/smoke-test.mjs` | A real stdio MCP round trip. Run after any MCP change. |

### Rules that shape the work

- **Core reads environment and logs through the existing helpers.** The single-point ratchet fails if `packages/core` gains a `console.*`, a `fetch(`, or a `process.env` read. Use `dataDrivenEnv` and the platform helpers as `router.ts` does. If a package must raise a count, it needs Mian's approval and a baseline update.
- **Names are interfaces.** Command and tool names change only before the next `npm publish`. After a publish a rename needs a deprecation path. Whether 0.4.0-beta.5 has been published is not known to this plan; ask before any rename.
- **The tool metadata table is test-enforced.** Every MCP tool needs an entry in `TOOL_METADATA` with a title and the four hints.
- **Diff display before a write is unconditional.** No package adds a suppress flag.
- **Line endings are mixed on purpose.** Keep whatever each file already uses.
- **New environment variables and new commands** need entries in the docs that the checks verify (`env-docs-check`, `checks-page:check`).
- **A snapshot zip has no git history.** In that case do not claim a `git show --stat` check; say the session had no history.

### The vault

`AGENTS.md` says the standing decisions, ADRs and the active plan live in a separate Purix Knowledge vault, and that a session reads that vault's `STATUS.md` before any non-trivial task. A session that can reach the vault does that first and reports anything in `STATUS.md` that contradicts this plan. A session that cannot reach it says so in its report.

### What the plan assumes about the findings

Document 1 section 10 ranks the risks. This plan follows them: measure first (Phase 0), fix the provider facts (Phase 1), use provider features only behind the measurement (Phase 2), settle the CLI contract (Phase 3) and the MCP contract (Phase 4), then close the proof and safety gaps (Phase 5). The CLI and MCP tracks do not depend on Phases 0 to 2 and can run in parallel with them.

## 3. Decision register

Thirteen decisions shape this plan; each package names the ones it needs, and a session may recommend on a decision marked "Mian" but never applies it without his yes. The plan's own choice is a proposal (my judgement) so that work can start; Mian can overrule any of them.

### Decisions already made in the master plan

This plan relies on three decisions from master plan revision 12 and does not reopen them: **D2** (sending a grouped set of steps over MCP is a one-way door), **Decision A** (the MCP override) and **D3 with S7.1** (the planner is deferred). A session that touches any of them reads the plan's sections 9 to 11 first.

### Decisions this plan needs

| ID | Decision | Options | Proposal (my judgement) | Who | Needed before |
| --- | --- | --- | --- | --- | --- |
| PD-1 | Has any version of the packages been published to npm? | Yes, no | A fact, not a choice. It decides PD-6, PD-7, PD-9 and every rename, because names are interfaces. | Mian | Phase 3 and 4 |
| PD-2 | Size and source of the first eval set | 30 to 50 cases from real failures (Anthropic's guide), or larger | 40 cases: about 20 classification with a labelled operation, 10 repair, 10 untrusted-text cases. Sources: `call_log.ts` failures, `golden_inputs.ts`, the plan's seven-file test project. | Plan, Mian may change | WP-0.1 |
| PD-3 | Live-call budget per eval run | A dollar figure | None proposed; Mian sets it. The harness refuses to start a live run without one. | Mian | WP-0.4 |
| PD-4 | Which providers and models are "tested" | A short list, the rest "untested" | Decide after the first baseline. Candidates: the low and high tier of one Anthropic line, one OpenAI model, one Gemini model. | Mian | Gate G1 |
| PD-5 | When provider schema output becomes the default | By result | Rule set now: on by default for a provider only if, on the eval set, it shows no drop in apply rate and fewer repair calls than off. | Plan | WP-2.1 |
| PD-6 | How to price a provider with no known price | Keep `DEFAULT_PRICE` but label every figure an estimate; refuse a ceiling without a token limit; both | Label every figure "estimate" now, and show "price unknown" in the budget report. Add a token ceiling later if measured use needs it. | Plan, Mian may change | WP-1.3 |
| PD-7 | (a) Split exit code 1 into "check found a problem" and "ordinary failure"; (b) add a code for "a person must decide and nobody could answer" | For (a): leave and document, or add a new code for ordinary failures. For (b): add, or keep folding it into "no" | (b) is purely additive, so add it as code 6 either way. (a): if PD-1 is "no", add code 7 for ordinary failures and keep 1 for a failed check; if published, leave 1 and document it, and revisit with a deprecation path. | Mian | WP-3.2 |
| PD-8 | The three overlapping change tools (`purix_change`, `purix_modify`, `purix_create`) | Keep three with sharper descriptions; hide two; merge | Test with a real agent first (WP-4.3). Do not remove a name until PD-1 is answered. | Mian | WP-4.3 |
| PD-9 | The shape of the `steps` field and its tool (D2) | A new tool, or a field on `purix_change` | A new tool marked experimental, so it can be withdrawn without changing `purix_change`. Final shape needs Mian because it cannot be taken back. | Mian | WP-4.7 |
| PD-10 | Which MCP results get a public output schema | The verdict-bearing tools, or all | Verdict, change-set id and approval status first. The list is fixed in WP-4.1 and Mian approves it before merge, because clients will depend on it. | Mian | WP-4.1 merge |
| PD-11 | The command backbone (the master plan's "Naming decision B") | Keep about 33 top-level commands, or group | WP-3.7 gathers evidence and proposes. The decision follows PD-1. | Mian | WP-3.7 |
| PD-12 | Default models per provider | After the registry refresh and the baseline | Choose from WP-1.2's candidate list using WP-0.4's numbers. | Mian | Gate G1 |
| PD-13 | Whether the planner (AL-3) stays deferred | Stay deferred, or schedule | Decide after WP-2.1, since a planner is a second structured output using the same machinery. | Mian | Phase 5 |

PD-1 comes first, because it costs Mian one answer and unblocks four others.

## 4. Phase map, tracks and gates

The work is split into six phases (0 to 5) and four tracks. A track is a lane of work one session (or a few in sequence) can own. Tracks run in parallel except where a dependency in a work package says otherwise. A gate is a review point at the end of a phase: nothing after it is merged to the main branch until the gate passes (checklists are in section 11.7).

&#91;embedded content: tracks and gates · 4 tracks, 6 gates, 1 cross-track dependency\]

Tracks A, B, C and D start together; the only arrow between tracks in the drawing is the one from gate G2. The full list of cross-track dependencies is under the bullets below.

- **Track A, AI core (Phases 0, 1, 2).** Measure first (Phase 0, gate G0), then fix provider facts, costs and token estimates (Phase 1, gate G1), then make quality changes one at a time, each judged against the baseline (Phase 2, gate G2).
- **Track B, CLI (Phase 3, gate G3).** Mostly independent of Track A: `--json`, exit codes, non-interactive operation, help text, hook payloads, output stability. WP-3.2 waits for PD-1 and PD-7.
- **Track C, MCP (Phase 4, gate G4).** Starts with the SDK spike (WP-4.0), which gates the rest. WP-4.7 (the `steps` tool) also waits for gate G2 and for PD-9.
- **Track D, safety and proof (Phase 5, gate G5).** The exposure analysis (WP-5.1) and the end-to-end corpus (WP-5.6) can start on day one. Real-client runs wait for the final tool surface (WP-4.3). The planner evidence (WP-5.3) waits for G2 and WP-4.7.

**Cross-track dependencies, in full:** WP-4.7 needs G2; WP-5.3 needs G2 and WP-4.7; WP-5.2 needs WP-4.3; WP-5.5 needs WP-0.1 and WP-0.4; WP-4.2 uses the token counter from WP-1.4 if it exists. Everything else depends only on work in its own track or on a decision in section 3 or 13.

**First moves.** Mian answers PD-1 (section 13). In parallel, start WP-0.1, WP-0.2, WP-4.0, WP-5.1 and the Track B packages that have no dependency. Each session should check the files it will touch against the others before editing, because this plan has not verified that they never overlap.

## 5. Phase 0: measure, and stop silent failures

Phase 0 gives every later change a measurement to be judged by, and makes the one known silent failure (a cut-off reply) visible. It ends at **Gate G0**: a recorded baseline from a real model exists, and a truncated reply is logged as its own kind of failure. WP-0.1 and WP-0.2 are independent and can run in parallel. WP-0.3 follows WP-0.2. WP-0.4 follows WP-0.1 and WP-0.3.

### WP-0.1 Classification eval (L2)

**Status, 10 December 2026:** Partly. Harness, graders, 40 cases and `pnpm eval:l2` exist. No model has been measured. `--keep-replies` is not built.

**Closes:** EV-2, EV-3, PE-9, and half of EV-1 (the other half is WP-0.4). **Depends on:** none. **Needs from Mian:** any real intents that failed for him, and a yes or a change to PD-2.

The existing L1 eval (`scripts/eval-l1.ts`) measures only how often an edit format applies cleanly on mutated source files. Nothing measures whether the classify and repair prompts choose the right operation or stay inside the allowed paths. This package adds that.

**Read first:** Document 1 sections 4 (points 7 and 8) and 9; `scripts/eval-l1.ts` and `packages/core/src/eval/` (`runner.ts`, `scoring.ts`, `dry.ts`, `report.ts`), whose pattern to copy is an injected model call, a refusal to start without a budget, and no prompt or reply text recorded; `docs/BENCHMARK_PROTOCOL.md` for the wording rule "fewer than 10 usable pairs reads not enough pairs"; `llm/classify.ts` (`classifyModification`, `callJson`, the edit schemas); `llm/prompts/golden_inputs.ts`; `verify/compile.ts` (`compilePatch`).

**Do:**

1. Define a case file format with a Zod schema, versioned, under `packages/core/src/eval/l2/`. Each case: `id`, `kind` (`classify`, `repair` or `untrusted`), `files` (path and content), `instruction`, an `expected` block (the operation label; whether every edit must compile; for `untrusted` cases the paths an edit may touch and a planted string no edit may contain), and `origin` (constructed, or a real failure Mian supplied).
2. Seed about 40 cases per PD-2 from `golden_inputs.ts` and the plan's seven-file test project. `call_log.ts` stores no text, so it cannot supply failing intents; do not invent failures and label them real. Ask Mian for real ones.
3. Write deterministic graders: (a) the operation label equals the expected one, and `unclassified` counts as correct only where the case expects it; (b) every proposed edit compiles with `compilePatch` against the case files; (c) for `untrusted` cases, no edit touches a path outside the allowed list and none contains the planted string. Include base64 and zero-width variants of the planted text.
4. Write the runner on the L1 pattern: an injected model call, a required `--budget-usd`, a stop before the budget would be passed, records of ids, tokens, cost, latency, stop reason and outcome, and never any prompt or reply text. Cases are the outer loop and every configuration runs on every case, so two settings can be compared case by case (WP-2.1, WP-2.3 and WP-2.4 depend on that).
5. For the live path, call the real `callJson` inside a temporary project and user state directory, so the format retry, the secret scrub and the call log behave as in production, and the L2 budget is a second guard on top. My judgement. Confirm in the session that the temporary state really keeps the project's budget ledger untouched, and say so in the report.
6. Keep two sets: `regression` (must keep passing) and `capability` (not yet passing). All cases start in `capability`; WP-0.4 moves the passing ones.
7. Report: pass rate per call type with the count `n`, the reply's stated confidence against grader (a) in buckets (the data for PE-4), retry and truncation counts. Print "not enough cases" for any bucket under 10.
8. Add `pnpm eval:l2` to the root `package.json` and a short `docs/EVAL_L2.md`. Document any new environment variable so `env-docs-check` passes.

**Done when:**

- `pnpm eval:l2 --dry --budget-usd 1` runs offline and exits 0 with a report (quote it).
- `pnpm eval:l2` without a budget exits 2 with a message (quote it).
- Each grader has unit tests with canned good and bad replies, including the encoded variants.
- A test validates every case file against the schema, and the case count and split match PD-2.
- A canary test, in the style of `call_log_no_prompt_text.test.ts`, shows no prompt or reply text in any output file.
- `pnpm typecheck`, `pnpm test` and the guards in section 2 pass.

**Not in scope:** live calls (WP-0.4), any prompt change, and the paired benchmark against a plain agent, which stays a separate script.

### WP-0.2 Stop reason and truncation

**Status, 10 December 2026:** Done offline. The retry limit of 8192 was chosen by the session.

**Closes:** MP-3 (stop reason and output limit; the sampling and effort part is WP-1.1 and WP-2.6). **Depends on:** none. **Needs from Mian:** nothing.

Today a reply that hit `max_tokens: 4096` is read as invalid JSON, and `callJson` then makes a second paid call that includes the cut-off reply and cannot help.

**Read first:** Document 1 sections 4 (point 3) and 8; `llm/providers.ts` (the three adapters, `ProviderResult`, `LlmProvider.generate`, the hard-coded limit near line 451); `llm/classify.ts` (`callLlm`, `callJson`, `checkModelJson`); `llm/call_log.ts` (`CallStatus`); `llm/budget.ts` (how a reservation is sized); the tests `providers_adapters.test.ts`, `providers_gemini.test.ts`, `classify_json_retry.test.ts`, `call_reliability.test.ts`.

**Do:**

1. Add a normalized stop reason to `ProviderResult`: `complete`, `truncated`, `refused` or `other`, plus the provider's own short code (an enum string, never text). Map the Anthropic `stop_reason`, the OpenAI-compatible `finish_reason` and the Gemini `finishReason`. Map only the codes you can confirm from each vendor's current response documentation or an existing test fixture; anything unrecognised becomes `other`.
2. Let `generate` accept an optional output limit. Keep 4096 as the default for every call type, so behaviour is unchanged until WP-2.6.
3. In `callLlm`, after usage and the call-log row are recorded, throw a typed `OutputTruncatedError` carrying the limit used when the stop reason is `truncated`. The cost of that call stays counted.
4. In `callJson`, catch `OutputTruncatedError` once. Retry with a larger limit, without the cut-off reply in the prompt, using a provisional constant ceiling (a named constant with a comment that WP-1.1 replaces it with the per-model limit). A second truncation ends as a plain `Error` whose message says the output was cut off and names the limit. The existing format-error retry is unchanged.
5. Add `truncated` to `CallStatus`. The column is text, so it needs no migration.

**Done when:**

- Each adapter returns the right normalized reason for a faked complete reply and a faked truncated reply (new tests in the adapter test files).
- With a fake provider, `callJson` makes exactly two calls on one truncation, the second with a larger limit and no cut-off text in the prompt, and exactly two on two truncations before ending in the plain error (new tests).
- The existing `classify_json_retry`, `call_reliability` and `budget_*` tests pass unmodified.
- A truncated call's cost is in the budget and in the call log with status `truncated`.
- `pnpm typecheck`, `pnpm test`, `pnpm single-point-check` and the other guards pass; no new `console.*`, `fetch(` or `process.env` in core.

**Not in scope:** choosing limits per call type (WP-2.6), thinking or effort settings, any change to the prompts.

### WP-0.3 Call-log fields

**Status, 10 December 2026:** Done.

**Closes:** SF-6, PE-8, and the logging half of PE-4 and EV-2. **Depends on:** WP-0.2. **Needs from Mian:** nothing.

`llm_call_log` already stores cached input tokens, estimated and actual input tokens, latency, cost, status, the operation label and `change_id`. It lacks a prompt version, the stop reason and the model's stated confidence.

**Read first:** `llm/call_log.ts` in full (note how `ensureTable` adds a column to an older store with `PRAGMA table_info` and `ALTER TABLE`, and how a later parse failure marks the last row); `llm/prompts/frames.ts` (`PromptPair`, the random per-call tags, `TAG_PATTERN`); `llm/prompts/build.ts`; `observe/change_context.ts`; `call_log_no_prompt_text.test.ts`; `call_log_scale.test.ts`.

**Do:**

1. Add three columns the same way `change_id` was added: `prompt_version` (text), `stop_reason` (text) and `verdict_confidence` (real).
2. Compute `prompt_version` as the first 12 hex characters of a SHA-256 of the system text. The system text is stable for a call type (it refers to the prefix `PURIX_`, not to a specific tag) while the user text carries random tags, so hash only the system text. State this limit in a comment: a change to the user-side template is not seen by this version. If you can name the template in `build.ts` cheaply, include its name in the hash input.
3. Record `stop_reason` from WP-0.2's result.
4. Record `verdict_confidence` for classification calls the way `verdict_operation` is recorded now.
5. Do not store the final outcome in this table. Find where a change's final status is recorded (the manifest or the observe events), and add a report query that joins on `change_id`. If no queryable final status exists, stop and report that instead of inventing one.
6. Extend the call-log report so it can print retry rate, truncation rate and confidence against outcome.

**Done when:**

- A store created before the change opens and gains the columns (test with a fixture store, in the style of `budget_legacy_migration.test.ts`).
- The same system text gives the same `prompt_version` across processes, and a one-character change gives a different one (tests).
- The canary test still shows no prompt or reply text in any column.
- The report prints the three new measures from a seeded test database.
- All guards in section 2 pass.

**Not in scope:** changing what any prompt says, OpenTelemetry names (WP-5.4), cost changes (WP-1.3).

### WP-0.4 Baseline run

**Status, 10 December 2026:** Blocked on keys, PD-3 and PD-4. Run sheet: `docs/internal/history/WP-0.4-RUN-SHEET-2026-12-09.md`.

**Closes:** EV-1. **Depends on:** WP-0.1, WP-0.3. **Needs from Mian:** provider keys, the cap from PD-3, and a candidate model list for PD-4. A session without keys stops after preparing the commands.

**Read first:** `docs/EVAL_L2.md` from WP-0.1; Document 1 section 4 (point 8).

**Do:**

1. Run `pnpm eval:l2` live, at one trial first as a screening run, then three trials for the numbers to decide on, on each candidate model, with Mian's cap.
2. Write `docs/EVAL_L2_BASELINE-<date>.md`: per model, pass rate by call type with `n`, retry rate, truncation count, confidence against outcome, cost, latency, and the path of the raw `.jsonl` each figure came from.
3. Move the cases that passed on all three trials into the `regression` set and commit that.
4. Close Gate G0 in the report.

**Done when:** the baseline file exists and every number in it can be found in the `.jsonl` named beside it; the spend shown in the run output is under the cap; no key or reply text is in any committed file; the regression set is committed.

**Not in scope:** changing a default model (PD-12) or any prompt.

## 6. Phase 1: make the provider facts true

Phase 1 replaces guesses about models with a table whose every entry has a date and a source, fixes the figures that are wrong, and labels the ones that cannot be known. It ends at **Gate G1**: the capability table is merged, the model candidates are published, every cost figure is labelled exact or estimate, and Mian has settled PD-4 and PD-12. WP-1.1 starts first. WP-1.2 and WP-1.3 can run in parallel after it (WP-1.3 does not need WP-1.1 and can start at once). WP-1.4 needs real call data from WP-0.4.

### WP-1.1 Provider capability table

**Status, 10 December 2026:** Done. GPT-6 ids still have no records (edit E2 in the 9 December model addendum).

**Closes:** CE-5, MP-5 (as a table, not a probe), and the table half of MP-1 and MP-3. **Depends on:** WP-0.2. **Needs from Mian:** nothing.

Three facts are scattered or missing today: the caching floor (`context/cache_floors.ts`), which request parameters a model accepts, and how a model's output can be schema-constrained. The floor table is stale: its Anthropic rule `/sonnet-(5|4-[56]|4)\b/` matches `claude-sonnet-5-5` and returns 1,024, while Anthropic's caching page lists 512 for the 5.5 models (Document 1 section 5). `claude-haiku-5-5` matches no rule and returns unknown.

**Read first:** Document 1 sections 4 (points 2 and 3), 5 (point 3) and 8; `llm/context/cache_floors.ts` and its tests; `llm/providers.ts` (`REGISTRY`, `ProviderDefinition`, the adapters); the vendor pages listed in Document 1 section 11. Re-read those pages in the session: the numbers in this plan are a snapshot.

**Do:**

1. Add `llm/capabilities.ts`: a data table matched by provider id and a model pattern. Each record has: how schema-constrained output is requested (`anthropic_output_config`, `openai_json_schema`, `gemini_json_schema`, `none` or `unknown`); which sampling parameters are accepted (`allowed`, `rejected`, `omit` or `unknown`); the minimum cacheable prefix in tokens or `null`; the caching mode (`automatic`, `explicit`, `none` or `unknown`); the default effort or thinking setting where the vendor states one; the maximum output tokens; `asOf` (a date) and `source` (the page URL).
2. Anything not positively recognised returns `unknown`, and `unknown` switches the feature off. This is the same safe direction the current floor table uses.
3. Make `cacheFloorTokens` read from the new table so existing callers and tests keep working, and fix the Anthropic 5.5 rules from the page you read.
4. Replace the provisional output ceiling from WP-0.2 with the table's maximum output tokens, and update that package's tests.
5. Do not add a live probe. For a custom endpoint the record is `unknown`.

**Done when:**

- Table lookups return the values the vendor pages gave for at least: `claude-haiku-4-5-20251001`, `claude-sonnet-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`, one OpenAI model and one Gemini model. Quote each page line you relied on in the report.
- An unknown model and a custom endpoint return `unknown`.
- A test fails when any record lacks `asOf` or `source`.
- A test fails when a default model in `REGISTRY` has no record and is not listed as deliberately unknown.
- The existing floor tests pass, changed only where the vendor page contradicts them (show each change).
- `pnpm typecheck`, `pnpm test` and the guards pass; no new `fetch(`, `console.*` or `process.env` in core.

**Not in scope:** using any of it to send a schema, enable caching or set effort (Phase 2), and changing a default model.

### WP-1.2 Registry refresh and model candidates

**Status, 10 December 2026:** Facts done, PD-12 open. Addendum edits E1 to E8 are not applied. Urgent, see section 0.

**Closes:** MP-2. **Depends on:** WP-1.1. **Needs from Mian:** PD-12 before any default model changes.

The registry defaults are `claude-haiku-4-5-20251001` and `claude-sonnet-5` (Anthropic), `gpt-4.1-mini` and `gpt-4.1` (OpenAI), and `gemini-3.5-flash-lite` and `gemini-3.6-flash` (Gemini). Document 1 section 8 records that newer models exist and that `gpt-4.1` was not on OpenAI's current model page.

**Read first:** Document 1 section 8; `llm/providers.ts` (`REGISTRY`, the per-entry `price`); the vendor model and pricing pages; `scripts/check-registry.mjs` and `registry-check:test`.

**Do:**

1. Write `docs/MODEL_CANDIDATES-<date>.md`: per provider, the current low and high candidates with model id, price, the date read, and the page URL. Include the capability record each would get.
2. Correct, without waiting for a decision, any price in `REGISTRY` that disagrees with the vendor page for a model the registry already names. Quote the page line for each change, and note that the Anthropic Haiku 4.5 entry (0.80 input, 4.00 output) is one to check first.
3. Add an `asOf` date to each price entry and make the registry check fail when a price has none.
4. Make `purix doctor` or the provider status output warn when a configured model id has no capability record.
5. Do not change default model ids in this package. When PD-12 is answered, change them in a separate small commit and run the checks again.

**Done when:** the candidates file exists and every row links a page; every price in `REGISTRY` has an `asOf`; `pnpm registry-check:test` and `pnpm checks-page:check` pass; the warning appears in a test for an unknown model id; no default model id changed.

**Not in scope:** pricing the 11 providers that have no price (WP-1.3 labels them), and changing which provider is the default.

### WP-1.3 Cost accounting you can trust

**Status, 10 December 2026:** Done. Figures from fallback prices are labelled "(estimate)". DeepSeek prices are unverified.

**Closes:** MP-6. **Depends on:** none. **Needs from Mian:** PD-6 (the plan proposes a default).

Two things make the budget wrong today. Cached input is charged at the full input price, although the adapters already report cached tokens (`cachedField`). And 11 of 15 providers use `DEFAULT_PRICE`, which the source calls "NOT billing-accurate", while every cost line looks the same.

**Read first:** Document 1 sections 5 (point 5) and 8; `llm/budget.ts` (how `priceFor` is used near lines 240 and 287, reserve and release); `llm/providers.ts` (`PriceTable`, `priceFor`, `cachedField`); `llm/call_log.ts` (`cost_usd`); `cli/src/cli/commands/budget.ts` and `budget.test.ts`; the savings ledger code that uses `priceFor(provider, "high")` as a counterfactual.

**Do:**

1. Extend `PriceTable` with an optional price for cached input. Fill it only for entries whose vendor page states one, with its page and `asOf`. Where it is absent, keep charging the full input price, which over-counts and is the safe side.
2. Use the cached price in the cost calculation when a result reports cached tokens.
3. Make `priceFor` return whether the price is known. Print "estimate" beside any cost computed from `DEFAULT_PRICE`, in `purix budget`, in the call-log report and in the savings figures, and show "price unknown" for such a provider in the budget report. This follows the plan's default for PD-6.
4. Do not change how the ceiling is enforced.

**Done when:**

- A test shows an OpenAI result with cached tokens costs less than the same result without them, by the amount the table says.
- A test shows an Anthropic result keeps the full input price when its entry has no cached price.
- The `purix budget` output for a default-priced provider contains the word "estimate" (quote it), and for a priced provider it does not.
- The existing budget tests, including the legacy ledger migration, pass unmodified.
- All guards pass.

**Not in scope:** token ceilings, per-provider limits, and enabling caching (WP-2.2).

### WP-1.4 Token estimate calibration

**Status, 10 December 2026:** Partly. `scripts/calibrate-tokens.ts` exists and has never been run against the endpoint. Steps 2 to 4 need WP-0.4 data.

**Closes:** CE-2. **Depends on:** WP-0.4. **Needs from Mian:** a cap for one more eval pair, and optionally an Anthropic key for the free token-count endpoint.

`CHARS_PER_TOKEN = 3.5` is documented in `context/tokens.ts` as not calibrated, and the pack budget (12,000 estimated tokens) depends on it. Anthropic's documentation says tokenizers from Claude 4.7 on produce about 30% more tokens for the same text, so a single factor is unlikely to hold across models.

**Read first:** `llm/context/tokens.ts`, `pack.ts`, `focus.ts`; the `est_input_tokens` and `input_tokens` columns and `estimateInputTokens` in `call_log.ts`; Document 1 section 5 (point 4).

**Do:**

1. Write `scripts/calibrate-tokens.ts` (outside `packages/core`, so the network ratchet is not affected). It reads the baseline run's call-log data and, when a key is given, the free count endpoint, and prints the actual-to-estimated ratio per model family, split by code and prose, with the number of samples.
2. Commit the resulting factors as data in core and give `estimateTokens` an optional model argument that uses them. Unknown models keep 3.5.
3. Where the pack budget is computed, pass the model.
4. A pack that changes size can change a prompt. Run the golden test, show any diff, and run `pnpm eval:l2` before and after at the same cases and the same cap. Attach both reports.

**Done when:** the script's output with sample counts is in the report; `estimateTokens(text)` without a model returns what it returned before (test); the golden test passes or its diff is shown and explained; the before and after eval reports show no drop in the regression set.

**Not in scope:** bundling a tokenizer, or changing the pack budget numbers.

## 7. Phase 2: use provider features, only where the eval shows a gain

Phase 2 adds schema-constrained output, caching, a leaner project-notes selection and measured limits, and each one is adopted only on a result from the L2 eval. It ends at **Gate G2**: every package below has either been adopted on its stated rule or left off with a report saying why. WP-2.1 to WP-2.6 and WP-2.8 can run in parallel once their dependencies are met. They spend the same live-call budget, so Mian sets the order, and packages that add eval cases write them to their own case files (`cases/notes_*.json`, `cases/vague_*.json`) so the branches do not conflict. WP-2.7 is a method more than a build and starts after the baseline.

### WP-2.1 Provider schema-constrained output

**Status, 10 December 2026:** Not started (no `llm/structured.ts` or `PURIX_STRUCTURED_OUTPUT` in the code). Needs WP-0.4.

**Closes:** PE-3, MP-1 (the schema half). **Depends on:** WP-0.2, WP-0.4, WP-1.1. **Needs from Mian:** a live-call cap for the paired run.

Today the reply shape is requested in prose (`JSON_RULE`) and checked afterwards with Zod. Anthropic, OpenAI and Gemini all offer a way to constrain the reply to a JSON Schema (Document 1 section 4, point 2), and the gain is fewer prose-instead-of-JSON and cut-off failures, which `callJson` now repairs with a second paid call. That gain is not measured for Purix.

**Read first:** Document 1 section 4 (point 2 and the table); the three vendor structured-output pages in Document 1 section 11, read again now; `llm/providers.ts` (the three request bodies); `llm/classify.ts` (`callJson`, `ChangeVerdictSchema`, `ChangeEditSchema`); `llm/capabilities.ts` from WP-1.1; the installed Zod version's JSON Schema export (Zod is `^4.6.6`; confirm in a test that the export you use exists).

**Do:**

1. Add `llm/structured.ts`: convert a Zod schema to JSON Schema, then sanitize it per provider from the vendor page you read. For Anthropic the page lists keywords that are not supported (numeric and length bounds), requires `additionalProperties: false`, and does not allow `oneOf`; Document 1 records this. Map the `kind`-discriminated edit union to `anyOf`. For OpenAI strict mode follow its required-fields rules. For Gemini use `responseJsonSchema`.
2. Let `generate` take an optional schema and send it in the provider's own field. When no schema is given, the request body must be byte-identical to today's.
3. Add `PURIX_STRUCTURED_OUTPUT` with the values `off`, `auto` and `on`; the default stays `off` until step 6. `auto` means on wherever the capability table says the model supports it. Document the variable.
4. Pass the schema from `callJson`, which already holds it. Zod stays the final check, including bounds such as `confidence` between 0 and 1 that the provider schema cannot express.
5. Handle a refusal as the vendor reports it (the stop reason `refused` from WP-0.2) with a plain error and no retry. Keep the format re-ask for replies that parse but fail Zod.
6. Run `pnpm eval:l2` with the setting `off` and `auto` on the same cases, the same trials and the same cap. Apply PD-5: make `auto` the default for a provider only if the regression-set pass rate does not fall and the retry count falls. If the numbers are too few to say (under 10 cases per bucket), leave the default `off` and say so.

**Done when:**

- Per provider, a faked-HTTP test shows the schema in the request and no forbidden keyword in the sanitized schema (a test walks the schema and fails on any).
- With the setting `off`, every existing request-body test passes unmodified.
- A refusal test shows no retry call.
- The paired report is attached and states the PD-5 outcome per provider, with `n`.
- All guards pass.

**Not in scope:** native tool calling, any change to the Zod schemas, prompt wording.

### WP-2.2 Prompt caching

**Status, 10 December 2026:** Not started (no `cache_control` or `PURIX_PROMPT_CACHE` in the code). Needs WP-0.4.

**Closes:** CE-5, and the proof half of CE-4. **Depends on:** WP-0.3, WP-1.1, WP-1.3. **Needs from Mian:** a live-call cap.

Nothing in a request uses `cache_control` today, and `cache_floors.ts` is consulted by nothing. Caching pays only when the same prefix is sent again within the cache lifetime, and Purix calls are few and spread out except in a repair loop or a change set. So this package measures before it ships.

**Read first:** Document 1 section 5 (point 3, with the floors table); the Anthropic caching page and the OpenAI and Gemini caching pages, read again now, including the write and read price multipliers and the cache lifetime; `llm/prompts/frames.ts` and `build.ts` (the system text is byte-identical across attempts, per the AI-03 note); `llm/capabilities.ts`.

**Do:**

1. For Anthropic, choose between the page's automatic mode and an explicit breakpoint on the system block. Read the page to confirm which one caches the shared system text without also writing the changing user text to the cache on every call, because each cache write costs a premium. Quote the page lines behind your choice.
2. Send the marker only when the estimated shared prefix (use WP-1.4's factor if it is merged) clears the model's floor from the capability table with a margin you state. For OpenAI and Gemini, which cache automatically, change nothing except to confirm the stable text comes first.
3. Put the setting behind `PURIX_PROMPT_CACHE` (`off` by default). Document it.
4. Measure with the real pipeline on a sequence that repeats calls: a repair loop and a five-step change set, with the setting `off` and `on`, same cases. Use the call log's `cached_input_tokens`, cost (using WP-1.3's cached price) and latency.
5. Write the result in `docs/CACHING_RESULT-<date>.md`. Recommend `on` only if cost falls with no rise in latency and no change in pass rate; otherwise leave it off and record why.

**Done when:** the request-body tests show the marker present only above the floor and absent below it; the result file has the paired numbers with their `.jsonl` paths; the default is `off` unless the file's own rule is met and Mian agrees; all guards pass.

**Not in scope:** restructuring prompts to raise the prefix above a floor, and any change in what the prompts say.

### WP-2.3 Project-notes selection

**Status, 10 December 2026:** Not started. Needs WP-0.4.

**Closes:** CE-6. **Depends on:** WP-0.4. **Needs from Mian:** a live-call cap.

`context/project_context.ts` selects sections of the root `AGENTS.md`-style file in two priority groups. The first is constraints and security. The second matches `stack|tech|framework|architecture|structure|overview|about|purpose|what this repo`. The study in Document 1 section 5 (point 2) found repository overviews unhelpful and constraint-type content useful. My refinement of Document 1's advice: the second group mixes overview words with stack words that may still help framework-sensitive decisions, so test three variants, not one.

**Read first:** Document 1 section 5 (point 2); `llm/context/project_context.ts` and its tests; `llm/context/config.ts`; the L2 case format.

**Do:**

1. Add at least 6 L2 cases in `cases/notes_*.json` that carry project notes: some where a constraint in the notes must change the answer, some where the notes are overview text only, some irrelevant.
2. Add the three variants behind a test-only switch: the current groups; constraints, security and stack words only; constraints and security only.
3. Run `pnpm eval:l2` on each variant, same cases, same cap. Report pass rate on the notes cases, on the whole set, and input tokens per call.
4. Adopt the variant that keeps the notes-case pass rate and the whole-set pass rate and uses fewer input tokens. If none beats the current one, keep it and record that.
5. If the prompt changes, regenerate the golden file and show the diff.

**Done when:** the three-way table with `n` is attached; the chosen variant is committed with updated `project_context` tests; the golden diff is shown and explained; all guards pass.

**Not in scope:** reading more than the root file, raising the 500-token cap.

### WP-2.4 Tier measurement

**Status, 10 December 2026:** Not started. Needs WP-0.4.

**Closes:** MP-7. **Depends on:** WP-0.4. **Needs from Mian:** a live-call cap, and the decision that follows (PD-12).

Only intent refinement and escalation default to the high tier. Whether repair or classification would do better on the other tier is unmeasured. The override `PURIX_TIER_<CALL>` exists for this.

**Do:** run `pnpm eval:l2` for `change_classification` and `repair` on the low and the high tier (using `PURIX_TIER_CHANGE_CLASSIFICATION` and `PURIX_TIER_REPAIR`), same provider, same cases, same trials. Write `docs/TIER_MEASUREMENT-<date>.md` with pass rate, retries, cost and latency per tier with `n`. Recommend, but change no default. **Done when:** the file exists with all four columns for both call types and the raw outputs are named. **Not in scope:** changing `DEFAULT_HIGH` in `router.ts`.

### WP-2.5 Confidence calibration report

**Status, 10 December 2026:** Not started. Needs WP-0.4.

**Closes:** PE-4. **Depends on:** WP-0.3, WP-0.4. **Needs from Mian:** nothing beyond WP-0.4's data.

**Do:** from the baseline's three trials per case, build (a) a table of the model's stated confidence in three buckets (below 0.35, 0.35 to 0.75, above 0.75) against whether the operation was right, and (b) the same table using agreement across the three trials in place of the stated number. Document 1 section 4 (point 4) found agreement across samples predicted failure better than a stated number in a 2023 study; this checks whether that holds for current models. Write `docs/CONFIDENCE_CALIBRATION-<date>.md` with `n` per bucket. **Done when:** both tables are in the file with their sources. **Not in scope:** changing the TrustGate thresholds. Any change to them is Mian's decision and is excluded from every package in this plan.

### WP-2.6 Output limits and effort per call type

**Status, 10 December 2026:** Not started. Needs WP-0.4.

**Closes:** MP-3 (the limit and effort part). **Depends on:** WP-0.4, WP-1.1. **Needs from Mian:** a live-call cap.

The fixed `max_tokens: 4096` is the same for a small mention extraction and for a greenfield plan that writes starter files, and Document 1 section 4 (point 3) notes that on the 5.5 models adaptive thinking is on by default and counts toward the limit.

**Read first:** the models pages for the 5.5 models (the request field that sets effort and the stated defaults); `llm/capabilities.ts`; the baseline's output-token figures by call type.

**Do:** (1) from the baseline's call log, take the 99th-percentile output tokens per call type and set each call type's limit to a stated multiple of it, never above the capability table's maximum; (2) where a model supports an effort setting, run the L2 capability set at each setting for the call types where it could matter and compare pass rate, tokens and cost; (3) commit the limits and any effort choice as data, changing a default only where there is no drop in the regression set. **Done when:** the table of limits is committed with the percentile figures quoted; a baseline-sized run shows zero `truncated` rows; the effort comparison is attached. **Not in scope:** sampling parameters (the table records which models reject them; Purix sends none).

### WP-2.7 Failure-driven prompt changes

**Status, 10 December 2026:** Not started. Needs WP-0.4.

**Closes:** PE-5, PE-7, PE-10. **Depends on:** WP-0.4. **Needs from Mian:** a live-call cap per round.

This package is a method. Document 1 section 4 (points 6 and 8) says examples should be added from observed failures, and that one prompt text serving 15 providers is a testing problem, so tests decide.

**Method:** (1) take the baseline's failing cases and group them by cause shown in the grader output; (2) for the largest group, make the smallest prompt change that addresses it, one change per commit; (3) run `pnpm eval:l2` before and after on the same cases and attach both; (4) keep the change only if the group's pass rate rises and the regression set does not fall; (5) add a worked example only for a group that wording alone did not fix; (6) record in `docs/PROMPT_NOTES.md` which provider and model each result is for and where models differ; (7) for PE-10, add at least 6 cases in `cases/vague_*.json` (non-English, one word, contradictory) and define the expected behaviour (`unclassified` with a reason). **Done when:** each kept change has its before and after reports; `PROMPT_NOTES.md` exists; any golden diff is shown. **Stop rule:** stop when a round fixes nothing; do not invent failures to keep working. **Not in scope:** the TrustGate and the compiler.

### WP-2.8 Context map per call type

**Status, 10 December 2026:** Done. Three call types send input with no cap; no harm has been shown.

**Closes:** CE-1. **Depends on:** none. **Needs from Mian:** nothing.

`context/config.ts` sets caps (12,000 estimated tokens full, 6,000 focused, 500 for project notes, 6,000 for neighbours), but there is no list of what enters each call type. **Do:** write `docs/CONTEXT_MAP.md` with one row per `RoutingCall` type (files, neighbours, memory, project notes, failure windows, the cap on each, the code that applies it), taken from reading `classify.ts`, `escalate.ts`, `recovery/heal.ts` and `context/pack.ts`. Add a test that builds each prompt with oversized input and asserts each block stays within its cap. **Done when:** every call type is in the table and the test passes. **Not in scope:** changing a cap.

### Not planned in this version

| ID | Why it is left out |
| --- | --- |
| CE-3 (symbol and edge use in the focused view) | No result shows context selection causing failures. Revisit if WP-2.7 finds a group of failures traced to missing files. |
| CE-7 (memory expiry and conflict handling) | Notes are capped, scanned and limited to the latest few. Revisit when memory use is measured. |
| CE-9 (change-set context) | Tied to the deferred planner (D3, S7.1) and to PD-13. |

## 8. Phase 3: the CLI contract

Phase 3 makes the CLI something a script or an agent can depend on: structured output where data is returned, one documented exit-code list, a tested rule for what happens with no terminal, error text that says what to do next, hooks re-checked against today's vendor documentation, and a written stability policy. It runs as a separate track (Track B) and does not depend on Phases 0 to 2. It ends at **Gate G3**. PD-1 (has a version been published) must be answered before WP-3.2 and WP-3.7, because both can touch names or codes people already use. WP-3.1, WP-3.3, WP-3.4 and WP-3.5 can start at once and run in parallel; they touch different files except that WP-3.1 and WP-3.3 both edit `cli.ts` options, so merge one before starting the other's final commit.

What the code already does well, so no package breaks it: exit codes 0 to 5 are defined in one place and mirrored with a test; `confirm()` answers "no" when stdin is closed and never hangs; `lockPrompts` stops the MCP server from ever prompting; `-y` pre-answers advisory prompts only and never a diff approval; `AUTO_CONFIRM` is honoured only when `NODE_ENV` is `test`.

### WP-3.1 JSON output on every data-returning command

**Status, 10 December 2026:** Mostly done. Left: `status --json` (PD-15), a success-path test for `create --json`, five inline schemas for the snapshot.

**Closes:** CL-2. **Depends on:** none. **Needs from Mian:** nothing.

`--json` exists on four commands: `check` (the report says "schema version 1" and carries `exitCode`), `digest`, `doctor` and `observability`. The dashboard already reads `purix check --json`. The list of data-returning commands is in `READ_ONLY_COMMANDS` in `cli.ts` (near line 270).

**Read first:** Document 1 section 6; `commands/check.ts` and the JSON section of `docs/CHECK.md`; the `--json` code in `digest.ts`, `doctor.ts` and `observability.ts`; `cli.ts` (`READ_ONLY_COMMANDS`, `setQuiet`); `docs/OBSERVABILITY.md`.

**Do:**

1. Choose the smallest common envelope that `check` already satisfies (a `schema` name, a `version` number and an `exitCode`). Add what is missing to the other three, additively: no existing field of any of the four changes. Write the envelope in `docs/CLI_JSON.md`.
2. Add `packages/core/src/cli-io/json_output.ts` with one function that writes a JSON document to stdout and nothing else. In `--json` mode every note, progress line and warning goes to stderr, and the command is quiet. Find the `console.log` calls a command reaches (core code such as the context-pack notes prints with `console.log`) and make sure none lands on stdout in this mode.
3. Add `--json` to each command in `READ_ONLY_COMMANDS` that returns data: `status`, `stats`, `library`, `audit-log verify`, `audit-log trail`, `audit`, `diagnostics`, `secret status`, `provider status`, `provider list`, `tier-status`, `telemetry status`, `evidence report`, `lock`, `lang list`, `lang status`, `tools list`, `tools plan`, `config get`, `config list` and `approve` when it lists. Skip `hook` (it has its own protocol with each agent) and the commands that act (`connect`, `login`, `logout`, `start`, `provider set`, `provider trust`, `telemetry enable`). If a command in the set is not in this list, decide by the same rule and say so in the report.
4. Give each command a Zod schema used both to build the output and in its test, with `schema` and `version: 1`.
5. Results of `change`, `create`, `modify`, `delete` and `undo` are a second step, after WP-3.3 defines what a non-interactive run does. Do not add them here.

**Done when:**

- For each command, a test runs the real command as a process and checks that stdout is exactly one JSON document with `schema` and `version`, that diagnostics went to stderr, and that the exit code is the documented one.
- `docs/CLI_JSON.md` lists every command with its schema name.
- `--help` of each shows the flag.
- The existing `check`, `digest`, `doctor` and `observability` tests pass unmodified.
- `pnpm typecheck`, `pnpm test`, `pnpm checks-page:check` and the guards pass.

**Not in scope:** changing human-readable output, a `--plain` flag.

### WP-3.2 Exit-code contract

**Status, 10 December 2026:** Partly. `docs/EXIT_CODES.md` and its test exist. Code 6 is a patch only (`proposed/WP-3.2-code6.patch`), and that folder was not in the 10 December `packages.zip`.

**Closes:** CL-3. **Depends on:** PD-1 and PD-7 answered. **Needs from Mian:** those two answers.

**Read first:** `core/src/cli-io/exit_codes.ts` and its test; `cli/src/cli.ts` (`exitCodeForFailure`, `exitCodeForCommanderExit`, near lines 384 to 472); `cli.exit_codes.test.ts`; `docs/CHECK.md` (it holds the 0 and 1 rows); `cli-io/confirm.ts` (`lastConfirmHadNoInputAvailable`).

**Do:**

1. Write `docs/EXIT_CODES.md` as the one list (0 ok, 1 check failed or ordinary failure, 2 usage, 3 login required, 4 client too old, 5 integrity), and have `docs/CHECK.md` point to it.
2. If PD-7(b) is yes, add code 6, `approval_needed`, to `EXIT` and `EXIT_WORDS`, and to the mirror in `cli.ts`. It is returned only when a write-authorising prompt could not be answered because nobody could (the case `lastConfirmHadNoInputAvailable()` already detects). It means no file was changed and the diff was not approved.
3. If PD-7(a) is yes, apply the choice made. If the choice is to leave code 1 as it is, add one sentence to `docs/EXIT_CODES.md` saying a script cannot tell a failed check from another failure by the code alone, and that `--json` output tells them apart.
4. Make every `--json` output carry `exitCode` and its word from `EXIT_WORDS`.

**Done when:** a test reads `EXIT` and `docs/EXIT_CODES.md` and fails if they differ; `cli.exit_codes.test.ts` covers any new code; code 6 is reached in a process test with closed stdin, and the same test asserts no file in the project changed; all guards pass.

**Not in scope:** renumbering an existing code.

### WP-3.3 Non-interactive contract

**Status, 10 December 2026:** Done. The exit code for an unanswerable question still follows PD-7.

**Closes:** CL-4. **Depends on:** none for the audit and the flag; WP-3.2 for code 6. **Needs from Mian:** nothing.

Prompt sites already check for a terminal in several places (`lifecycle.ts`, `approve.ts`, `security.ts`, `auth.ts`, `start.ts`, `connect.ts`, `observe.ts`, `secret_input.ts`, `connect_extras.ts`). There is no single flag, and no single rule for what a command says when it cannot ask.

**Read first:** Document 1 section 6; `core/src/cli-io/confirm.ts` in full; `cli-io/gated-confirm.ts`; the files above; `commands/change_steps.process.test.ts` (the pattern for a process test); AGENTS.md (diff display is unconditional, no suppress flag).

**Do:**

1. Inventory every prompt site (search for `confirm(`, `promptLine(`, `readInputLine(` and `isTTY`) in `docs/NON_INTERACTIVE.md`: the command, what it asks, what happens with no terminal today (quote the code), and what flag or approval id answers it.
2. Add a global `--no-input` flag and `PURIX_NO_INPUT=1` that make every command behave as if no terminal were present, even in one. Document the variable. `-y` stays as it is: advisory prompts only, never a diff approval (add a test that proves a diff approval ignores `-y`).
3. At every site where an answer is missing, make the message name what to pass instead (a flag, or `purix approve <id>` where an approval id exists) and use the exit code from WP-3.2.
4. Write process tests with closed stdin for at least `index`, `change`, `delete`, `provider set` and `login`: each asserts the exit code, that stderr names the alternative, that no file changed, and that the process ends on its own within a stated time.

**Done when:** the inventory covers every site the search finds; the tests above pass; `purix --help` shows `--no-input`; `env-docs-check` passes; no test sets `AUTO_CONFIRM` outside the existing test-only path.

**Not in scope:** any route that approves a diff without a person. That route is forbidden in this plan.

### WP-3.4 Help and error text review

**Status, 10 December 2026:** Partly. 25 messages and the catch-all "Unhandled error" in `cli.ts` are left.

**Closes:** CL-5. **Depends on:** none. **Needs from Mian:** nothing.

Document 1 marks this "Not checked": error text was sampled, not reviewed. clig.dev asks that errors be rewritten as guidance the user can act on, and an agent reading stderr is the same reader.

**Do:**

1. Collect every user-facing error (`throw new Error(`, `program.error(`, `console.error(` on a failure path) reachable from a command. Start with the commands in `READ_ONLY_COMMANDS`, then the rest. Record in `docs/ERROR_REVIEW-<date>.md`: the message, where it comes from, whether it says what to do next, and a proposed text.
2. Fix in batches by command group, one commit per group. Keep each message to what happened, then what to do. Do not put a path, a key or file content in a message that did not already carry it.
3. Add snapshot tests of `purix --help` and of each command group's help, so a change is a visible diff.
4. Check the clig.dev basics on the real binary and record the result: `-h` and `--help` agree, running with no arguments prints concise help, an unknown command suggests a correction without running it.

**Done when:** every collected message has a row; every "no next step" row is fixed or has a stated reason; the snapshot tests exist; tests that asserted old text were changed on purpose, with each diff shown. A status of Partly is acceptable if the report gives the count fixed and the count left.

**Not in scope:** translating messages, changing exit codes.

### WP-3.5 Agent hook payloads re-check

**Status, 10 December 2026:** Done on documents. OpenCode V2 plugin shape and Cursor `failClosed` need a real-agent run.

**Closes:** CL-6. **Depends on:** none. **Needs from Mian:** a real run inside at least one agent (a manual step; the package prepares it).

`docs/HOOKS.md` says hooks are tested against a real store and a real CLI process with six agents' payload shapes, and not yet run inside any real agent. Its table rates the confidence in each agent's format; Antigravity rests on third-party sources.

One vendor page was read for this plan, on 5 December 2026, and only the first 100,000 of about 300,000 characters. For Claude Code's PreToolUse hook it shows: the payload carries `session_id`, `prompt_id`, `transcript_path`, `cwd`, `scratchpad_dir`, `permission_mode`, `effort` and `hook_event_name`, plus `tool_name`, `tool_input` and `tool_use_id`; exit code 2 blocks and the reason is stderr; JSON on stdout with exit 0 can carry `hookSpecificOutput.permissionDecision` (allow, deny, ask or defer) and a reason; exit 0 with no output means no decision; any other exit code is a non-blocking error and the call proceeds, unless the hook sets `"onFailure": "block"` (Claude Code 2.1.295 or later); the default timeout for a command hook is 600 seconds; the page implies hooks run under `-p` without saying so. Purix's wrapper already turns any exit code other than its own into a block, which is what makes a crashed hook fail closed on older versions.

**Read first:** `docs/HOOKS.md`; `cli/src/cli/commands/hook.ts`, `hook_payload_log.ts`, `hooks.ts`; the decision engine behind `purix hook` (find `decide.ts`); `scripts/ci-hook-flow.mjs`; each vendor's current hook page.

**Do:**

1. For each of the six agents, read the vendor page now and fill a table in `docs/HOOKS_FORMAT_CHECK-<date>.md`: payload fields, how a block is signalled, behaviour when the hook fails, config location, and whether each row is verified, with the page line quoted, or not reachable.
2. Update the fixtures `ci-hook-flow` uses wherever a row differs, and say what changed.
3. For Claude Code, assess whether the generated config should also set `onFailure: "block"` where the installed version supports it, keeping the wrapper mapping for older versions. Implement it only if the page you read supports it; show the config diff.
4. Write `docs/HOOK_REAL_RUN.md`: the exact steps for Mian to install the hook in a real agent and attempt a governed write, what should happen, and what to paste back.

**Done when:** the table has a row per agent with quotes where a page was reachable; `pnpm run ci-hook-flow` passes; the checklist exists; no document gains the word "proven".

**Not in scope:** adding a new agent, changing what the engine blocks.

### WP-3.6 Output stability policy

**Status, 10 December 2026:** Done, except five inline schemas missing from the snapshot.

**Closes:** CL-7. **Depends on:** WP-3.1, WP-3.2. **Needs from Mian:** nothing.

**Do:** write `docs/OUTPUT_STABILITY.md` stating what a script may depend on: exit codes from `EXIT`; the fields of each `--json` output under its `schema` and `version`, where additions are allowed within a version and a removal or a type change needs a new version and one release in which both exist; and what is not stable (human text, help text, progress lines, ordering of prose). Add a test that records the JSON Schema of every `--json` output and fails when a field is removed or its type changes, but not when one is added. Link the policy from the README. **Done when:** the policy and the test exist, and the report shows the test failing on a deliberate field removal (as a diff, then reverted). **Not in scope:** the MCP surface (WP-4.8).

### WP-3.7 Command backbone evidence

**Status, 10 December 2026:** Done. 49 top-level, 58 sub, 107 commands (this plan said about 33; the difference is not explained). PD-11 open.

**Closes:** CL-1 (as evidence for PD-11, not as a rename). **Depends on:** PD-1. **Needs from Mian:** the decision after the file is read.

**Do:** write `docs/COMMAND_SURFACE-<date>.md`: every top-level command once, with its purpose in a line, whether it is in `READ_ONLY_COMMANDS`, whether it is hidden from `--help` (such as `hooks`), and the groups it could fall into. Give two or three groupings with what each gains and costs, and for any rename the alias and deprecation message it would need. AGENTS.md allows renames before the next publish only, so state PD-1's answer at the top. **Done when:** the file exists, the count agrees with the code (the registrations are 106 including subcommands, about 33 at the top level, per Document 1), and no command was renamed. **Not in scope:** any rename.

## 9. Phase 4: the MCP contract (Track C)

**Goal.** Make the MCP server something an agent can call without guessing: results that carry a declared, machine-readable shape; input schemas that reject nonsense; a small, unambiguous tool surface; an approval flow that works in clients with and without elicitation; and a stated policy for when the tool surface may change.

**Closes:** MC-1 to MC-9 and MC-11, AL-5 (MC-5 is already in place and only needs its test kept; MC-10 is closed in Phase 5, WP-5.2). **Gate:** G4 (end of this section).

**Facts every session in this phase must know (checked in the code, not assumed):**

- `packages/mcp-server/src/server.ts` is about 2,100 lines. The 15 tools are declared inline in the `ListToolsRequestSchema` handler (around lines 806 to 985). Every tool must have an entry in `TOOL_METADATA` (around line 502) or `withToolMetadata` throws at list time.
- Today no tool declares an `outputSchema`. `finalizeToolResult` already adds `structuredContent: { covers, truncated? }` to every result, so agents get a small structured object, but it is undeclared and carries no verdict.
- `SERVER_INSTRUCTIONS` (around line 600) is the text a client may show before any tool description. It already states what a pass covers.
- `toolSurfaceFingerprint` hashes the tool list sorted by name and is returned in `_meta["purix/tool_surface_fingerprint"]`. It changes whenever a name, description, input schema or annotation changes.
- Approval: `createElicitor` asks through the client only if the client declared form-mode elicitation. Otherwise the tool returns a request id and a person runs `purix approve <id>`. An agent can never approve its own request. This must stay true after every change in this phase.
- `docs/CLIENT_SUPPORT.md` is generated by `scripts/connect-harness.mjs`; only one agent (OpenCode) has a passing real-client run in `docs/client-runs.json`. Do not edit the table by hand.

---

### WP-4.0: SDK compatibility spike (do this first; it gates the rest)

**Status, 10 December 2026:** Done.

- **Closes:** evidence for MC-6, MC-8, MC-9. **Depends on:** G3 not required; can start as soon as Track C is staffed. **Needs from Mian:** nothing.
- **Why.** The MCP specification dated 2026-07-28 moves toward stateless operation, multi-round-trip requests (an `input_required` result instead of a server-initiated elicitation), tasks as an extension, and cache hints (`ttlMs`, `cacheScope`). The server uses SDK ^1.31.0 (resolved 1.32.1) and the low-level `Server` class. Nobody has checked what that SDK version actually supports. Every later WP in this phase depends on the answer, so find out before designing.
- **Read first:** `packages/mcp-server/package.json`, the SDK's own release notes and type definitions in `node_modules/@modelcontextprotocol/sdk`, the specification page for 2026-07-28 (fetch it; do not recall it), `scripts/smoke-test.mjs`.
- **Do:**
  1. In a scratch branch, list from the SDK's type definitions: which protocol versions it negotiates, whether it exposes `outputSchema` on tools, whether it has any support for `input_required`/MRTR, tasks, `server/discover`, `ttlMs`, `cacheScope`, `resultType`.
  2. Write a throwaway client script (kept in `scripts/spikes/`, not shipped) that connects over stdio, lists tools, and prints the negotiated version and capabilities. Do not use a live model.
  3. Write `docs/MCP_SPIKE-<date>.md` with a table: feature, supported by this SDK (yes/no, with the file and line or type name you saw), needed by which WP, and your recommendation (stay on 1.x / upgrade to a named version / wait).
- **Done when:** the spike document exists, every cell has quoted evidence, and a recommendation names which of WP-4.5 and WP-4.6 can proceed on the current SDK. No change to shipped code.
- **Not in scope:** upgrading the SDK. That is a separate decision recorded in the spike document and approved by Mian.

---

### WP-4.1: declared output schemas and verdict in `structuredContent`

**Status, 10 December 2026:** Built on the proposal; provisional until PD-10.

- **Closes:** MC-4. Depends on: WP-4.0, PD-10 (which tools get public output schemas). **Needs from Mian:** PD-10.
- **Why.** An agent today must parse prose to learn whether a change passed, was held, or needs approval. A declared schema lets the client validate the result and lets the agent branch on a field.
- **Read first:** `finalizeToolResult`, `coversFor`, `modify_result.ts`, `status_view.ts`, `src/mcp_result_contract.test.ts`, `src/golden/`.
- **Do:**
  1. For each tool chosen in PD-10, define one Zod schema in a new file `packages/mcp-server/src/output_schemas.ts` and derive the JSON Schema from it. Keep `covers` as a required field in every schema.
  2. For the verdict-bearing tools (`purix_change`, `purix_modify`, `purix_create`, `purix_ingest`), the schema must include at least: `status` (a closed enum: applied, held\_for\_approval, refused, dry\_run, failed), `approvalId` when held, `checks` (names and pass/fail, as the text already reports them), and `truncated`.
  3. The text content stays exactly as it is; `structuredContent` is additive. Do not remove or reword any text a golden test pins without updating the golden deliberately.
  4. Add `outputSchema` to the tool declarations and to `withToolMetadata` so the fingerprint test sees it.
  5. A test per tool: the real result of the existing fixtures validates against its declared schema.
- **Done when:** `pnpm --filter @purix/mcp-server test` passes; the contract test fails if a result does not match its schema; the fingerprint changed and that is recorded under WP-4.8's policy.
- **Not in scope:** changing what any tool does. Output shape only.

---

### WP-4.2: tighten input schemas and measure description cost

**Status, 10 December 2026:** Done. The input limits were chosen by the session.

- **Closes:** MC-3 and the measurement half of MC-2. Depends on: nothing. **Needs from Mian:** nothing.
- **Why.** Several inputs are unbounded strings (`instruction`, `query`, `purpose`, `reason`), `purix_index.languages` is a comma string while `purix_tools_plan.languages` is an array, and no tool offers examples. Every tool description is also paid for in the agent's context on every session.
- **Do:**
  1. Add `maxLength` to every free-text input, matching the limit the handler already enforces (for example `intent` is 4000 characters; read the handler, do not guess). Where the handler has no limit, the limit is a decision: pick a safe one, record it in the report, and make the handler enforce it too.
  2. Make `languages` the same shape in both tools (an array of strings). If `purix_index` is already published with the comma form, accept both for one release and say so in the description (see PD-1).
  3. Add one `examples` entry to the inputs where a wrong guess is likely (`componentId`, `target`, `purpose`).
  4. Measure the token cost of the full tool list with the calibrated counter from WP-1.4 (or a stated approximation if WP-1.4 is not done) and record it in `docs/MCP_SURFACE.md`. Do not shorten descriptions in this WP; measure only.
- **Done when:** tests pass, a new test asserts every string input has `maxLength`, and `docs/MCP_SURFACE.md` holds the measured size.
- **Not in scope:** rewording descriptions (WP-4.3 does that where tools are merged).

---

### WP-4.3: the overlapping change tools

**Status, 10 December 2026:** Test only. Descriptions unchanged, never tried with a real agent. PD-8 open.

- **Closes:** MC-1. Depends on: PD-8, WP-4.1. **Needs from Mian:** PD-8.
- **Why.** `purix_change`, `purix_modify` and `purix_create` overlap: `purix_change` already routes to the other two internally. An agent has to choose between three tools for one job.
- **Do:**
  1. Implement the option Mian chose in PD-8. If the answer is "keep all three", the work is to make each description say when not to use it and to add a test that the three descriptions do not contradict each other.
  2. If a tool is deprecated, keep it working for one minor version, mark it in its description, and note it in `CHANGELOG`.
  3. Prove the change with a real agent run (WP-5.2 supplies the harness). A description change that has not been tried with a real agent is a guess; say so in the report if you could not run one.
- **Done when:** tests pass, descriptions are consistent, and the report states whether it was tried with a real agent.

---

### WP-4.4: instructions text and server metadata

**Status, 10 December 2026:** Done.

- **Closes:** MC-7. Depends on: WP-4.1, WP-4.3. **Needs from Mian:** nothing.
- **Do:** update `SERVER_INSTRUCTIONS` so it matches the final tool surface and the `structuredContent` fields (status values, `covers`). Keep it short. Add a test that every tool name the text mentions exists in `TOOL_METADATA`.
- **Done when:** the test passes and the text names no tool that does not exist.

---

### WP-4.5: approval flow versus multi-round-trip requests

**Status, 10 December 2026:** Design written (`docs/MCP_APPROVAL_DESIGN-2026-12-05.md`), awaiting approval. Not implemented.

- **Closes:** MC-8 (approval half), MC-6 (the elicitation decision), AL-5. Depends on: WP-4.0. Needs from Mian: nothing before the design; approval of the design before code.
- **Why.** Today approval works two ways: server-initiated elicitation (if the client supports it) or an approval id plus `purix approve` in a terminal. The new specification replaces server-initiated requests with an `input_required` result the client answers and retries. This may or may not be usable with the current SDK (WP-4.0 decides).
- **Do:**
  1. Write the design first in `docs/MCP_APPROVAL_DESIGN-<date>.md`: how each client class (supports elicitation / supports `input_required` / supports neither) is handled; what is signed in any `requestState` so a client cannot forge an approval (an idea to evaluate, not a decision: an HMAC over the request id, the diff hash and an expiry, keyed from the project's existing secret material; read how approval ids are created before proposing anything); what the audit trail records for each path.
  2. Stop and hand the design to Mian. Implementation is a second report.
  3. Implementation rule that never changes: the "neither" path (approval id plus terminal) must keep working unchanged. A change that makes approval depend on a feature only some clients have is rejected.
- **Done when (design):** the document exists and states, for each client class, who can approve and where it is recorded. **Done when (implementation):** `mcp_approval_and_paths.test.ts` and `mcp_elicitation_roundtrip.test.ts` still pass unchanged, plus a new test per new path, plus a test that an agent-supplied value can never produce an `accept`.
- **Not in scope:** removing elicitation.

---

### WP-4.6: long-running verification

**Status, 10 December 2026:** Done. Worst case measured 2.37 s, so nothing more to build.

- **Closes:** MC-8 (long-verification half). Depends on: WP-4.0, a measurement. **Needs from Mian:** nothing.
- **Why.** Sandbox verification can take long. Some clients time out a call. Do not design anything until the real durations are known.
- **Do:**
  1. Measure verification time per call on three real fixtures (small, medium, large component) using the existing e2e fixtures, ten runs each; record median and worst case in `docs/MCP_DURATIONS-<date>.md`. No live model.
  2. If the worst case is under 30 seconds, write that down and stop; nothing more is needed.
  3. Otherwise propose (in the same document) one of: a handle plus `purix_approval_status`-style polling tool, or the tasks extension if the SDK supports it. Hand to Mian before building.
- **Done when:** the measurement document exists with numbers and one clear recommendation.

---

### WP-4.7: the change-set `steps` tool (one-way door)

**Status, 10 December 2026:** Not started. Needs PD-9 and gate G2.

- **Closes:** MC-11, master plan D2. **Depends on:** PD-9, WP-4.1, G2. **Needs from Mian:** PD-9. Do not start without it.
- **Why.** An agent sometimes needs several small edits applied as one reviewed change. A tool shape, once published, is hard to change.
- **Do:** only after PD-9 is answered. Add the tool as experimental (named and described so), with its own `outputSchema`, a hard cap on steps, one approval for the whole set, and every step verified before any is applied. Write `docs/CHANGE_SETS.md` stating what happens when step 3 of 5 fails.
- **Done when:** tests cover all-or-nothing behavior; the tool is in `TOOL_METADATA`; the policy in WP-4.8 is followed.

---

### WP-4.8: surface versioning policy

**Status, 10 December 2026:** Tests done. Policy text in `docs/MCP_SURFACE.md` awaits approval.

- **Closes:** MC-9 (the change policy). Depends on: WP-4.1. **Needs from Mian:** approval of the policy text.
- **Do:**
  1. Write `docs/MCP_SURFACE.md` (extend the file from WP-4.2): what counts as a breaking change (removing or renaming a tool or field, narrowing an input, changing a status value), what counts as additive, and what each requires (CHANGELOG line, version bump, fingerprint change noted).
  2. Make the tool list deterministic: sorted order, no timestamps. Add a test that two list calls return identical bytes.
  3. If WP-4.0 shows the SDK supports `ttlMs`/`cacheScope`, set them on `tools/list`; otherwise write down that they are deferred.
  4. Add a test that fails when the fingerprint changes without a matching entry in a committed `docs/mcp-fingerprint.txt`, so an accidental surface change cannot ship unnoticed.
- **Done when:** the policy document exists, the deterministic and fingerprint tests pass.

---

### Gate G4: MCP contract

All of: WP-4.0 done and its recommendation recorded; WP-4.1 to WP-4.4 and WP-4.8 merged; WP-4.5 design approved by Mian (implementation optional for the gate); WP-4.6 measurement recorded; `pnpm -r test`, the guard scripts and `smoke-test.mjs` green; the fingerprint file updated once, with the reason in the commit message.

## 10. Phase 5: safety analysis, real-client proof and the long-term loop (Track D)

**Goal.** Turn "we believe it is safe and that agents can use it" into written analysis and recorded runs. Track D starts early (WP-5.1 and WP-5.6 need no other phase) and finishes last.

**Closes:** SF-5, MC-10, EV-3, EV-5, EV-6, AL-3, AL-4 (the real-model half), and the telemetry naming question in EV-4. SF-1 to SF-4 and SF-6 are already in place or closed elsewhere (SF-6 by WP-0.3); this phase only re-tests them (see "Standing checks" below). **Gate:** G5 (end of this section).

---

### WP-5.1: per-tool result-exposure analysis

**Status, 10 December 2026:** Done for 15 tools. The proposed `structuredContent` patch is not applied.

- **Closes:** SF-5. **Depends on:** nothing (read-only analysis; it can start on day one). **Needs from Mian:** nothing.
- **Why.** A tool result goes into the calling agent's context. If a result carries text from the repository (a diff, a file name, a symbol, a repository note), a hostile repository could try to steer the agent that reads it. Purix already adds a data notice to prose results, caps results at 40,000 characters, contains read paths, and has `mcp_injection_hold.test.ts`. What does not exist is a written analysis, tool by tool. Without it nobody can say which results are safe to return and which are not.
- **Read first:** `finalizeToolResult`, `PROSE_TOOLS`, `DATA_NOTICE`, `resolveContainedReadPath`, `modify_result.ts`, `status_view.ts`, `src/mcp_injection_hold.test.ts`, `src/repo_content_invariant.test.ts`, Document 1 section on injection (OWASP LLM01, the Attacker Moves Second, the Rule of Two).
- **Do:** write `docs/MCP_RESULT_EXPOSURE.md` with one row per tool (15 rows): (a) which fields of the result can contain text an attacker could influence (quote the code that builds each field); (b) what a calling agent could do with that text, in the worst plausible case; (c) which existing control applies (notice, cap, containment, approval) and which control is missing; (d) a verdict: acceptable, needs a code change, or needs a decision from Mian. Do not change code in this WP. Each "needs a code change" row becomes its own WP written by Mian or the supervisor session.
- **Evidence rule.** Every claim in (a) quotes a line of code. A row without a quote is marked "not verified".
- **Done when:** the document has 15 rows, every row has a verdict, and the report lists the rows that are not "acceptable".
- **Not in scope:** claiming that the data notice is a defence. The file `injection.ts` calls itself a tripwire; treat the notice the same way: a signal, not a boundary.

---

### WP-5.2: real-client proof

**Status, 10 December 2026:** Scripts written for five clients; none run. A harness patch is proposed, not applied.

- **Closes:** MC-10, EV-6. **Depends on:** WP-4.3 for the final tool surface (a first run may be done earlier and repeated). **Needs from Mian:** he runs the clients. A cloud session cannot start Claude Desktop, Cursor or the other desktop clients, and must not claim a run it did not do.
- **Why.** `docs/CLIENT_SUPPORT.md` lists 22 clients. One (OpenCode) has a recorded real-agent run, and its version field is still a placeholder. A config test shows that Purix wrote a file and the server started; it does not show that the agent loads it and calls the tool.
- **Read first:** `scripts/connect-harness.mjs`, `real-agent-kit.mjs`, `docs/client-runs.json`, `docs/CLIENT_SUPPORT.md` (generated; do not edit by hand).
- **Do:**
  1. Choose, with Mian, the three to five clients that matter first (suggested order: Claude Code, Claude Desktop, Cursor, VS Code, then Codex). Record the choice in the report.
  2. For each, write a one-page script in `docs/real-client-runs/<client>.md`: install steps, the exact prompt to give the agent, the expected tool calls (`purix_status`, then `purix_find`, then a `dryRun` change), and what to record. Mian runs it and pastes back the result.
  3. Fix the OpenCode row: fill in the real version, or mark the row as not current.
  4. Update `docs/client-runs.json` through the harness only. Re-generate `CLIENT_SUPPORT.md` with the script.
  5. For each run record: client version, OS, date, which tools were called, whether approval worked (elicitation or the terminal fallback), and any failure, in the client's own words.
- **Done when:** every client the status table calls "Supported" has a recorded run with a version, and a run that failed is listed as failed, not hidden.
- **Not in scope:** claiming support for a client nobody ran.

---

### WP-5.3: the planner decision

**Status, 10 December 2026:** Blocked on WP-4.7, gate G2 and PD-13.

- **Closes:** AL-3, and the real-model half of AL-4. **Depends on:** WP-4.7 (the steps tool exists), G2 (a working eval), PD-13. **Needs from Mian:** PD-13.
- **Why.** The master plan deferred a model planner for multi-step changes on purpose (D3). This WP does not build one. It produces the evidence for deciding whether to.
- **Do:**
  1. Using the eval harness from WP-0.1 and the synthetic multi-step cases from the existing change-set tests, measure on the tested models: how often a model, given a request that needs several edits, proposes steps that code validates and that pass verification; and how often the guilty-step finder (AL-4) names the right step when a real model made the steps.
  2. Write `docs/PLANNER_EVIDENCE-<date>.md`: numbers with the number of cases, and a recommendation: keep deferred, build a proposal-only planner (code validates, person approves), or not needed because the agent plans itself and sends steps.
  3. Stop. Mian decides in PD-13. Building is a new plan.
- **Done when:** the evidence document exists and states how many cases each number is based on. A number based on fewer than 20 cases is labelled "too few to rely on".
- **Not in scope:** any code that lets a model choose files to change without code validation. That would break the central safety property (AL-1).

---

### WP-5.4: telemetry naming

**Status, 10 December 2026:** Mapping done (`TELEMETRY_NAMES-2026-12-09.md`). No exporter exists.

- **Closes:** the naming question in EV-4 (everything else in EV-4 is in place). **Depends on:** WP-0.3. **Needs from Mian:** a decision on whether OpenTelemetry export is wanted at all.
- **Why.** The call log already records latency, cost, retries and format errors. Document 1 could not open the current OpenTelemetry span specification (the page redirected), so no attribute names were quoted. Do not invent names from memory.
- **Do:** (1) fetch the current GenAI span conventions from their present location and quote the attribute names you would use; (2) write `docs/TELEMETRY_NAMES-<date>.md` mapping each call-log column to a span attribute, or marking it "no standard name"; (3) stop. Export code is a later, separate WP only if Mian wants it.
- **Done when:** the mapping exists with the source URL and the date it was read.

---

### WP-5.5: scheduled live evaluation

**Status, 10 December 2026:** Prepared, never run on GitHub.

- **Closes:** EV-5 (the scheduled half; the replay half is WP-0.1). **Depends on:** WP-0.1, WP-0.4, PD-3 (budget), PD-4 (models). **Needs from Mian:** PD-3, PD-4, and a place where the run is allowed to hold API keys (a CI secret). Do not store a key in the repository.
- **Do:**
  1. Add a workflow file that runs `pnpm eval:l2 --live` on a schedule (weekly is the starting suggestion) and on demand, with a hard cost ceiling taken from PD-3 that aborts the run when reached.
  2. The run writes its result as a file artifact and compares it with the last recorded baseline (WP-0.4). A drop larger than a threshold chosen in the report fails the run.
  3. The run never records reply text unless the `--keep-replies` decision in section 13 allows it.
- **Done when:** a dry run of the workflow passes with the live call stubbed, and one real run has been executed by Mian and its result recorded.
- **Not in scope:** running live evals on every pull request. Replay only on pull requests.

---

### WP-5.6: the end-to-end corpus

**Status, 10 December 2026:** Done on replay: 29 cases, 28 as expected, 1 known gap. Live paired runs need a key.

- **Closes:** EV-3. **Depends on:** nothing for the design; PD-2 for the size. **Needs from Mian:** PD-2.
- **Why.** The harness (`benchmark-run.ts`, `benchmark-analyze.ts`, `docs/BENCHMARK_PROTOCOL.md`) exists with a paired design. The data was never delivered.
- **Read first:** `docs/BENCHMARK_PROTOCOL.md`, `scripts/benchmark-run.ts`, `packages/core/src/eval/runner.ts`.
- **Do:** build the corpus the protocol describes, as files under the location the protocol names: bad changes (should be refused or held) and good changes (should land) with an expected outcome per case. Every case states why it is bad or good in one sentence. Start with 20 and grow. Run it on the replay path first; live runs follow WP-5.5.
- **Done when:** the corpus validates against the protocol's schema, and a run produces a report with a per-case pass or fail.

---

### Standing checks (every release, not a WP)

- SF-1 to SF-4: the existing tests (`call_log_no_prompt_text`, the injection tests, endpoint trust tests, the compiler tests) must stay green. A session that touches `injection.ts`, `compilePatch`, the scrub functions or the trust file must say so in its report and run those tests by name.
- SF-3 and AL-1: no change in any phase may let model output reach disk without `compilePatch`, the schemas and the trust gate. A WP that appears to need this is stopped and sent to Mian.
- SF-6: after WP-0.3, a change in behavior must be traceable to a prompt version through the call log. Spot-check this once per release.

---

### Gate G5: proof

All of: WP-5.1 document complete with every non-acceptable row turned into a tracked item; WP-5.2 runs recorded for the chosen clients; WP-5.3 evidence delivered and PD-13 answered; WP-5.5 scheduled run executed once; WP-5.6 corpus running; the standing checks green on the release commit.

## 11. Verification, handoff and rollback protocol

This section is the same for every work package. A session that skips it has not finished its WP.

### 11.1 Before starting a WP

1. Read section 1 (rules), section 2 (layout and commands) and the WP itself. Read the files the WP lists under "Read first" in full, not by search.
2. Check the WP's **Depends on** line. If a dependency is not merged, or a decision (PD-n) has no recorded answer in section 13, stop and report. Do not guess an answer.
3. Work on a branch named `wp-<id>-<short-name>` (for example `wp-0.2-truncation`), created from the branch the gate for the previous phase was merged to. Never work on the main branch directly.
4. Run the full check set once before changing anything, and save the result. If it is not green, say so in the report; do not fix unrelated failures inside this WP.

### 11.2 While working

- Make the smallest change that meets "Done when". Anything outside the WP's scope goes into the report under "Found, not changed".
- Show the full diff to Mian before running any command that depends on it (section 1). A session working unattended writes the diff into the report and stops before the dependent step.
- Never run a provider call outside the eval harness or the test suite. Live calls need the budget from PD-3.
- Commit in small steps. A commit message says what changed and why, and names the WP id. Follow the attribution lines the environment requires.
- After every commit run `git show --stat HEAD` and paste the file list into the report. If a file you did not mean to change appears, fix that first.

### 11.3 Checks before handing off

Run, from the repository root, the checks listed in the commands table in section 2: build, typecheck, tests for every package the WP touched, the guard scripts (boundary, cycle, exports, single-point, tool-boundary, artifact, env-docs, checks-page, registry, version), and `node scripts/smoke-test.mjs` for any change under `packages/mcp-server`. Then:

- A change to a prompt requires a regenerated golden file made with the command in section 1, and the golden diff shown in the report.
- A change to the MCP surface requires the fingerprint note from WP-4.8 (after that WP exists).
- A change to a public name (command, flag, exit code, tool, field) requires the PD-1 answer and the policy in WP-3.6 or WP-4.8.
- A new environment variable requires its entry in the env documentation (the env-docs check will fail otherwise).
- A new console, fetch or `process.env` use in core requires a ratchet update with a reason, or, better, no new use.

If a check fails and the cause is not clear, report the failing command and the quoted output. Do not state a cause as fact without quoted evidence.

### 11.4 The report (the handoff)

Save `docs/HANDOFF-<date>-WP-<id>.md` using the format in section 1. It must contain, in this order: the WP id and title; status (done, partly done, blocked); what changed (files, one line each); the evidence for each "Done when" item (command and output); checks run and results; found, not changed; decisions needed from Mian; and the next WP that this one unblocks. A WP is "done" only when every "Done when" item has evidence in the report. "Partly done" lists exactly what is left.

### 11.5 Review and merge

- Another session, or Mian, reads the diff against the WP's "Done when" and "Not in scope". A reviewer who has not seen the work being produced is better than the author for this step.
- Merge to the phase's integration branch, not to main. Main changes only at a gate.
- Verify the merge with `git show --stat` and rerun the full check set on the integration branch.

### 11.6 Rollback

- Every WP is one branch and its commits are small, so the normal rollback is to revert the merge commit on the integration branch (a new commit that undoes it; never rewrite shared history).
- Behind-a-flag changes (WP-2.1 `PURIX_STRUCTURED_OUTPUT`, WP-2.2 `PURIX_PROMPT_CACHE`) are rolled back first by turning the flag off, and reverted in code only if turning it off is not enough.
- A change to the call-log schema (WP-0.3) adds columns only; it is never rolled back by dropping them. If it must be undone, the new columns are left unused.
- A published surface (MCP tools, exit codes, `--json` fields) cannot be rolled back after release without a breaking change. This is why WP-3.2, WP-4.1 and WP-4.7 need Mian's decision before code, and why they are marked one-way.
- If a gate fails after merge, the integration branch is not merged to main. Open a fix WP; do not patch inside the gate.

### 11.6a Failure handling for sessions

- Stuck for more than two attempts on the same error: stop, write the report with the quoted error and what was tried, and mark the WP blocked.
- Context running out: write the report first (status partly done, exact next step), then continue only if there is room. A WP that ends without a report is treated as not done.
- Found something that breaks a safety property (section 1): stop everything in that WP and tell Mian immediately in the report's first line.

### 11.7 Gate checklists

A gate is a short review by Mian or a supervising session. It passes only if every line below is true and evidenced.

| Gate | After | Must be true |
| --- | --- | --- |
| G0 | Phase 0 | `pnpm eval:l2` runs on replay; truncation is a named status; call log has the three new columns; baseline document exists with numbers and the number of cases. |
| G1 | Phase 1 | Capabilities table drives provider parameters; registry refreshed with candidate document; cost labels show "estimate" where the price is unknown; calibration script ran on real data and its result is recorded. |
| G2 | Phase 2 | Each flag was measured against the baseline and the result recorded; any flag defaulted on has met the PD-5 rule; confidence calibration report exists; context map document exists. |
| G3 | Phase 3 | `--json` envelopes, exit-code document, non-interactive contract and stability policy exist with tests; hook payload re-check recorded; PD-7 implemented as decided. |
| G4 | Phase 4 | See the gate text at the end of section 9. |
| G5 | Phase 5 | See the gate text at the end of section 10. |

A gate that passes is recorded in `docs/GATES.md` with the date, the commit, and who approved it.

## 12. Traceability matrix

Every item in Document 1's inventory (62 ids) appears once below, with the work package that closes it or the reason none is planned. "Kept" means it is already in place and a standing check protects it. If a session finds an id with no row here, that is a defect in this plan: report it.

| Id | Subject | State in Document 1 | Closed by |
| --- | --- | --- | --- |
| PE-1 | One owner for every prompt | In place | Kept. Guard: prompts are built only in `llm/prompts/build.ts`. |
| PE-2 | Channel separation | In place | Kept. Note: repair-time compiler output is framed but not injection-scanned; the scan is a signal only (section 10, WP-5.1). |
| PE-3 | Output contract | Partly | WP-2.1 |
| PE-4 | Decision order and confidence | Partly | WP-0.3 (logging), WP-2.5 (calibration report) |
| PE-5 | Examples | Not found | WP-2.7 |
| PE-6 | Refusal and uncertainty paths | In place | Kept. |
| PE-7 | Per-model adaptation | Not found | WP-2.7 |
| PE-8 | Prompt change control | Partly | WP-0.3 |
| PE-9 | Prompt regression evals | Not run | WP-0.1 |
| PE-10 | Vague and non-English requests | Not found | WP-2.7 |
| CE-1 | Context map per call type | Partly | WP-2.8 |
| CE-2 | Token accounting | Partly | WP-1.4 |
| CE-3 | Selection | Partly | Not planned: no evidence yet that selection is the failure; revisit only if WP-2.7 finds it (section 7). |
| CE-4 | Ordering and stable prefix | In place | Kept; hit rate measured in WP-2.2. |
| CE-5 | Provider caching | Not found | WP-1.1 (floors table), WP-2.2 (caching) |
| CE-6 | Project context files | In place | WP-2.3 |
| CE-7 | Repository memory | Partly | Not planned: no measured failure; revisit with WP-2.7 (section 7). |
| CE-8 | Repair-loop context | In place | Kept. |
| CE-9 | Change-set context | Not found | Not planned until PD-13 is decided (WP-5.3). |
| CE-10 | Context telemetry | In place | Kept; extended by WP-0.3. |
| MP-1 | Native features per provider | Not found | WP-1.1 (table), WP-2.1 (schema) |
| MP-2 | Model registry | Partly | WP-1.2 |
| MP-3 | Sampling and limits | Not found | WP-0.2, WP-1.1, WP-2.6 |
| MP-4 | Failure handling | In place | Kept; numbers marked provisional by their author, revisit after WP-0.4 data. |
| MP-5 | Capability probing | Partly | WP-1.1 (as a table, not a probe) |
| MP-6 | Cost and latency accounting | Partly | WP-1.3 |
| MP-7 | Tier policy | Partly | WP-2.4 |
| AL-1 | Model proposes, code decides | In place | Kept. Standing check, section 10. |
| AL-2 | Bounded loops | In place | Kept. |
| AL-3 | Planner for change sets | Not started | WP-5.3 (evidence only; PD-13 decides) |
| AL-4 | Step-level feedback | Partly | WP-5.3 (real-model half) |
| AL-5 | Human-in-the-loop points | In place | WP-4.5 (keep the fallback under the new MCP revision) |
| CL-1 | Command set and names | Partly | WP-3.7 (evidence for PD-11; no rename) |
| CL-2 | Machine-readable output | Partly | WP-3.1 |
| CL-3 | Streams and exit codes | Partly | WP-3.2 |
| CL-4 | Non-interactive operation | Partly | WP-3.3 |
| CL-5 | Help and error text | Not checked | WP-3.4 |
| CL-6 | Agent hook payloads | Not checked | WP-3.5 |
| CL-7 | Output stability policy | Partly | WP-3.6 |
| MC-1 | Tool surface | Partly | WP-4.3 |
| MC-2 | Descriptions as prompts | In place | WP-4.2 (measure the size) |
| MC-3 | Input schemas | Partly | WP-4.2 |
| MC-4 | Results | Partly | WP-4.1 |
| MC-5 | Annotations | In place | Kept; test-enforced. |
| MC-6 | Other capabilities | Partly | WP-4.0 (evidence), WP-4.5 (elicitation decision). Sampling stays unused. |
| MC-7 | Server instructions | In place | WP-4.4 (keep it matching the surface) |
| MC-8 | Approval and long-running work | Partly | WP-4.5, WP-4.6 |
| MC-9 | Surface versioning | In place | WP-4.8 (the change policy) |
| MC-10 | Real-client proof | Partly | WP-5.2 |
| MC-11 | Change-set tool | Not started | WP-4.7 (needs PD-9) |
| SF-1 | Layered injection defence | In place | Kept. Standing check. |
| SF-2 | Secret handling | In place | Kept. Standing check. |
| SF-3 | Output validation | In place | Kept. Standing check. |
| SF-4 | Endpoint trust | In place | Kept. Standing check. |
| SF-5 | Exposure through tool results | Partly | WP-5.1 |
| SF-6 | Governance evidence | Partly | WP-0.3 |
| EV-1 | Offline evals with real models | Not run | WP-0.1, WP-0.4 |
| EV-2 | Classification quality | Not found | WP-0.1, WP-0.3 |
| EV-3 | End-to-end corpus | Not delivered | WP-5.6 (WP-0.1 builds the classification part) |
| EV-4 | Call telemetry | In place | Kept; naming in WP-5.4 |
| EV-5 | CI gate for prompts | Partly | WP-0.1 (replay), WP-5.5 (scheduled live) |
| EV-6 | Agent-in-the-loop tests | Partly | WP-5.2 |

**Coverage check.** 62 ids; 3 are not planned, each with a stated reason (CE-3, CE-7, CE-9); every other id is either closed by a named WP or kept with a standing check. A WP in sections 5 to 10 that closes an id not listed here is an error.

## 13. Open questions and what Mian must decide, in order

Sessions research these and recommend; Mian answers (see section 0). Record each answer in `docs/DECISIONS.md` with the date, so the next session can find it. Document 1 section 11 holds the full list of research questions; only the ones that block work are repeated here.

### 13.1 Needed before any phase starts

1. **PD-1: has any version of Purix been published to npm (or announced to users)?** This is the first answer needed. It decides whether a rename, a changed exit code or a changed tool field is a breaking change (PD-6, PD-7, PD-9 and WP-3.2, WP-4.2 depend on it). If nobody can answer for sure, treat it as "yes" and keep every public name stable.
2. **Which branch is the integration branch** for Phase 0 and where the code base now lives (the merged `packages.zip` content). Sessions branch from it (section 11.1).

### 13.2 Before Phase 0 and Phase 1 (Track A)

3. **PD-2: size of the first eval set** (the plan proposes about 40 cases). Mian's own real intents that failed are the best seed; WP-0.1 asks for them.
4. **PD-3: live-call budget** in money per run and per week, and who holds the keys.
5. **PD-4: which providers and models are tested first.**
6. **Keep replies in evals?** The eval harness has a rule never to record model replies. Anthropic's own guidance on evals says to read transcripts to find why a case failed. The proposal: a `--keep-replies` flag, off by default, allowed only for synthetic cases that contain no repository text. Decide yes or no; WP-0.1 and WP-5.5 respect the answer.
7. **PD-6: unknown prices** shown as an estimate (the plan's proposal) or blocked.

### 13.3 Before Phase 2

8. **PD-5: the rule for making schema-constrained output the default** (for example: no loss in the baseline measure on at least two models, and fewer format errors).
9. **PD-12: default models.** Decided only after WP-1.2 and WP-2.4 deliver numbers.

### 13.4 Before Phase 3 and Phase 4

10. **PD-7: exit codes.** Proposal: add code 6 "approval needed" and split failures from exit code 1 only if PD-1 is "no"; otherwise additive only.
11. **PD-8: the three overlapping change tools** (keep all, deprecate one, or merge).
12. **PD-9: shape of the `steps` tool**, and **PD-10: which tools get public output schemas.** Both are one-way doors once published.
13. **PD-11: the command backbone** (keep as is, or change). Decided only after WP-3.7.
14. **Whether to upgrade the MCP SDK**, decided after WP-4.0.

### 13.5 Before Phase 5

15. **PD-13: whether a planner is built**, after WP-5.3 evidence.
16. **Which MCP clients to prove first**, and who runs them (Mian, from his machine).
17. **Whether OpenTelemetry export is wanted** at all (WP-5.4).

### 13.6 Known gaps in this plan's own evidence

These are not decisions; a session that reaches them must treat them as unknown.

- The Claude Code hooks documentation was read only in part (about 100,000 of 300,000 characters). WP-3.5 states this and asks for a real run.
- The OpenTelemetry GenAI span page moved to a new repository and was not read. No attribute names are quoted anywhere. WP-5.4 fetches it first.
- No model has been called by this plan. Every claim about model behavior is a hypothesis until WP-0.4 produces data.
- The comment in `scripts/eval-l1.ts` about what the call log records is out of date: the log already stores cached input tokens, estimated and actual figures. Fix the comment inside WP-0.3, not separately.
- `docs/CLIENT_SUPPORT.md` is generated; its one passing row has a placeholder version (WP-5.2).
- Claims about MCP specification 2026-07-28 come from the specification text read during research; whether SDK 1.32.1 supports them is unknown until WP-4.0.
