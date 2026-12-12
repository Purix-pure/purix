# Handoff: merge of round 4 (E2, K, L, M) into merged base 5 (2026-11-29)

Start: `packages.zip` + `purix-merged-base-4-2026-11-29.zip`, then the four round 4 overlays. Result: `purix-merged-base-5-2026-11-29.zip` (216 files that differ from `packages.zip`). Unzip it over a fresh `packages.zip`.

## Checks before merging
- The four overlays share no file with one another (every file of every overlay listed and compared).
- Eight files were changed by base 4 and by an overlay (E2: `docs/ENVIRONMENT.md`, `sandbox.ts`, `python_test_integrity.ts`, `tests.ts`, `verify.ts`; K: `lifecycle.ts`, `lifecycle_ingest.ts`, `server.ts`). In each the overlay holds base 4's changes plus its own.

## What the merger changed
1. `core/src/entrypoints/review_stage.ts` line 140: `coverageSettings(undefined, policy)` instead of `coverageSettings()`, so the summary line uses the policy profile (E2 moved the coverage policy there; K's handoff asked for exactly this).
2. `packages/core/package.json`: export `./manifest/commit_change_set` (`check-core-exports.mjs --write`, 130 subpaths).
3. `scripts/single-point-baseline.json`: lowered by `check-single-point.ts --update` (R1 100 to 82).
4. `docs/compliance/CHANGELOG.md`: fragments of E2, L, M folded in, plus one written for K (K sent none). `docs/compliance/fragments/` is empty again.

## What ran (Linux, faked model)
Typecheck clean in core, mcp-server, cli. Guards all pass (cycles 348 files, 0; exports 130; single-point R1=82; env-docs 33; tool-boundary 702 files, 0; artifacts; checks page 24 of 24; version check). Core suite via the repo's runner with an isolated home and Jest 30, Mocha 12, Vitest 3.2.7: 4,255 tests, 4,252 pass, 3 skipped, 0 fail; second pass 19 of 19. mcp-server 191 of 191. cli 491 of 491 (after building the CLI). ESLint on the 175 changed or new TypeScript files: 0 errors, 53 warnings.

## Not run
Speed gates, root `pnpm test` and `pnpm run lint` (turbo failed to start here: "Exec format error"), Vitest 5 by the merger, Windows, macOS, a real model, a real GitHub runner, bubblewrap, real Semgrep.

## Open wiring (assigned in the plan, round 5)
- `landVerifiedChangeSet` (N1) replaces the modify-only default of N2's seam: one line.
- `--override-coverage` flag and printing `coverageDecision.message` (N2).
- `baselineFromBefore` in `commit_and_cascade.ts` (N1).
- No test runs L's verified set into M's landing. N2 adds the first.
