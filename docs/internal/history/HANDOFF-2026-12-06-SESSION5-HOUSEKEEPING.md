# Handoff, 2026-12-07: round 2, session 5 (housekeeping H-4, H-8, H-7, H-3)

Base: `packages.zip` only. The `packages.zip` that session 5 was given already contains the Phase 0 to 4 merge (it has `docs/internal/history/HANDOFF-2026-12-06-PHASES-0-4-MERGE.md` and 199 claim rows); the separate overlay zip named in the session prompt was not attached and was not needed. Delivered as patches against that tree, no git history, no commit claimed.

The plan attached to this session is `rev2`, not `rev2-final`, and has no section 10a or H-items. The four items were done from the session prompt and from the code.

## Status

| Item | Status | What exists | What is left |
| --- | --- | --- | --- |
| H-4 | Done | Six `PURIX_*` variables in `docs/ENVIRONMENT.md`; `scripts/check-env-docs.ts` now finds `env.PURIX_X` and `env["PURIX_X"]` reads in core, cli and mcp-server; tests; removing a row makes the check fail (shown) | PATH and PATHEXT (read from a snapshot in `doctor/protection_facts.ts`) and `PURIX_TIER_<CALL>` (built at run time) are still not in the doc, see below |
| H-8 | Done for the four named sites | `tokens.ts` is the only definition; `runner.ts`, `dry.ts`, `l2/dry.ts` import it; a guard test | A fifth copy exists in `scripts/eval-l2.ts` (optional patch, not applied) |
| H-7 | Done | 13 new claim rows, evidence added to `R7Y-README-19`, `WHAT_PURIX_CHECKS.md` regenerated | The six price rows stay `unverified`; see "What is unverified" |
| H-3 | Done (cause found, nothing changed in the repository) | Cause and workaround below | Mian decides what to do about it |

## H-4: why the check missed the variables

`llm/context/config.ts` reads `env.PURIX_CONTEXT_PACK` and five others from a parameter (`loadContextConfig(env = envSnapshot())`). `check-env-docs.ts` found names in three ways: the tuples in `platform/env.ts`, `process.env.X` and `process.env["X"]` in cli and mcp-server, and nothing in core except those tuples. A property read on a parameter named `env` matched none of them, and core's source was not scanned.

Six variables were undocumented, not four: `PURIX_CONTEXT_PACK`, `PURIX_CONTEXT_FULL_MAX_TOKENS`, `PURIX_CONTEXT_FOCUSED_MAX_TOKENS`, `PURIX_CONTEXT_NEIGHBOR_MAX_TOKENS`, `PURIX_PROJECT_CONTEXT`, `PURIX_PROJECT_CONTEXT_MAX_TOKENS`. The rows are in a new section "Read from the environment snapshot", placed before "Names that come from data". Session 3's `PURIX_NO_INPUT` row goes at the end of the last table of the file, away from my hunk.

The new check (`snapshotNamesInSource`) looks for a `PURIX_` name read as a property of any identifier, dotted, bracketed or with `?.`. Its limits, stated in the script: only names starting with `PURIX_`; names built at run time are not found; the folder `test-support/` is skipped (it only sets `PURIX_REAL_HOME` and `PURIX_REAL_USERPROFILE` for the test runner, and nothing in shipped code reads them). Variable count in the check output went from 33 to 39.

One extra file was edited: `docs/CONTEXT_MAP.md` said these variables were "not listed in `docs/ENVIRONMENT.md`" and that the check did not catch it. That sentence became false, so it was corrected. No other session owns that file.

Found and not changed:
- `PATH` and `PATHEXT` are read from a snapshot in `doctor/protection_facts.ts` and are in neither the doc nor the check.
- `router.ts` builds `PURIX_TIER_<CALL>` names at run time. `docs/EVAL_L2.md` says all variables it uses "are already in ENVIRONMENT.md"; `PURIX_TIER_*` is not. A rule row under "Names that come from data" would settle it.

## H-8: one definition of 3.5

The three eval sites now import `CHARS_PER_TOKEN` from `llm/context/tokens.ts`. The value is unchanged. The expressions are unchanged (`runner.ts` does not round, `dry.ts` rounds up, as before).

Before and after, same inputs:
- L2 dry run (`eval-l2 --dry --budget-usd 1 --trials 2`): records identical once `latencyMs` is removed. Two untouched runs also differ only in `latencyMs`, so that field is noise.
- L1 dry run: a naive before/after run DIFFERED (257 records before, 247 after: a different case set), and the cause is not the divisor. `eval-l1` builds its cases from `packages/core/src`, so editing a source file changes the cases. With the corpus frozen (a copy of the untouched `core/src`, passed with `--source`, at the same relative path in both trees), old code and new code give 263 identical records and a byte-identical report.
- Tests: `eval.test.ts`, `l2.test.ts`, `context.test.ts` and `context_map.test.ts` give 103 run, 103 pass, 0 fail before and after (the new guard test is separate).

A fifth copy exists: `scripts/eval-l2.ts` line 175 divides by a literal `3.5` in the live-path cost estimate (not used by the dry run). It is outside this session's files, so it is in `OPTIONAL-H-8b-eval-l2-script.patch`, not applied. Test files also hold their own `3.5` figures (for example `result_line.test.ts`); they will need the same treatment when WP-1.4 changes the value.

## H-7: claim rows

199 rows before, 212 after. Rows `S6.10`, `S2.13` and `S1.6` named in the prompt are not ids in `claims.json`; the new rows cite their subjects in `where`. New rows use `docs/claims.json` as their `source`, as `A4-1-ENV-ALLOWLIST` does, so their text is checked against the file that holds it. The only existing row touched is `R7Y-README-19`, which got two evidence entries (`change_steps.waivers.process.test.ts`, `sandbox_waivers.test.ts`).

Seven rows are tests and a run (waiver in `change --steps`, ingest advisory, lookup order, sandbox waiver limits, coverage accepted, single-point R1, SDK 1.32.1). The process tests were run on 2026-12-07: 30 of 30 pass, none skipped; the core files 13 of 13. The SDK row is `simulated`: the installed SDK's constants were read, and a hand-written `initialize` offering 2026-07-28 to the built server returned 2025-11-25.

`docs/WHAT_PURIX_CHECKS.md` is generated from the register, so `pnpm checks-page:check` failed until it was regenerated. It is in the patch. It will conflict with any other session that adds claim rows: after merging, drop my hunk and run `node scripts/generate-checks-page.mjs`.

## What is unverified

- The six price rows (`H7-PRICE-*`) are `unverified`. The shell cannot reach vendor hosts, so the pages were read with WebFetch, which summarises with a small model and returns quotations. The OpenAI copies were stored on 2026-11-29 (`gpt-4.1-mini`) and 2026-12-03 (`gpt-4.1`), not fetched live. The Google quotes come from Google's launch post of 2026-07-21 (stored 2026-12-06), not from the page the registry names (`whats-new-gemini-3.6`), which could not be opened. The quotes are cut at about 125 characters by the tool.
- All six figures in `providers.ts` matched what was returned. Differences from the WP-1.3 handoff: Anthropic's page, asked for a footnote about Sonnet 5 pricing, returned none (the handoff recorded a "$3/$15 rise will not occur" footnote); the Vertex introductory price for Gemini 3.6 Flash was not found. Both are WP-1.2's to settle (session 1).
- Both `gpt-4.1` and `gpt-4.1-mini` show "Deprecated" on the pages read. Nothing was changed (PD-12 is Mian's).
- Anthropic cache-write prices read from the page: Haiku 4.5 $1.25 (5 min) and $2 (1 hour); Sonnet 5 $2.50 and $4. The code does not price them (WP-1.3).
- The price rows quote strings from `providers.ts` as evidence. If session 1 changes those lines, the evidence strings must follow, or `check-claims` will fail on purpose.
- The F2 and F3 mutation claim of `HANDOFF-2026-12-05-R10-MERGE7.md` (removing the fixes turns four of six tests red) was not re-run.
- Full core suite: untouched base 4564 tests, 4561 pass, 0 fail, 3 skipped; patched copy 4569, 4566, 0, 3 (the 5 extra are the new guard test). The cli and mcp-server test suites were not run: no cli or mcp-server source changed. `pnpm lint` and `node scripts/smoke-test.mjs` were not run (H-6 is the merger's).

## H-3: why `turbo run build` and `pnpm typecheck` fail with "Exec format error"

Cause: the root `package.json` pins `"packageManager": "pnpm@12.4.1"`. The container's global pnpm is 10.28.0, so it switches to a copy under `/root/.local/share/pnpm/.tools/pnpm/12.4.1/`. In that copy `bin/pnpm` points at `node_modules/pnpm/pnpm`, which is a text file, not a program: the shebang-less `sh` placeholder that pnpm's `install.js` is meant to replace with the native binary. That script did not run in this container (the real ELF is present at `node_modules/@pnpm/exe.linux-x64/pnpm`, unused). A shell or glibc `execvp` retries such a file under `sh`; turbo spawns it directly and gets ENOEXEC.

Evidence: `strace -f -e trace=execve` on `turbo run build --filter=@purix/core` shows `execve(".../.tools/pnpm/12.4.1/bin/pnpm", ["...", "run", "build"]) = -1 ENOEXEC (Exec format error)`, followed by the shell fallback. The turbo binary (`@turbo/linux-64`, ELF x86-64, matches `uname -m`) is not the problem. Not a line-ending, shebang-in-repo or architecture problem in the repository.

Workaround, no repository change: set `npm_config_manage_package_manager_versions=false` so pnpm does not switch. With it, `pnpm typecheck` (5 of 5 tasks) and `pnpm build` (3 of 3) pass through turbo. Use it only for turbo commands: `pnpm install --frozen-lockfile` must run under the pinned 12.4.1, because the lockfile is multi-document and pnpm 10.28 rejects it ("ERR_PNPM_BROKEN_LOCKFILE"). Mian decides whether to document this; no repository file was changed.

## What Mian must decide

- Apply `OPTIONAL-H-8b-eval-l2-script.patch` or leave it for WP-1.4.
- Whether to add `PATH`, `PATHEXT` and a `PURIX_TIER_<CALL>` rule row to `docs/ENVIRONMENT.md`, and widen the check beyond `PURIX_` names.
- PD-12 (deprecated OpenAI defaults) and the price disagreements, with session 1.
