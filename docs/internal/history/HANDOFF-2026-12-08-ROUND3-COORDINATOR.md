# Handoff, 2026-12-08: round 3 (leftovers of round 2 and unblocked packages)

Base: `packages.zip` (which already holds the round 2 merge, `docs/internal/history/HANDOFF-2026-12-07-ROUND2-MERGE.md`). Delivered as an overlay zip of changed and new files only. No git history, so no commit is claimed.

## What went in

| Package | Status | What exists | What is left |
| --- | --- | --- | --- |
| WP-3.2 (exit-code contract) | Partly | `docs/EXIT_CODES.md`, pointers in `CHECK.md` and `CLI_JSON.md`, a test that fails when the doc and `EXIT` differ, a test that every enveloped `--json` document has `exitCode` and a matching `exitWord` (46 tests, 27 real processes) | Code 6 is a proposal only (`proposed/WP-3.2-code6.patch`, proven in a scratch copy). It waits for PD-7(b). |
| WP-3.6 (output stability) | Done | `docs/OUTPUT_STABILITY.md`, README link, committed JSON Schema snapshot of 19 schemas, 11 tests; shown failing on a field removal and a type change, passing on an addition | `check`, `doctor`, `digest`, `provider list` and `provider status` keep their Zod schemas in a test file, so they are not in the snapshot. `status --json` has none (PD-15). |
| WP-3.1 leftover: `approve --list --json` | Done | schema `purix.approve.list`, process test, row in `docs/CLI_JSON.md` | Only `status --json` (PD-15) and the results of change, create, modify, delete, undo remain. |
| WP-3.4 leftovers 2 and 3 | Done | `provider trust` now says to run it in a terminal (not the MCP create/modify advice); `approve`, `deny`, `approve --register` and `approve --show` send refusals and failures to stderr, exit codes unchanged | The review itself (steps 1 to 4 of WP-3.4) was not done: see "Not done". |
| WP-3.7 (command surface evidence) | Done | `docs/COMMAND_SURFACE-2026-12-07.md`, `scripts/spikes/count-commands.mjs`; counts from the script: 49 top level, 58 subcommands, 107 total | PD-11 is the owner's. The plan said about 33 top level; the script finds 49 and the cause of the difference is not established. |
| H-4 leftovers | Done | `docs/ENVIRONMENT.md` rows for `PURIX_TIER_<CALL>` (as a rule) and `PATH`, `PATHEXT` | `env-docs-check` still looks only for `PURIX_` names. |
| Claims | Done | 3 new tested rows (`R3-NOINPUT-DIFF-APPROVAL`, `R3-EXIT-DOC-MATCHES-CODE`, `R3-JSON-SCHEMA-SNAPSHOT`); 212 to 215 rows; `WHAT_PURIX_CHECKS.md` regenerated | |
| Section 13.6 gap: stale `eval-l1.ts` comment | Done | comment now says the call log exists and that this script does not write to it | |
| H-6 final run | Done on Linux | see "Checks" | |

## Not done, and why

Four workers hit the account's usage limit and were cut off. Their output was either lost or partial, and nothing partial was applied except what is listed above. Ready-to-paste prompts for each are in `Purix_Round3_Remaining_Prompts_2026-12-08.md` (delivered next to this file):

- WP-3.4 steps 1 to 4 (error review document, rewritten messages, help snapshot tests, clig.dev check). Nothing of it exists beyond the two leftovers.
- WP-5.2 preparation (five client run scripts, OpenCode row). A partial run regenerated `docs/CLIENT_SUPPORT.md` with the OpenCode version set to `0.4.0-beta.0`, which is the Purix version and not the client's. That change was NOT applied.
- WP-5.6 corpus, WP-5.5 workflow, WP-1.4 calibration script, WP-0.4 run sheet.
- WP-1.2 finish (OpenAI candidates, the two price disagreements, DeepSeek, output-limit field names) and WP-5.4 telemetry naming. Both need web reading.
- WP-3.5 whole-page re-read of the six hook pages.

Blocked on the owner, unchanged: WP-0.4 and Phase 2 (keys, PD-3, PD-4), WP-1.4 step 2 (real data), WP-4.5 to WP-4.8 (approvals PD-8, PD-9, PD-10, PD-14), WP-5.2 runs, WP-5.3.

## Checks (Linux, faked models, no real agent, no real model)

- Builds: core, mcp-server, cli. `npx tsc --noEmit` in each: 0 errors. (`turbo` and `pnpm typecheck` still fail here with "Exec format error"; cause in `HANDOFF-2026-12-06-SESSION5-HOUSEKEEPING.md`, item H-3.)
- Tests: core 4,599 run, 4,596 pass, 0 fail, 3 skipped (plus a second run of 19, all pass); cli 669 / 669; mcp-server 218 / 218.
- Guards: boundary, cycle (0 cycles), exports (137), single-point (R1 = 38), env-docs (40 variables), tool-boundary (0 violations), artifact, checks-page, version-check (24), check-claims (215 rows, README unmapped 0).
- `node scripts/smoke-test.mjs`: 6 passed, 0 failed. `pnpm run lint`: 0 errors, 198 warnings.
- Not run: Windows, macOS, a real terminal (pseudo-terminal), a real agent client, any real model.

## For the owner to decide

1. PD-7(b): apply `proposed/WP-3.2-code6.patch`? It changes the exit code of several commands from 1 or 0 to 6 when nobody can answer. The patch notes list the sites that end "Cancelled" with exit 0 and are not touched, and that `login` and `secret migrate` would also move unless one line is changed.
2. PD-11 with `docs/COMMAND_SURFACE-2026-12-07.md` (three groupings, aliases and messages for each rename).
3. Whether to move the five inline `--json` schemas into `json_schemas.ts` so the snapshot guards them.
4. All earlier open decisions are unchanged: PD-3, PD-4, PD-8, PD-9, PD-10, PD-12, PD-14, PD-15, the WP-5.1 `structuredContent` patch, the SDK 1.32.2 bump.
