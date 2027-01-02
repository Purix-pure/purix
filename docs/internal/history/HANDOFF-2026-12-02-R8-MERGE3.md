# Handoff: merge of session X (partial) into merged base 9 (2026-12-02)

Start: `packages.zip` + merged base 8, then one X zip. Three X zips arrived (`purix-R8-X-over-base8-and-packages.zip`, `purix-R8-X-partial3.zip`, `purix-R8-X-partial5.zip`). They are three snapshots of one session: the first holds task 1 only, the second tasks 1 to 3, the third tasks 1 to 5, and every file in the earlier ones is in the later one (the handoff text is the only file that differs). Only `partial5` was applied.

**What X delivered.** Task 1 (S6.10): the audited waivers are wired into `modify`, a change set and both ingest doors through the new subpath `gates/waiver_wiring`. Task 2: a landed set records one `verification_pass` (N2 item C), the set's summary prints once (item D), receipt wording for a set. Task 3: five real-process tests (a create step and the three override flags through `--steps`). Task 4 (S1.6, in part): single-point R1 75 to 53, by one print helper per file in six files. Task 5 (S6.15): `purix waive add` warns for rules nothing reads. Task 6 (S7.4) was not done.

**Merger changes.**
1. `packages/core/package.json`: exports regenerated (135 subpaths, the new one is `./gates/waiver_wiring`). X's handoff named this as required.
2. `packages/mcp-server/src/trustgate_floor_wiring.test.ts` rewritten. It is a source-scanning guard and it failed (2 tests) because X moved the trust decision and the floor into `decideTrust`, so a bare `evaluateTrustGate(` and `applyDeterministicFloor(` are no longer in `server.ts` or `modify_pipeline.ts`. X had not run the mcp-server suite. The guard now requires that a door decides only through `decideTrust`, never through a bare gate or a separate floor, that each decision is followed by `recordTrustGateDecision`, and that `decideTrust` itself still reaches `applyDeterministicFloor`. Its intent is kept.
3. `packages/cli/src/cli/commands/waive.ts` and its test: X's warning said nothing reads the rule `coverage`, but the coverage policy does (`verify/coverage_policy.ts`). `coverage` is now silent and the message lists it.
4. `packages/mcp-server/src/server.ts` line 1857: `let` to `const` (an ESLint error in X's change).
5. Docs, because X did not do task 6 and task 1 made them wrong: README "waivers" item, "built but not yet run" paragraph and the create-step sentence; BETA_SCOPE waivers line; WINDOWS (the waiver line and the list of items not live); claims rows R7Y-README-12, -16, -19, -25 and R7Y-BETA-01 (text, evidence, note), F03-08 evidence string (`holdForInjection(d, injectionSeen)`); checks page regenerated; claims baseline stays 0.
6. Changelog: X's fragment was a stale partial-1 text, so I wrote the round 8 X section from the handoff and the tests and removed the fragment.

**Ran on the merged tree (Linux, faked model).** Builds in order core, mcp-server, cli: clean. Boundary, cycles (362 files, 0), exports (135), single-point (R1=53), env-docs (33), tool-boundary (738 files, 0), claims (199 rows, 0 unmapped), checks page, version check (24): pass. Core suite with the repo runner: 4,471 tests, 4,468 pass, 0 fail, 3 skipped, second pass 19 of 19 (4,450 before plus X's 21). cli 517 of 517 (506 before plus 11). mcp-server 192 of 192 (191 before plus 1 test in the rewritten guard). ESLint on X's 27 TypeScript files: 0 errors, 7 warnings.

**Not run:** the full home-leak sweep, speed gates, Windows, macOS, real bubblewrap on this machine, a real model, a waived change in a real process, a coverage block lifted through the real CLI, Gitleaks, OSV-Scanner.

**Open, with the file.**
- Security waivers are applied by the doors to the advisories they show. The security gate in `sandbox/sandbox.ts` (~line 234) still passes none; X suggests `runSecurityGate(..., { ...dependencyGateOptions(), waivers: projectWaivers(targetDir) })`.
- The floor now applies per modify step in a set, so a step's reason may name the floor. A behaviour change nobody decided on.
- S1.6 "one print helper per file" keeps the console calls in core, it does not return data. Left: `verify/tests.ts`, `sandbox/sandbox.ts`, `commit_and_cascade.ts`, `manifest/store.ts` (10).
- Old wording left: `SECURITY.md`, `SETUP.md`, `AGENTS.md`, the `package.json` descriptions, the checks-page headline naming README-027.
- README still has 8 em dashes from older text.
