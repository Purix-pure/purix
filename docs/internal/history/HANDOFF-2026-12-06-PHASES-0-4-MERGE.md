# Handoff, 2026-12-06: merge of the Phase 0, WP-2.8, WP-3.1 and Phase 4 sessions

## Status: merged tree builds, passes the guard scripts and lint, and passes the core and mcp-server tests. the CLI tests pass too.

## What went into the tree (in this order)

1. `packages.zip` (the original).
2. The delta and WP-1.3 and WP-4.0 overlay of 2026-12-05 (`purix-merged-overlay-on-packages-2026-12-05.zip`).
3. `purix-phase4-delta-on-merged-overlay-2026-12-05.zip` (Phase 4, WP-4.1 to 4.8).
4. `purix-phase0-2.8-3.1-changed-files.zip` (WP-0.1, 0.2, 0.3, 2.8, 3.1), applied in full.

**Not applied: `purix-phase0-changes.zip`.** It builds WP-0.1 to 0.3 a second time, on the original without WP-1.3. Reasons and the line-by-line check are in `docs/internal/history/DUPLICATES-2026-12-06.md`, section 1.

## Conflicts and how they were settled

- `classify.ts`, `call_log.ts`: three-way merge (Phase 0 side, original, WP-1.3 overlay). Conflicts were in lines the Phase 0 side had already rewritten to contain the overlay's change. Kept the Phase 0 side.
- `providers.ts`, `providers_adapters.test.ts`: merged without conflict.
- `docs/claims.json`: the evidence anchor for F03-11 pointed at a line that Phase 0 rewrote (`provider.generate(...)` now takes `generateOptions`). Anchor changed to `await provider.generate(outbound, tier, undefined, generateOptions)`.

## Changes I made to the sessions' work (so you can review them)

| File | Change | Why |
| --- | --- | --- |
| `docs/claims.json` | F03-11 anchor, as above | `check-claims` failed |
| `packages/mcp-server/src/server.ts` (`handleToolCall`) | `let result` declared then assigned became `const run` / `const result` | ESLint `prefer-const` error in the Phase 4 file |
| `packages/mcp-server/src/input_limits.ts` | A comment named `docs/HANDOFF-2026-12-05-WP-4.2.md`, which does not exist; now names `docs/MCP_SURFACE.md`, section 2 | Dangling reference |
| `packages/cli/src/cli/commands/golden/create_ingest_output.json`, `modify_output.json` | Recorded outputs updated: `[cost:custom] +$X` became `+$X (estimate)` | WP-1.3 and PD-6 label a fallback-priced figure as an estimate on purpose; the recordings predate it. Six tests failed on this. |
| same `modify_output.json` | `+$0.00008` became `+$0.00007` on the five refine lines | The fake model reports 10 + 10 tokens at the fallback high-tier price (1.50 in, 6.00 out), an exact 0.000075. The old formula `(n/1e6)*p` summed to `0.00007500000000000001` and printed 0.00008; WP-1.3's `costOfUsage` computes `(n*p)/1e6`, which is exactly `0.000075` and prints 0.00007. A rounding tie, not a pricing change. The running total is unchanged. |

## What was run on the merged tree (Linux, in this container, fake or stubbed models)

| Check | Result |
| --- | --- |
| `tsc` typecheck, core, mcp-server, cli | pass |
| Guard scripts: boundary, cycles, exports, single-point, tool-boundary, artifact, env-docs, version, registry, checks-page, `check-claims` | pass (after the F03-11 anchor change) |
| ESLint | clean (after the `server.ts` fix) |
| Core tests (`node scripts/run-tests.mjs`) | 4,564 + 19 tests: 4,561 + 19 pass, 0 fail, 3 skipped |
| mcp-server tests | 218 of 218 pass |
| CLI tests (`pnpm test`) | 560 of 560 pass (after the recorded-output updates above; the first run had 6 failures) |

## Not run

- `node scripts/smoke-test.mjs`: the Phase 4 session says it passed 6/6 before the output schemas were trimmed and did not re-run it; I did not either.
- `pnpm -r test` through turbo (turbo cannot spawn in this container; the package test commands were run directly).
- Anything on macOS or Windows, any live model call, any real MCP client.

## Open questions for Mian

PD-1, PD-3, PD-7, PD-10, PD-12; the WP-4.8 policy text and the WP-4.5 design; `status --json` as a bare array or an object; whether to schedule the v2 SDK move before about late January 2027; which copy of the five duplicated compliance documents is the source of truth; real failure cases for WP-0.1; the 2,000-character cut in mention extraction against the 4,000-character intent limit; the four copies of 3.5 characters per token before WP-1.4; the 11 providers whose `max_tokens` field is unverified; `PURIX_CONTEXT_*` missing from `docs/ENVIRONMENT.md`.

The plan (`Purix_AI_Layer_Build_and_Fix_Plan_rev2.md`) now has a progress record in section 14.
