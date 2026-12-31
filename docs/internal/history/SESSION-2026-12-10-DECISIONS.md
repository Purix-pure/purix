# Session of 2026-12-10: open decisions, researched and settled where the evidence allows

Base: the round 3 merge 2 overlay of 2026-12-09 on `packages.zip` (0.4.0-beta.5), plus the test overlay of 2026-12-10 (real-user test guide, preflight script). Nothing here was run on Windows, on macOS, on GitHub, or against a real model. Every date below is the date the page was read; a vendor can change a page afterwards.

## 0. How to read this

Each open question got one of three outcomes.

| Outcome | Meaning |
| --- | --- |
| **Applied** | Evidence was enough, the change is small and reversible, and it was built and tested. The files are in the overlay. |
| **Settled, not applied** | The evidence gives a clear answer, but the answer is a product or release choice that only you can carry out (a publish, a public claim, an exit code). The answer and the reason are written so you can say yes or no in one line. |
| **Not settleable from here** | The answer needs a real machine, a real key or a real client. The exact step is written. |

Where this file says "not established", no page or run showed it.

## 1. The test overlay, merged

The overlay holds 10 files: the revised guide (`docs/REAL-USER-TEST-GUIDE-2026-12-10.md`), the preflight script (`scripts/real-test-preflight.mjs`), three edited scripts (`connect-harness.mjs`, `release-check.mjs`, `smoke-test.mjs`) and four edited docs (`RELEASING.md`, `TEST-COMMANDS.md`, `TESTING-PLAN.md`, `USER-TEST-PROMPT.md`). None of the seven edited files had been touched by the earlier merge (each equals the base file), so all of them applied without a conflict. The overlay's own `APPLY.md` was not copied; the merged one covers it.

Checked after the merge, on Linux: `smoke-test.mjs` 6 of 6 with the 15-tool count; `connect-harness.mjs --only opencode,codex` passes for both (config, server, 15 tools, status, write); `real-test-preflight.mjs` gives the result the guide predicts (one FAIL for "no git repository", which is true of this container and not of your folder). The runner lists 33 stages, as the guide says. The guide says `benchmark/corpus/` was missing from the zip it received; the merged tree has it (273 new files in the overlay, including the 29 case folders).

## 2. Applied

### 2.1 OpenAI defaults (PD-12): `gpt-6-luna` and `gpt-6.2-sol`

Evidence, read 2026-12-09 and 2026-12-10 on `developers.openai.com/api/docs/deprecations`: `gpt-4.1` and `gpt-4.1-mini` are Deprecated, shutdown 2027-01-14, notice 2026-10-14, replacement `gpt-6-luna` for both. The same page lists `gpt-4o` and `gpt-4o-mini` for that date, and the whole `gpt-5` family (including `o3`) for 2026-12-11, tomorrow. The registry uses none of the `gpt-5` models, so tomorrow's shutdown does not touch Purix defaults. The page names only the dated snapshots (`gpt-4.1-2025-04-14`), so whether the short id `gpt-4.1` dies the same day is not established; waiting to find out would put the default OpenAI setup at risk for no gain.

Why these two models. The low pick is the vendor's own named replacement. The high pick is a judgement: the Sol model page calls it OpenAI's "go-to model for everyday work", and the deprecation page names it as the replacement for `gpt-5` and `o3`. Price is close to the model it replaces ($2.00 in, $10.00 out against $2.00 and $8.00).

Why it is safe to switch before a live call. The adapter sends three things to an OpenAI model: `model`, `messages`, and `max_completion_tokens` (only on a retry after a cut-off reply). It sends no temperature, no reasoning effort and no function-calling tools. The two vendor limits found are about exactly those: Luna's page says "Chat Completions supports function calling only with `reasoning_effort` set to `none`", and Sol's page says the API rejects effort `none`. Neither applies to a request that sets neither. Both models list structured outputs and 128,000 maximum output tokens, and Luna's page confirms $0.10 input, $0.01 cached, $0.50 output (re-read today).

What changed: the registry entry (`packages/core/src/llm/providers.ts`), two capability records (`capabilities.ts`, placed above the generic "GPT-5.6 and later" record), six tests that had the old default model id pinned, and two claim rows in `docs/claims.json` that quoted the old prices (the claim checker caught them; they now carry the new prices and today's evidence, still marked unverified because the repository asserts no vendor price). The `gpt-4.1` records stay, because those models work until the shutdown.

Cost under-count to know about. On GPT-6 models the vendor bills cache writes at 1.25 times the input price and reports them as `cache_write_tokens`. Purix does not read that field, so a call that writes the cache is priced at the plain input rate. Whether a plain Chat Completions request writes the cache without being asked is not established (the vendor page says the Responses API does not without explicit breakpoints). The classify prompt is about 1,417 tokens, above the 1,024 minimum, so it could. The bound: a quarter of the input price on the written tokens, a few tenths of a cent per call at Luna prices. One real call with usage logged settles it (section 4, item 1).

### 2.2 Output-limit field for four providers

The adapter sent `max_tokens` to `moonshot`, `groq`, `xai` and `openrouter`. Each vendor's own reference marks that field deprecated and names `max_completion_tokens`: the Moonshot chat reference ("已废弃,请参考 max_completion_tokens"), the `groq-sdk` 1.6.0 types, the xAI REST reference ("[DEPRECATED] ... in favour of `max_completion_tokens`"), and `@openrouter/sdk` 1.5.199. The adapter now uses one set of provider ids for the new field, and a test compares that set with the capability table so the two cannot drift again (the old test checked a source string).

Blast radius is small: the limit is sent only on the one retry after a cut-off reply, never on a first call. "Deprecated" is not "rejected", and nobody called these four, so the change is a move to what the vendors say is current. The other providers keep `max_tokens`; their SDKs say that is their field.

### 2.3 Gemini thinking tokens

Google's SDK types (`@google/genai` 3.8.0) report `thoughtsTokenCount` apart from `candidatesTokenCount`, and the pricing page says the output price includes thinking tokens. The adapter counted only the candidates, so output cost and the spend ceiling were under-counted whenever the model thought, the unsafe direction. It now adds both. If Google turns out to count thinking inside `candidatesTokenCount` already, this over-counts, which is the safe direction for a cap. A test covers it (10 + 4 + 30 thinking gives 34 output).

The price question closes too. Google's pages say the Gemini 3.6 Flash introductory price ($0.75 in, $3.75 out) ends 2026-12-31 and becomes $1.50 and $7.50 on 2027-01-01. The registry already holds the January price, so it over-counts for 21 more days and is right afterwards. A news item also says Google scheduled increases for 2027-01-01 for 3.8 and 3.6 Flash, which agrees. No change. The Vertex retirement date of 2026-11-19 is for Vertex only; the footnote says the Gemini API is a separate offering and models may stay accessible there.

### 2.4 `budget show` and `evidence sbom` skip the repository lock

Finding 8 of the plan status. The speed stage had two items 2 to 3 percent over budget (513 and 511 ms against 500). Both commands were missing from `READ_ONLY_COMMANDS`, so they took the lock and ran reconcile, which loads the TypeScript compiler.

Evidence read in the code. `evidence sbom` reads lock files and needs no Purix store; it writes only the file named by `--out`, the same shape as `evidence trailer`, which is already on the list. `budget show` reads one row. Its only write is `CREATE TABLE IF NOT EXISTS` the first time, and that statement already retries under SQLite contention (ADR-042; `budget_worktree.test.ts` exercises two processes initialising at once). So a lock-free `budget show` cannot corrupt anything, and a busy lock no longer blocks reading your own spend, which matters while a change is running.

Result: the speed stage on the rebuilt tree is **177 pass, 0 warn, 0 fail**.

### 2.5 The client-run harness patch (Session B)

Applied: all four script changes, as proposed (it applied cleanly on the merged tree, the four scripts pass `node --check`, and `generate-checks-page.test.mjs` passes 11 of 11). The reasons: a failed run was invisible in the support table although the plan says it must be listed as failed; no command could correct a row; the release check accepted Purix's own version as an agent's version; and Claude Desktop and VS Code could not be recorded at all.

Not run, on purpose: the `mark` command on the OpenCode row. The row is a real run (17 hook calls, all five checks true, 2026-11-03); only its version text is wrong. Marking it "not current" now would throw away a true result to fix a text field, and you are about to run OpenCode for real. Order that keeps the record honest: run the real-agent kit (guide Part 7), record the new row with the real version, then run

`node scripts\real-agent-kit.mjs mark opencode --date 2026-11-03 --not-current --reason "<why>" --clear-version`

and edit `README-017` as Session B suggests. Until then the preflight warns about the placeholder, as it should.

## 3. Settled by research, not applied

### 3.1 Known secret formats in a model reply (finding 1)

What happens: the reply is scrubbed of known secret formats at `llm/classify.ts` line 122, an event `secrets_scrubbed` is recorded, and the change continues with a placeholder where the key stood. That is the behaviour claim README-031 promises ("redacts known secret formats ... from every reply"), and it is tested.

Is it a hole? No. The secret never reaches a file; what lands, if anything lands, is the placeholder. Session C saw a "hold" where it expected a "refuse", which is a difference in how the stop is described, not a leak.

Should the scrub become a refusal? Not at that layer. The same function scrubs every reply of every call type, and `security/secrets.ts` says why its list is limited to distinctive shapes: a false match blocks a person's change. Turning a scrub hit into a hard stop would turn each false match into a refusal of unrelated work.

Recommended follow-up (small, not done): when the patch step stops after a `secrets_scrubbed` event in the same operation, say so in the stop message ("the model wrote what looks like a credential; Purix replaced it; nothing was written"). The event already holds the information. Until then, `bad-hardcoded-secret` stays a known gap in the corpus report, as Session C recorded it.

### 3.2 PD-7(b): exit code 6 for "nobody could answer"

Recommendation: do not apply `proposed/WP-3.2-code6.patch` as written.

Reason. The plan status records the answer to PD-1: a version is published, so names, codes and fields change only by addition. The patch moves existing exit codes (0 for the "Cancelled" sites, 1 for the refused-up-front sites) to 6. A script written against beta.5 that treats 0 as "the command did what I asked" would see a different number after the patch. `docs/NON_INTERACTIVE.md` lists about 14 such sites. The evidence for changing them is real (clig.dev and the repository's own Document 1 both say missing input should fail), which is why this is not a "never": it is a decision for the next version that is allowed to break, with a line in the release notes.

What can be done now, additively: define code 6 and its word in `EXIT`/`EXIT_WORDS` and `docs/EXIT_CODES.md` without using it at any existing site, and use it first only in code that does not exist yet (for example the MCP waiting-for-approval path). That makes the later move a small step. Not done here because the patch notes say the constant is shared by several sites, and a half-applied constant is worse than none.

### 3.3 PD-11: command naming

Recommendation: no renames now; improve help only (groupings G1 or G3 in `COMMAND_SURFACE-2026-12-07.md`). Reason: the same PD-1 answer. A rename removes a published name, and the file's own section 5 asks "whether PD-1's confirm for beta.5 changes the answer". It does. If you rename later, an alias with a printed notice is the additive form.

### 3.4 PD-15: `status --json` shape

Recommendation: leave the bare array exactly as it is, and add an enveloped form beside it, for example `purix status --json --envelope`, when a consumer asks for it. Reason: `OUTPUT_STABILITY.md` and `CLI_JSON.md` both say an array cannot take a new field without becoming an object, and PD-1 forbids changing an existing output. Nothing in the tree shows a consumer waiting for the envelope, so this stays a future addition.

### 3.5 PD-8 and PD-9: approval over MCP

Recommendation: accept the proposal in `MCP_APPROVAL_DESIGN-2026-12-05.md` section 3 as the rule. It rests on one fact, not on taste: with `input_required`, the "answer" arrives as ordinary arguments of a retried tool call, so any code that can call the tool, an agent loop included, can send `approve: true`. An answer alone therefore cannot count as a human approval. Class C (a person runs `purix approve <id>` in a terminal) must keep working unchanged, as the design says. Implementation (WP-4.5 to 4.8) needs the test the design names: an agent-supplied value never produces an accept, on every path. PD-9 and gate G2 are defined in the original plan, which I do not have; I cannot settle them and have not guessed.

### 3.6 PD-14: the MCP SDK

New facts, read from npm today: `@modelcontextprotocol/sdk` latest is still 1.32.2 (published 2026-10-23), with no 1.x release in the 48 days since; `@modelcontextprotocol/server` is at 2.5.0 (2026-12-08), and 2.0.0 shipped 2026-07-27. The MCP project's own post says that once v2 ships, "the TypeScript SDK will continue shipping v1.x bug fixes and security updates for at least six months". Six months from 2026-07-27 is 2027-01-27 by my arithmetic; the vendor gives no date. "At least" means the floor, not the end, but it is the only commitment on record.

Recommendation: schedule the v2 move as its own work item for January 2027, finishing before the 27th, using the vendor's codemod (`npx @modelcontextprotocol/codemod@latest v1-to-v2 .`) and then the steps on its migration page (Node 20 or later, search for `@mcp-codemod-error`, type-check, test). The 1.32.2 lockfile bump (`OPTIONAL-sdk-1.32.2...patch`) is a patch on the same line and can go in any time; it was not applied here because it changes the lockfile and needs a fresh install on your side.

### 3.7 PD-10 (output-schema tool list, `refused` as the default for unrecorded outcomes, `purix_adopt` left out)

Not settled. No evidence in the files I have bears on it beyond what the Phase 4 handoff already states. Recommendation: accept as built, since the plan marked WP-4.1 provisional on this decision only, and revisit if a real agent mis-reads an unrecorded outcome as a refusal. Say no if you disagree.

### 3.8 Can an MCP-only pass make a client "Supported"?

Recommendation: no. Keep "Supported" meaning a passing hook run. Reason from your own docs: with MCP only, an agent that uses its own edit tool is not stopped (README, Part 3 step 5 of the guide). A client labelled Supported on an MCP-only pass would promise more than Purix delivers for it. The harness now has a separate "MCP run" column, so Claude Desktop and VS Code, which have no hook, can show what they did pass without the stronger word.

### 3.9 The `latest` dist-tag, which is a real defect today

Read from npm today. `latest` points at `@purix/cli` 0.4.0-beta.3, `@purix/mcp-server` 0.4.0-beta.3 and `@purix/core` 0.4.0-beta.1; `beta` is 0.4.0-beta.5 on all three. I installed `@purix/cli` with no tag into an empty folder: it resolved cli 0.4.0-beta.3, mcp-server 0.4.0-beta.3 and **core 0.4.0-beta.5**, because the cli's dependency is `^0.4.0-beta.3` and npm takes the highest version that satisfies it. So a stranger who runs `npm install -g @purix/cli` gets a pairing nobody tested. It starts and indexes (I ran `--version`, `tier-status` and `index`), so it is not broken on its face, but it is an untested mix.

Recommendation: after the release gate (guide Part D, steps 2 to 5) passes for 0.4.0-beta.6, move all three `latest` tags to that version in one go. If you cannot publish soon, the fastest repair is `npm dist-tag add @purix/<package>@0.4.0-beta.5 latest` for the three packages, which needs your npm login and not a release. Pinning exact versions between the three packages (instead of `^`) in the next release would stop the mix for good; that is a package.json change in a release, not made here.

### 3.10 PD-3 and PD-4: the cap and the candidates for the live run

I can give a bounded estimate but not a measured figure, because no live run has happened. Assumption, stated so you can replace it: a case run is about 3,000 input and 1,000 output tokens across its calls. At $2 in and $10 out per million that is $0.016 per case run. The corpus has 40 cases, so a screening run is about $0.65 and a three-trial decision run about $1.95, per candidate. At Luna's prices it is a tenth of that.

Recommendation: `<CAP>` of **$5 per run**. That is about 2.5 times the decision-run estimate, so a retry-heavy run is not cut off, and the worst case for three candidates, two runs each, is 2 x 3 x $5 = $30, which is the number to approve. The dry run (`docs/internal/history/WP-0.4-RUN-SHEET-2026-12-09.md`, step 1) is free and prints the case count; the first real screening run replaces my token assumption with a measured one.

Candidates, using ids that vendor pages show as current today: Anthropic `claude-haiku-4-5-20251001` with `claude-sonnet-5` (the registry defaults; Anthropic's deprecation page lists both as Active, with tentative retirement not sooner than 2026-10-15 and 2027-06-30, nothing announced); OpenAI `gpt-6-luna` with `gpt-6.2-sol`; Gemini `gemini-3.6-flash`. Anthropic's page also lists `claude-haiku-5-5` and `claude-sonnet-5-5` as Active, newer models than the registry holds. Their prices and capability limits were not read in this session, so I did not change the defaults; adding them as extra candidates costs only the cap and would tell you whether to move.

## 4. Not settleable from here

1. **One real call per changed provider.** Run the WP-0.4 live run (or one `purix modify --dry-run` per provider) with usage logged and check four things: `gpt-6-luna` and `gpt-6.2-sol` accept the request; whether `cache_write_tokens` appears; whether Gemini's `candidatesTokenCount` already contains thinking tokens; whether the four providers accept `max_completion_tokens`.
2. **Conformance on a networked machine.** The Python `dependency_audit` fixture failed here only because the proxy refuses the OSV advisory service (HTTP 403). Part C of the guide runs it on GitHub.
3. **Windows, macOS, the GitHub workflows, and the real OpenCode and Codex runs.** The guide's Parts A to D and 1 to 8, in that order.
4. **The 25 error messages not yet fixed** (`docs/internal/history/ERROR_REVIEW-2026-12-09.md`). No new evidence this session; they remain a work item, not a decision.
5. **`PD-2`, `PD-5`, `PD-6`, `PD-13`, `PD-9` and gate G2.** Defined in the original plan, which was never uploaded.

## 5. Order I would take from here

1. Unzip the overlay over your folder (the earlier overlay can stay; this one contains everything). Run guide Part A (`node scripts\real-test-preflight.mjs --npm`), then Part B (`purix-04-run-all.mjs --serial --skip network`).
2. Part C: push the branch, read CI, and run the `network-audit` job once.
3. Decide in one line each: 3.2 (exit code 6), 3.3 (names), 3.9 (`latest`), 3.10 (cap of $5 and the candidates).
4. Run the live evaluation (section 4, item 1), then the guide's Part D release as 0.4.0-beta.6 with the new model defaults.
5. Run the real OpenCode and Codex tests (guide Parts 3, 4, 7), record the rows, then run `mark` for the old OpenCode row (section 2.5).

## 6. Verification record for this session

Unless marked otherwise, run on Linux (Node 22.23.5, 2 CPUs) on the merged tree.

| Item | Result |
| --- | --- |
| Test overlay applied | 9 files copied, 0 conflicts; smoke 6 of 6; connect-harness opencode and codex pass; preflight as predicted |
| `tsc --noEmit`, core and cli | clean; `eslint` on `src/llm`: 0 errors |
| llm test folder (core), after the edits | all pass inside the full core run below |
| Speed stage (commands, hooks, MCP) | 177 pass, 0 warn, 0 fail |
| `check-claims`, `generate-checks-page --check` | ok (215 claim rows) |
| Harness scripts | `node --check` clean on four scripts; `generate-checks-page.test.mjs` 11 of 11 |
| npm facts | read live today with `npm view`; the mixed-version install was run in an empty folder |
| Full suites after the edits | core 4603 (4600 pass, 3 skipped, 0 fail), cli 689 of 689, mcp-server 225 of 225; coverage gate 98.54 / 91.84 / 91.65 against 90 (one earlier detached run of the gate ended with exit 1 and no report, the rerun passed; cause not established) |
| Guards | eight repo guards, claims, checks page, exposure quotes, the three CI flows, smoke test: all pass |
| Not run | Windows, macOS, GitHub, any real model, any real agent, bubblewrap, `turbo` |
