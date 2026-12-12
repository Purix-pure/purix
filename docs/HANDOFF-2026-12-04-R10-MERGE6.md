# Handoff: merge of R10-Z onto base 11, with the test pass (2026-12-04)

## Result
Base 12 = base 11 + R10-Z + two small fixes found while testing. The first file listed in R10-Z's handoff for the testing session (`docs/SESSION-PROMPT-R10-TEST.md`) was not shipped: this merge ran that pass.

## What ran, on this exact tree (Linux, faked model, no bubblewrap)
- Build: core, mcp-server and cli with `pnpm run build` (emit to dist), then typecheck. Earlier in this merge only a no-emit typecheck had run, so cli and mcp-server had been testing a stale core dist; every number below is from after the real build.
- Core suite, repo runner: 4,483 tests, 4,480 pass, 0 fail, 3 skipped, plus 19 of 19.
- mcp-server: 192 of 192. cli: 547 of 547 (about 7 minutes on 2 CPUs).
- Boundary, cycles (362, 0), exports (135), single-point (R1=38), env-docs (33), tool-boundary (741, 0), claims (199 rows), checks page, version check (24): all pass.
- ESLint on the seven touched files: 0 errors, 6 warnings (existing `any`).
- Each new process test file three times: 3 of 3, 8 of 8, and 5 of 5 for the core file, no flake.

## Mutation checks
- (a) `remainingReasons` returns nothing: `waiver_remaining_reason.test.ts` test 1 goes red. Good.
- (b) `waiveSecurityAdvisories` honours nothing: the live-waiver test goes red. Good.
- (c) coverage policy never blocks: all 8 tests stayed GREEN. The tests returned early when the output had no "coverage policy" text and printed a note. Fixed: they now throw unless `PURIX_TEST_NO_COVERAGE=1`. With the fix, mutation (c) turns both doors' first tests red and the unmutated run is 8 of 8. In the unmutated run the policy text was present, so the first test asserts real output.

## Fixed
- `coverage_override.process.test.ts`: the vacuous pass above.
- `verify/stopped_runs_remainder.test.ts`: `runToolIsolated gives a stopped result...` used `sh -c kill -9` without the POSIX guard. A Windows run (pasted by the founder) showed it failing.

## Windows run, from the founder's paste
The run was cut by Ctrl+C after about 26 minutes ("Interrupted while running", "Terminate batch job"), which cancelled 24 test files and the cli run; those are not failures of the code. 36 tests failed in the visible part; only one is named in the tail that was pasted (the one fixed above). The other 35 need the top of the log. To rerun on Windows: `cd E:\test\purix\packages\core; pnpm test 2>&1 | Tee-Object core-win.log` and let it finish, then the same in `packages\cli`; send the `not ok` or `✖` lines.

## Not run
F1 to F3 from R10-Z (open, neither confirmed nor refuted). Output equality through `purix change` and `modify` with and without a partial waiver at process level (covered at unit level by `waiver_remaining_reason.test.ts`). Windows, macOS, real bubblewrap, real model, full home-leak sweep, speed gates.

## Left open from R10-Z
F1 (lookup not run in `change --steps` and create), F2 (open advisory printed after landing on ingest), F3 (expired waiver not reported on ingest), `modify.ts` `readComponentFiles` data return, the stderr and stdout pairs in `verify/tests.ts` and `sandbox/sandbox.ts`, the rest of the single-point baseline (R1=38). Claims rows S6.10, S2.13 and S1.6 could cite the new tests.
