# Handoff: fixes after the R10-Z merge, and the real-agent test pack (2026-12-05)

## What changed since base 12
- F1 fixed. The dependency lookup now runs before the security gate in `change --steps` (`entrypoints/change_set.ts`) and in create on the CLI and over MCP (`prefetchLookupForPlan` in `entrypoints/create_verify.ts`). Before, a dependency advisory in those doors read "not checked". Test: `entrypoints/lookup_wiring.test.ts` (4 tests; the create helper by behaviour with a stubbed fetch, the other three by source order).
- F2 fixed. `purix ingest` prints open security notes before the person is asked to apply the diff.
- F3 fixed. `purix ingest` says when a waiver for a rule it reads has ended. Three new process tests in `waived_dependency_advisory.process.test.ts`; a mutation that removes both fixes turns four of the six red.
- Stale statements fixed in `README.md`, `BETA_SCOPE.md` and five rows of `docs/claims.json`. They said a waived change and a coverage block were never run in a real process. They now say real child processes on Linux with a faked model, never a real model. R7Y-README-17 moved from "not run" to "ran in a real process, faked model".
- The real-agent test pack is a separate file, `PURIX-REAL-AGENT-TEST-PROMPTS.md`, outside the code zip.

## Left as it is, on purpose
- `entrypoints/modify.ts` prints a warning when a manifest file is missing on disk. Seven callers use `readComponentFiles`; returning the missing list to all of them is a wider change than this merge should make. It is stderr, and it does not touch MCP's stdout.
- `verify/tests.ts` and `sandbox/sandbox.ts` print once to stdout and once to stderr each. Folding them would change a stream or hide a call from the single-point check.
- R1 stays at 38.

## What ran on this tree (Linux, faked model, no bubblewrap)
Builds with emit (core, mcp-server, cli), all nine repo checks (cycles 362, exports 135, single-point R1=38, env-docs 33, tool-boundary 742, claims 199 rows, checks page, version check 24), core suite 4,487 tests with 4,484 passing and 3 skipped plus 19 of 19, mcp-server 192 of 192, ESLint 0 errors.

## Not run
Windows (the founder's earlier run was cut by Ctrl+C and only one of 36 failures was seen), macOS, real bubblewrap, a real model, the full home-leak sweep, the speed gates. The real-agent pack covers the ones a real machine can answer.
