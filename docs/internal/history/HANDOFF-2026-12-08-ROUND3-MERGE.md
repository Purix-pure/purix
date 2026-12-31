# Handoff, 2026-12-08: merge of the round 3 overlay and the two later sessions

Base: `packages.zip` (round 2 already merged). Delivered as one overlay zip of changed and new files only (`purix-round3-merged-overlay-on-packages-2026-12-08.zip`). No git history, so no commit is claimed.

## What was merged

| Source | What it holds |
| --- | --- |
| Round 3 overlay (`purix-round3-overlay-on-packages-2026-12-08.zip`) | WP-3.2 doc and test, WP-3.6 policy and schema snapshot, WP-3.7 command surface, `approve --list --json`, `provider trust` note, approve and deny refusals on stderr, H-4 rows, 3 claim rows, the `eval-l1.ts` comment |
| Session 1 (`purix-r3-s1-changed-files.zip`) | MCP result safety: `notTested` and `notChecked` bounded to 20 names of 200 characters and scrubbed, `purix_index` returns `componentCount` and no `components` list, 6 new tests |
| Sessions 2 and 3 (`purix-r3-s2-s3-changed-files.zip`) | `--json` for `change`, `create`, `modify`, `delete`, `undo`; `escalate.ts` no longer throws when no approver is on record; error review table; help golden file; 14 message fixes |

Sessions 2 and 3 were written on `packages.zip` plus session 1, without the overlay. They repeated work the overlay already held. The merge keeps one implementation of each task.

## Duplicate work found, and which copy was kept

| Task | Copies found | Kept | Why |
| --- | --- | --- | --- |
| `approve --list --json` | Overlay: `runList(..., json)` with schema fields `scope`, `message`, `requests`, a process test, a snapshot entry, a `CLI_JSON.md` row. Sessions 2 and 3: a second inline branch in the `.action` handler with schema fields `all`, `requests`, both named `purix.approve.list`. | Overlay | It has the committed snapshot and the tests that pin it. The other copy would have defined `ApproveListDoc` twice with different fields. Its test (`action_json.process.test.ts`) only reads `requests`, so it passes against the kept schema. |
| Failures of approve and deny on stderr | Overlay: dependency `printErr`. Sessions 2 and 3: dependency `printError`, same edit at the same lines. | Overlay (`printErr`) | The overlay's `approve.test.ts` calls `printErr`. One name only. |
| `provider trust` note | Overlay: names the terminal and says an agent cannot accept an endpoint. Sessions 2 and 3: a shorter text. | Overlay | The overlay has a test for it. |
| Stdout to stderr assertion in `non_interactive.process.test.ts` | Same assertion moved in both | Overlay | The overlay also adds the `provider trust` test. |
| `CLI_JSON.md` rows | Both added a row for `approve --list` | Overlay row, plus one row for the five action commands | The "Left" row for the action results was removed. |

A clash that was not a duplicate: sessions 2 and 3 defined one `ActionResultDoc` whose `schema` field is an enum. The WP-3.6 snapshot code requires every document schema to have a literal `schema` name and throws otherwise. It is now five documents (`purix.change`, `purix.create`, `purix.modify`, `purix.delete`, `purix.undo`) built from one shared field set, and `ActionResultDoc` stays as a union of the five for `json_result.ts`. The snapshot was regenerated on purpose: 19 schemas became 24, none removed, none changed.

One more regenerated file: `commands/golden/help.txt`. One line differs, the `approve --json` option text (the kept implementation says "With --list (or no id): print the list as one JSON document"). Nothing else in the 47 pages changed.

Searched for other copies of the same job and found none: a second stdout-to-stderr redirect (one, in `json_result.ts`), a second bound on the MCP name lists (one, `boundedNameList`, which reuses the existing `scrubResponseText`), a second help test (the older `cli.front_door.test.ts` pins page structure, the golden pins text; they check different things). Not searched: the whole code base, only the files these three sources touch and the helpers they call. All `--json` documents, old and new, are written through `emitJson` in `json_emit.ts`.

## Other edits made by the merge

- `docs/internal/history/ERROR_REVIEW-2026-12-08.md`: the four approve rows were re-pointed at the merged file; a note says other line numbers are those of the session's tree.
- `docs/compliance/CHANGELOG.md`: taken from sessions 2 and 3, which already carries session 1's lines. Not changed further.

## Checks run (Linux, fake models, no real model, no real agent)

pnpm 12.4.1 was installed with `npm i pnpm@12.4.1` in a scratch folder, because the container's pnpm 10.28 refuses the lockfile ("expected a single document in the stream"). `turbo` was not run. Builds and tests were run per package.

- Builds: core, mcp-server, cli.
- `npx tsc --noEmit`: 0 errors in each of the three.
- CLI, whole suite: 679 run, 679 pass. mcp-server: 224 / 224. Core: `src/recovery` and `exit_codes_doc.test.ts`, 121 / 121 (the full core suite was not run).
- Guards: boundary, cycle (0 groups), exports (137), single-point (R1 = 38), env-docs (40 variables), tool-boundary (0 violations), artifact, checks-page:check (11 / 11), version-check (24), `check-claims` (215 rows, README unmapped 0).
- `node scripts/smoke-test.mjs`: 6 passed, 0 failed. `pnpm run ci-hook-flow`: passed.
- `scripts/spikes/check-exposure-quotes.mjs`: 86 quotes checked, 46 mismatched. Cause: session 1 changed `server.ts`, so the quoted line numbers in `docs/MCP_RESULT_EXPOSURE.md` moved. The document carries a note about it. Not repaired here.
- Not run: ESLint on the merged tree, the full core suite, Windows, macOS, a pseudo-terminal, a real client, any real model.
- Not reproduced: session 1's statement that 5 of its 6 new tests fail without its change, and session 3's counts of the review table.

## For the coordinator (files only the merging session edits)

No new text for `docs/ENVIRONMENT.md`, `docs/claims.json` or `docs/WHAT_PURIX_CHECKS.md`: no new environment variable, no new claim row. Sessions 2 and 3 and session 1 added their lines to `docs/compliance/CHANGELOG.md`. Published versions exist up to 0.4.0-beta.5, so the changes below need a new version number and a decision on it:

- `purix_index` over MCP no longer returns `components`.
- Refusals and failures of `approve` and `deny` moved from stdout to stderr.

## What the plan still asks for after this merge

See `Purix_Round3_Remaining_Prompts_2026-12-08_rev2.md`. In short: WP-3.4 is Partly (114 of 189 rows not reviewed, core messages not collected, subcommand help not captured), WP-5.1 needs its quoted lines refreshed, three tests that sessions 2 and 3 and 1 say are missing, and sessions B, C, D and E are untouched.

## For the owner to decide

1. A new version number for the two changes above (PD-1 asks whether beta.5 is published).
2. PD-7(b), PD-11, PD-15, and the earlier open items, unchanged. The code 6 patch is not applied.
3. Whether `purix_status` (full) and `purix_audit_trail` (full) carry a data notice (open in session 1's handoff).
4. Whether to move the five inline `--json` schemas (`check`, `doctor`, `digest`, `provider list`, `provider status`) into `json_schemas.ts` so the snapshot guards them.
