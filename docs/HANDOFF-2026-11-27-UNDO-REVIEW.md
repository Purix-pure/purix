# Handoff 2026-11-27: S1.4, S2.12, S2.6, S2.10, S2.11

Picked because the other sessions did not take them (they took S1.3, S2.3, S0.2/S0.4/F1, S2.5, S2.8, S2.9).

## What changed
- S1.4 `core/src/state/undo_store.ts`; saved from `commitVersionedChange` (`manifest/commit_and_cascade.ts`, which also gained an optional `verificationStatus`).
- S2.12 `core/src/entrypoints/undo.ts`, `cli/src/cli/commands/undo.ts`; registered in `cli.ts` (spec, name map, help group), `cli.integration.test.ts`, `scripts/speed-test.mjs` (help-only).
- S2.6/S2.10/S2.11 `core/src/verify/change_review.ts` (`runChangeReview`), called from `cli/.../lifecycle.ts` (modify) and `mcp-server/src/server.ts` + `modify_result.ts` (modify). New event kind `change_review` in `manifest/events.ts`. `loadAliases` and `AliasConfig` exported from `verify/test_discovery.ts`.
- `packages/core/package.json` exports regenerated with `check-core-exports.mjs --write`.
- Tests: `state/undo_store.test.ts`, `entrypoints/undo.test.ts`, `manifest/commit_undo.test.ts`, `verify/change_review.test.ts`.

## What ran (Linux, no real model, no Windows)
Typecheck core, cli, mcp-server: clean. The four new files: 48/48. MCP suite 167/167. CLI suite 443 tests, all pass once the CLI is built. boundary, single-point, artifact, tool-boundary and exports checks: ok. Core full suite: see the result line in the reply.
Not run: Windows, a real undo from the terminal against a real model-made change, lint.

## Numbers and their source
400 / 1,000 changed lines: Cisco/SmartBear review study; Google engineering practices (via arXiv 2311.02489). Read from search snippets, not the primary papers. No file-count budget (no published number). Undo keeps 20 records and 5 MB per file: my choices.
Python stdlib list: CPython 3.12 `sys.stdlib_module_names`.

## Limits and merge notes
- Review notes cover modify only; ingest and create do not run them yet. They are report-only.
- Edited shared files other sessions may also touch: lifecycle.ts, server.ts, cli.ts, modify_result.ts, events.ts, core package.json (regenerate exports after merging).
- Pre-images may hold source text with secrets; folder is git-ignored and never sent anywhere.

## Next unclaimed
S2.1 doctor, S2.7 Python manifests, S6.1 git hook installer, S6.2 GitHub Action.
