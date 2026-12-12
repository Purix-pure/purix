# Handoff, 2026-12-07: merge of round 2 (sessions 1 to 5) over the Phase 0 to 4 merge

Base: `packages.zip` + `purix-merged-phases-0-4-overlay-on-packages-2026-12-06.zip` (identical to the tree the sessions were given). The result is delivered as one overlay over `packages.zip`: it contains the Phase 0 to 4 overlay and everything below, so nothing else needs applying.

## What went in

| Session | Work | Form received | How it went in |
| --- | --- | --- | --- |
| 1 | WP-1.1 capability table, WP-1.2 (partly) | overlay zip, 13 files | copied over; its files differed from the base only by its own changes |
| 2 | WP-3.1 remainder (`--json` on the other commands) | patch + `proposed/secret-status-json.patch` | main patch applied; the proposed patch applied after session 3 (it edits `security.ts`, which session 3 also edits) |
| 3 | WP-3.3 `--no-input`, WP-3.5 hook checks | patch | applied |
| 4 | WP-5.1 exposure analysis, WP-4.9 steps 1 and 2 | patch (docs and `scripts/spikes/` only) | `session4-main.patch` applied |
| 5 | H-3, H-4, H-7, H-8 | patch | `purix-session5-all.patch` applied, plus `OPTIONAL-H-8b-eval-l2-script.patch` (two lines in `scripts/eval-l2.ts`, finishes H-8) |

## Not applied (decisions for Mian)

- `OPTIONAL-sdk-1.32.2...patch`: lockfile bump of the MCP SDK. It is PD-14. The merged tree stays on 1.32.1.
- `PROPOSAL-not-applied-WP-5.1-structuredcontent-lists.patch`: edits `server.ts`; session 4 put it up for a decision in `docs/MCP_RESULT_EXPOSURE.md` section 7.
- `purix-phase0-changes.zip`, the earlier merged zips and the Phase 4 delta: superseded, already inside the base.

## Overlaps and how they were settled

- `docs/ENVIRONMENT.md`: sessions 3 and 5 both edit it. Session 3's `PURIX_NO_INPUT` row sits in the first table, session 5's new section sits before "Names that come from data". No hunk clashed.
- `docs/claims.json`, `docs/WHAT_PURIX_CHECKS.md`: only session 5 changed them. The page was checked with `generate-checks-page --check` after the merge (up to date). The six `H7-PRICE-*` rows quote `providers.ts` price lines; session 1 changed `providers.ts` but not those lines, so `check-claims` passes.
- `packages/core/package.json`: session 1's one export entry (`./llm/capabilities`). Exports check: 137 subpaths.
- No duplicate builds of the same package were found in this round.

## Checks run on the merged tree (Linux, faked models)

- Builds: core, mcp-server, cli. `tsc --noEmit` in all three: 0 errors.
- Guards: boundary, cycle (0 cycles), exports (137), single-point (R1=38), env-docs (40 variables), env-docs-check:test, tool-boundary (0 violations), artifact, checks-page:check, version-check (24), check-claims (212 rows), check-exposure-quotes (86, 0 mismatched).
- Tests: core 4,594 run, 4,591 pass, 0 fail, 3 skipped. mcp-server 218 / 218. cli 606 / 606. After the `secret status` patch went in, the four affected cli process files (52 tests) and `security.test.ts` + `secret_user_level.e2e.test.ts` (21 tests) were re-run: all pass.
- `node scripts/smoke-test.mjs`: 6 passed, 0 failed.
- ESLint on every changed `.ts` and `.mjs` file: 0 errors, 4 warnings.
- `turbo`/`pnpm typecheck` fail in this container with "Exec format error" (cause in the session 5 handoff, item H-3); `npx tsc` was used instead, and `pnpm run` guards were run with `npm_config_manage_package_manager_versions=false`.

## Not run

`pnpm lint` through turbo for the whole repo, Windows, macOS, a real bubblewrap, a real terminal, a real agent client, any real model.

## Open items carried by the session handoffs

See the "For Mian to decide" sections of `HANDOFF-2026-12-06-WP-3.1-REST.md`, `HANDOFF-2026-12-07-WP-3.3-3.5.md`, `HANDOFF-2026-12-06-WP-5.1-4.9.md`, `HANDOFF-2026-12-06-SESSION5-HOUSEKEEPING.md` and `HANDOFF-2026-12-06-WP-1.1-1.2.md`. In short: PD-7(b) exit code after an unanswerable question, PD-12 deprecated OpenAI defaults and the price disagreements, PD-14 SDK move, PD-15 `status --json` shape.
