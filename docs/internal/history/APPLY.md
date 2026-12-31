# Apply (10 December 2026): the round 3 merge 3 work, re-based on the 0.4.0-beta.6 packages.zip

Unzip the current `packages.zip` (0.4.0-beta.6, which already holds the Windows-fix overlay `purix-fixes-overlay_1`), then unzip this over it. This replaces the earlier APPLY.md. Do not also apply `purix-round3-merge3-overlay-2026-12-10.zip` or `purix-fixes-overlay_1.zip`: this one includes what is still missing from them.

Then `pnpm install --frozen-lockfile` (nothing in the lockfile changed) and build core, mcp-server, cli in that order.

## Why this exists

The merge 3 overlay was written on the beta.5 `packages.zip`. The new `packages.zip` is beta.6 and already contains 73 of that overlay's files unchanged, and its own newer versions of several others. Each of the overlay's 335 files was compared with the new base:

| Group | Files | What was done |
| --- | --- | --- |
| Identical to the new base | 73 | nothing to do; left out of this zip |
| Not in the new base | 239 | added: `benchmark/corpus/` (plan.json, README, REPORT, 29 case folders), `docs/internal/history/SESSION-2026-12-10-DECISIONS.md`, `docs/internal/history/PURIX_PLAN_STATUS-2026-12-09.md` and `-12-10.md`, `docs/internal/history/HANDOFF-2026-12-10-DECISIONS-MERGE3.md` |
| Different, and the difference is purely the 10 December edits | 13 | taken from the overlay (list below) |
| Different, and the new base is the newer one | 9 | **kept the base**, overlay version dropped (list below) |

## Files in this zip that change a file of the beta.6 base

OpenAI defaults, output-limit field, Gemini thinking tokens (decisions file 2.1 to 2.3):
- `packages/core/src/llm/providers.ts`, `capabilities.ts`
- tests: `capabilities.test.ts`, `classify_truncation.test.ts`, `providers_adapters.test.ts`, `providers_gemini.test.ts`
- `docs/claims.json` (two price rows now name `gpt-6-luna` and `gpt-6.2-sol`), `docs/WHAT_PURIX_CHECKS.md` (generated from it)

Lock-free `budget show` and `evidence sbom` (2.4): `packages/cli/src/cli.ts`.

Client-run harness patch (2.5): `scripts/connect-harness.mjs`, `scripts/real-agent-kit.mjs`, `scripts/release-check.mjs`, `scripts/generate-checks-page.mjs`.

Docs: `docs/internal/history/HANDOFF-2026-12-09-ROUND3-MERGE2.md` (one added section) and `docs/compliance/CHANGELOG.md`.

`docs/compliance/CHANGELOG.md` was merged by hand, not copied: the beta.6 base already has a `[0.4.0-beta.6]` section, so the 10 December entries (OpenAI defaults, limit field, Gemini tokens, lock-free commands, harness) and the two "Fixed" bullets about the help pages and the speed test were put **under `[0.4.0-beta.6]`**, not under `[Unreleased]`. If beta.6 is already tagged or published on your side, move that "Changed (2026-12-10)" block to `[Unreleased]`.

Two planning documents from `files_10.zip` are added under `docs/`: `Purix_AI_Layer_Build_and_Fix_Plan-2026-12-10.md` and `PURIX_SESSION_PROMPTS-2026-12-10.md`. Delete them if you keep those outside the repository.

## Windows test run 20261210-102821 (30 pass, 2 fail): what this zip does about the two failures

- **1.14 eval-preparation**: failed because `benchmark/corpus/` was not in the folder (`no plan.json in E:\test\purix\benchmark\corpus`). This zip adds it (plan.json and the 29 case folders). After unzipping, run `pnpm run e2e-corpus:test`. It passes 22 of 22 on Linux; its header says Linux or macOS, so read the first Windows result. The other three scripts of that stage (51 and 22 tests) already passed in your log.
- **1.25 language-conformance**: TypeScript certified; Python failed only on `dependency_audit`, "could not execute", `ran:false`. This run was on your machine with network, so the earlier explanation (a proxy blocking the advisory service) does not cover it, and **the cause on Windows is not established**: the old message carried no reason. Changed (diagnostic only, no behaviour change): `packages/core/src/language/providers/python.ts` and `provider.ts` now return a `reason` when the scan cannot run (exit code, isolation level, the end of pip-audit's stderr and stdout), and the conformance suite already prints the whole result, so the next failure names its cause. A test covers it (`python.audit.test.ts`). Here (no route to `api.osv.dev`) the message now reads, quoted: `pip-audit printed no report (exit code 1, isolation: none). stderr: ... ConnectionError: HTTPSConnectionPool(host='api.osv.dev', port=443) ... Failed to resolve 'api.osv.dev'`. 
  **Next step for you:** run `pnpm exec tsx packages/core/src/language/conformance/run.ts` on the Windows machine and send me the `dependency_audit` error line. Do not treat the stage as fixed until it passes there.

## Overlay versions deliberately NOT taken (the beta.6 base is newer)

- `package.json`, `.github/workflows/publish.yml`: the overlay says beta.5; the base says beta.6.
- `scripts/purix-04-run-all.mjs`, `scripts/eval-l2-live-workflow.test.mjs`, `scripts/e2e-corpus.mjs`: the base carries the Windows-fix overlay (reason lines under failed tests, chained gate stages, Git-for-Windows bash lookup, the "copy benchmark/corpus" message). The overlay's copies are older.
- `packages/cli/src/cli/commands/lifecycle.ts`: both versions load the TypeScript compiler lazily so `--help` of `change`, `create`, `modify`, `delete` and `ingest` is fast; the base has its own implementation of the same fix, so it stays.
- `scripts/speed-test.mjs`: the base registers the same eight commands. Its list differs only in wording and in `waive list` having no `ok: [0, 1]`; the speed stage passes 177 of 177 with the base version.

## Checked on this merged tree (Linux, Node 22.23.5; not Windows, not macOS, not GitHub, no real model)

- `pnpm install --frozen-lockfile`; builds of core, mcp-server, cli; `tsc --noEmit` on core and cli: clean.
- core `src/llm` tests: 461 of 461; `src/language/providers` tests: 59 of 59.
- `check-claims` (215 rows) ok; `generate-checks-page --check` up to date; its test 11 of 11; `sync-versions --check` 24 of 24; smoke test 6 of 6; `connect-harness --only opencode,codex` passes.
- Speed stage: **177 pass, 0 warn, 0 fail**.
- `e2e-corpus check`: 29 cases valid; `e2e-corpus.test.ts` 22 of 22.
- Guards: single-point, tool-boundary, core boundary, import cycles (383 files), core exports (137): pass.
- eslint on the changed files: 0 errors.
- CLI test suite: 694 of 694.

Not run: the full core suite and coverage gate, the whole-repo lint, language conformance (its `dependency_audit` fixture needs the OSV service), and everything in section 4 of `docs/internal/history/SESSION-2026-12-10-DECISIONS.md` (one real call per changed provider, Windows, macOS, GitHub, real agents).
