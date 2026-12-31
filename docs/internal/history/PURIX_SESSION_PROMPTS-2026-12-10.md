# Purix: session prompts for the remaining work (10 December 2026)

Attach to every session: the current code (`packages.zip` with `purix-changed-files-2026-12-10.zip` applied), the updated plan, and Document 1. Paste the common block first, then one session prompt.

## Common block

```text
You are working on Purix 0.4.0-beta.5, which is published: names, exit codes and JSON fields change only by addition.
Read plan sections 0, 1, 2 and 11, then your work packages and the Document 1 sections they name.

Research before you decide or build. Read the code in full, then check every outside fact (vendor APIs, model ids,
prices, deprecation dates, protocol and SDK behaviour, client formats) on current first-party pages. Record the URL
and the date read. Do not rely on memory or on figures in the plan. Search for how comparable tools solve the same
problem and for known failures. Say plainly what you could not verify.

Decisions: do not hand me a bare question. Give the options, the evidence, what each costs, what cannot be undone,
and one recommendation. Write it in docs/DECISIONS.md. Apply nothing until I answer.

Rules: do not weaken TrustGate, the compiler, the security gate or diff approval. Fake models unless I give a key
and a spending cap. Show the full diff. Never report a check you did not run. End with docs/HANDOFF-<date>-<id>.md
(status, files changed, command output, not verified, decisions needed) and a zip of changed files only.
```

## Order

| When | Sessions |
| --- | --- |
| Now, in this order | 1, then 2 (must land well before 14 January) |
| Now, in parallel | 3, 4, 5 (decision research) |
| After your answers | 6, 7, 8 |
| When you have keys and a cap | 9, then 10, then 11 to 16 |
| When you have the machines and clients | 17, 18 |
| Last | 19, 20, 21, 22 |

Sessions 6, 7, 8 and 22 can touch the same files. Merge each before starting the next that overlaps.

## What only you can supply

- API keys and a spending cap (sessions 9 to 16, 18, 19)
- A Windows machine, and macOS if you can borrow one (17)
- The agent clients themselves (18)
- A GitHub secret and repository variables (18)
- The `proposed/` folder, if you still have it
- Any real intents that failed for you (9)
- Yes or no on each recommendation

## Session 1. Verify the merged tree

```text
Verify the 10 December tree before anything is built on it. Run the full check set in plan section 2 plus all CLI test files, core tests, coverage, speed (scripts/speed-test.mjs) and language conformance. Split long runs. Confirm the lifecycle.ts lazy import brings the five help pages inside budget. Search packages.zip and all handoffs for the proposed/ patches; if they are gone, list each one and whether it can be rebuilt from its notes. Find why benchmark/ and proposed/ were missing from the zip (check scripts, ignore files). Fix only failures caused by the merge; report the rest.
```

## Session 2. Models and registry before the OpenAI shutdown (PD-12, WP-1.1, WP-1.2)

```text
Research current model ids, prices, deprecations, output-limit field names and thinking-token reporting for Anthropic, OpenAI, Gemini, moonshot, groq, xai and openrouter. Update the 9 December model addendum. Recommend PD-12 defaults for all three main providers, with what gpt-6-luna changes in request parameters. After my yes: apply edits E1 to E8 (E3 and E4 together), add GPT-6 capability records, fix open findings 2 and 3, regenerate the checks. These defaults are provisional until sessions 9 and 13 measure them.
```

## Session 3. Decision research: evaluation and money (PD-2, 3, 4, 6, 20)

```text
Estimate from the 40 cases and current prices what one screening run and a three-trial run cost per candidate model. Recommend a per-run and per-week cap, the models to test, whether 40 cases are enough to compare two settings (state the statistics), whether the "estimate" label for unknown prices is enough, and whether to build --keep-replies for synthetic cases. No code.
```

## Session 4. Decision research: public surface (PD-7b, 8, 9, 10, 11, 14, 15, WP-4.5, WP-4.8)

```text
Research the current MCP specification and SDK releases, how mature CLIs signal "approval needed", and how other MCP servers handle overlapping tools and multi-step changes. Review the WP-4.5 approval design and the WP-4.8 policy text. Give one recommendation per decision, marking the one-way ones. No code.
```

## Session 5. Decision research: safety and product (PD-13 early view, 16 to 19, 21)

```text
Reproduce open finding 1 with a fake model, with and without isolation if available, and say whether a secret can land unasked. Recommend on refuse versus hold; the client-run harness patch and what "Supported" may claim; the structuredContent patch; making budget show and evidence sbom lock-free (check for any write on those paths first); and whether OpenTelemetry export is worth building. Note what evidence a planner decision will need. No code.
```

## Session 6. CLI contract close-out (WP-3.1, 3.2, 3.4, 3.6, PD-19)

```text
Apply my answers: code 6 (rebuild the patch from the handoffs if missing), status --json, lock-free commands. Add the create --json success-path test, put the five inline schemas in the snapshot, fix the 25 remaining messages and the cli.ts catch-all using the proposed texts in docs/internal/history/ERROR_REVIEW-2026-12-09.md, and add the shared escalate_harness test helper. Check gate G3.
```

## Session 7. MCP contract close-out (WP-4.1, 4.3, 4.5, 4.8, 4.9)

```text
Apply my answers: freeze the output schemas, change or deprecate tool descriptions, implement the approved approval design (the terminal fallback must keep working), move the SDK, finish the WP-4.8 policy and WP-4.9 step 3, update the fingerprint once. Run smoke-test. Check gate G4.
```

## Session 8. Safety fixes (PD-16, 17, 18)

```text
Apply my answers on the secret gap, the client-run harness and the structuredContent patch, with a test that fails before each fix. Fix the OpenCode version field. Update docs/MCP_RESULT_EXPOSURE.md.
```

## Session 9. Baseline run (WP-0.1 rest, WP-0.4, gate G0)

```text
Needs my keys and cap. Re-read the run sheet and confirm model ids and prices are current. Add any real failed intents I give you, and --keep-replies if approved. Screening run first, then three trials. Write the baseline document, commit the regression set, and read the failures.
```

## Session 10. Token calibration (WP-1.4, gate G1)

```text
Run calibrate-tokens on the baseline data, commit factors as data, add the model argument, run the eval before and after. Close gate G1 or list what blocks it.
```

## Session 11. Schema-constrained output (WP-2.1)

```text
Research each vendor's current structured-output rules and known failures. Build as WP-2.1 states, run paired off and auto, apply the PD-5 rule per provider.
```

## Session 12. Prompt caching and project notes (WP-2.2, WP-2.3)

```text
Research current caching rules, floors, lifetimes and write and read prices. Measure caching on a repair loop and a five-step change set. Then test the three project-notes variants. Adopt only what the stated rules allow. Report the two separately.
```

## Session 13. Tiers, limits and effort (WP-2.4, WP-2.6, PD-12 final)

```text
Measure low against high tier for classification and repair, set output limits from the 99th percentile, compare effort settings, then recommend whether to keep or change the provisional defaults from session 2.
```

## Session 14. Confidence calibration (WP-2.5)

```text
Build both tables from the baseline trials: stated confidence and agreement across trials. Research what current evidence says about each. Do not change TrustGate thresholds.
```

## Session 15. Failure-driven prompt changes (WP-2.7)

```text
Group baseline failures by cause, make one smallest change per commit, keep it only if the group improves and the regression set holds. Add the vague-input cases. Stop when a round fixes nothing.
```

## Session 16. Close gate G2

```text
Check every Phase 2 package was adopted by its rule or left off with a reason. Revisit CE-3, CE-7 and CE-9 only if the results point to them. Record gates in docs/GATES.md.
```

## Session 17. Real-machine pass

```text
Give me exact PowerShell steps, one block at a time, to run the full suite, speed, conformance with network access and the terminal approval prompt on Windows, then isolation on Linux or WSL with bubblewrap so a good change can be seen landing. Diagnose what I paste back. Never mark a run you did not see.
```

## Session 18. Real clients and scheduled eval (WP-5.2, 5.5, 5.6 live)

```text
Re-check each client's current config and hook format. Walk me through the five client scripts one at a time and record results, failures included, through the harness only. Then set up the GitHub secret and variables, run eval-l2-live once, save eval/l2-baseline.jsonl, and run the paired corpus live under the cap.
```

## Session 19. Change-set steps tool (WP-4.7)

```text
Needs gate G2 and my yes on PD-9. Build the experimental tool with all-or-nothing behaviour and docs/CHANGE_SETS.md.
```

## Session 20. Planner evidence (WP-5.3, PD-13)

```text
Needs session 19. Measure on the tested models with at least 20 cases per number, research how current agents handle multi-step edits, and recommend keep deferred, proposal-only planner, or not needed. Build nothing.
```

## Session 21. Release

```text
Check all gates and standing checks. Recommend the version number and dist-tag, given that purix_index no longer returns components and approve and deny failures moved to stderr. Review those two against the additive-only rule and say if they break it. Write the changelog and the release steps. Publish nothing.
```

## Session 22. Split lifecycle.ts (optional, after release)

```text
Move runCreate and runModify into their own files, loaded only when their command runs; keep exports that tests and change.ts use. No behaviour change. Measure help time and test time before and after, and try running tests against the built CLI and splitting the test file.
```
