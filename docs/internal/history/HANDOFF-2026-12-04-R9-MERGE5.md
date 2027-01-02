# Handoff: merge of X2 stage 2 onto base 10 (2026-12-04)

## What was merged
The X2 stage-2 superset (17 files) was laid over base 10 and reconciled. The result is base 11.

## Taken from X2
- Tests: `sandbox_waivers.test.ts`, `waived_change.process.test.ts`, `waive_rules_read.test.ts`.
- Wording in SECURITY.md, SETUP.md, AGENTS.md and the root, cli and mcp-server `package.json` descriptions. It says where a sandbox exists and no longer states the private repository's pnpm pin.
- The folds in `manifest/store.ts` and `manifest/commit_and_cascade.ts` (single-point R1 is 44).

## Kept from base 10
- `isRuleRead`, `READ_RULE_PREFIXES` and `READ_RULES_EXACT` in `gates/waivers.ts`, and `waiver_readers.test.ts`. X2's `waive_rules_read.test.ts` also passes against them. The two tests detect readers differently (imports of the waivers module, calls to `loadWaivers(`), so both stay. A new reader must be named in both lists.
- `change_steps.waivers.process.test.ts` (4 tests) beside X2's 12 process tests. The overlap is deliberate and cheap.
- The generator keeps both Isolation ids (`README-026` and `R7Y-README-23`), because the second one states the Windows and macOS limits. X2 had dropped it.
- The F09-05 "Merge 2026-12-02" note.

## Fixed during the merge
- `packages/core/package.json` no longer says "sandbox-verify".
- The F09-05 note no longer says SECURITY.md carries the older warning. `docs/WHAT_PURIX_CHECKS.md` was regenerated.
- X2's own handoff (`docs/HANDOFF-2026-12-02-R9-X2.md`) and changelog fragment were not shipped. The first held stage-1 text, and the fragment is folded into `docs/compliance/CHANGELOG.md`.

## Decided, not code
No waivers are passed into the security gate inside the sandbox. Waivable categories are Low and Medium, which the gate never blocks on, and passing waivers would record a use on every verification run.

## Still open
- Trust and security waivers are covered in a real process. The coverage block through the real CLI, the remaining-reason message after one waiver, and S1.6 returned data in `verify/tests.ts` and `sandbox/sandbox.ts` are not done.
- Real bubblewrap was not available in this merge environment. The security waiver process tests ran without it.
