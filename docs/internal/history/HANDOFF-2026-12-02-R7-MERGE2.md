# Handoff: merge of sessions S and Y into merged base 8 (2026-12-02)

Start: `packages.zip` + merged base 7, then `purix-R7-S-changes.zip` and one of two `purix-R7-Y` zips. Session X had not delivered.

**The two Y zips.** Both are session Y's work on the same five files, built on base 7, with different content (`purix-r7-Y-2026-12-01_1.zip` and `purix-R7-Y-2026-12-01.zip`). Only one can be used, because both rewrite the same files and `docs/claims.json` row by row. I tried both on the merged tree. Both pass the checks page, version check and claims check. The one named `purix-R7-Y-2026-12-01.zip` was taken: 0 unmapped README sentences against 4 for the other, 50 new register rows against 44, 69 test files run (791 pass) against 54 (626 pass), and the trust gate, dependency check and pin caveats rewritten. Findings that only the other Y reported are carried into the plan: `purix waive add` prints success for rules nothing reads, and `SETUP.md` repeats the private-repo claim.

**S is additive.** Its two changed core files (`sandbox/sandbox_exec.ts`, `language/providers/python.ts`) differ from base 7 by 57 and 13 lines with 3 and 4 lines removed. Nothing else in the tree changed them.

**Merger edits.**
- Y wrote "no run with real bubblewrap is on file" in README, BETA_SCOPE and five register rows (README-026, R7Y-README-01, -23, -29, R7Y-BETA-02). S's handoff records real bubblewrap runs on 2026-12-01. Those sentences are rewritten from S's handoff, keep the limits (one machine, one small project, no macOS, real pyenv, conda or uv not tried, the proof scripts are not in the suite), and cite S's handoff and test files as evidence. Levels on those rows moved to "ran against a real tool".
- `docs/claims-baseline.json` lowered 15 to 0 (`check-claims.mjs --update`). `docs/WHAT_PURIX_CHECKS.md` regenerated.
- Changelog fragments R7-S and R7-Y folded into `docs/compliance/CHANGELOG.md`; Y's "never ran real bubblewrap" clause adjusted.
- No other code touched.

**Ran on the merged tree (Linux, faked model; bubblewrap is not installed on this machine, so S's real-bubblewrap results are S's, not re-run here).** Builds in order core, mcp-server, cli: clean. Boundary, cycles (361 files, 0), exports (134), single-point (R1=75), env-docs (33), tool-boundary (734 files, 0), claims, checks page, version check (24): pass. Core suite with the repo runner: 4,450 tests, 4,447 pass, 0 fail, 3 skipped (4,433 before plus S's 17), second pass 19 of 19. mcp-server 191 of 191. cli 506 of 506. ESLint on S's 7 TypeScript files: 0 errors, 6 warnings. Home-leak sweep on `src/tools`, `src/sandbox`, `src/language/providers`: 45 files, 0 left behind.

**Not run:** the full home-leak sweep, `pnpm typecheck` through turbo (fails here with "Exec format error"; tsc was run per package through the builds), real bubblewrap, Windows, macOS, a real model, Gitleaks, OSV-Scanner, `release-binary` against a real host.

**Open, with the file to change.**
- `purix waive add` (`packages/cli/src/cli/commands/waive.ts`) prints a success message for `security:`, `trust:` and `diff_budget` rules that nothing reads. It should warn until S6.10 lands.
- Old wording remains in `SECURITY.md` (says `purix audit` can miss pnpm advisories), `SETUP.md` (private-repo pnpm claim), `AGENTS.md` and the `package.json` descriptions ("in a sandbox", "anything risky").
- The checks-page generator names README-027 in its Isolation headline; README-027 is now a reassurance. Needs a generator change.
- README still has 8 em dashes from older text.
- Y's evidence strings are partly keyword-level: the claims gate proves a file contains a word, not that it asserts the claim.
- S6.10, receipt wording, real-process create step and override runs (session X) are still open.
