# Handoff, 2026-12-10: test overlay merged, open decisions researched

Start with `docs/internal/history/SESSION-2026-12-10-DECISIONS.md` (decisions and evidence) and `docs/internal/history/PURIX_PLAN_STATUS-2026-12-10.md` (the plan).

## What this overlay is

The full overlay on `packages.zip` (0.4.0-beta.5): sessions A to F, the real-user test overlay of 2026-12-10, and the changes below. It replaces every earlier overlay of this series; unzip it over a clean copy of `packages.zip`, or over a tree that already holds the 2026-12-09 overlay (every file of that one is in this one).

## Changed in this session

| File | Change |
| --- | --- |
| `packages/core/src/llm/providers.ts` | OpenAI defaults `gpt-6-luna` and `gpt-6.2-sol`; `max_completion_tokens` for five providers; Gemini thinking tokens counted |
| `packages/core/src/llm/capabilities.ts` | Two OpenAI records; moonshot and openrouter limit field |
| `packages/core/src/llm/*.test.ts` (4 files) | Tests moved to the new defaults; one new Gemini test; the limit-field test now compares behaviour with the table |
| `packages/cli/src/cli.ts` | `budget`, `budget show`, `evidence sbom` added to `READ_ONLY_COMMANDS` |
| `packages/cli/src/cli/commands/lifecycle.ts` | Lazy import of the protection summary (help pages 500 ms to 130 ms) |
| `scripts/speed-test.mjs` | Eight commands registered |
| `scripts/real-agent-kit.mjs`, `connect-harness.mjs`, `release-check.mjs`, `generate-checks-page.mjs` | Session B's harness patch applied |
| `scripts/real-test-preflight.mjs`, `smoke-test.mjs`, 3 more docs | From the test overlay |
| `docs/claims.json`, `docs/WHAT_PURIX_CHECKS.md` | Two OpenAI price claims rewritten; page regenerated |
| `docs/compliance/CHANGELOG.md` | Six lines under Unreleased |
| `docs/internal/history/SESSION-2026-12-10-DECISIONS.md`, `docs/internal/history/PURIX_PLAN_STATUS-2026-12-10.md`, this file | New |

## Result line (Linux, Node 22.23.5, 2 CPUs, faked models only)

- Tests: core 4603 (4600 pass, 3 skipped, 0 fail), cli 689 of 689, mcp-server 225 of 225.
- `tsc --noEmit` core and cli clean; `eslint` on changed files 0 errors.
- Coverage gate (`pnpm run coverage`): lines 98.54, branches 91.84, functions 91.65 against 90. One earlier run of it, started detached while other work ran, ended with exit 1 and no report and no failing test; the same command run alone passed. Cause not established.
- All eight repo guards, `check-claims`, `generate-checks-page --check`, `exposure-quotes:check`, `ci-hook-flow`, `ci-lock-flow`, `ci-bypass-flow`: pass. Smoke test 6 of 6.
- Speed stage (commands, hooks, MCP): 177 pass, 0 warn, 0 fail.

## Not run

Windows, macOS, GitHub Actions, any real model, any real agent client, bubblewrap, `turbo`, the conformance Python fixture `dependency_audit` (the OSV service is blocked from this container), the 35 other stages of the runner as one run (they were run as groups on 2026-12-09).
