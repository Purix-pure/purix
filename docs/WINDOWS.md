# Purix on Windows

Windows is experimental in Release 1. This guide says what Purix does on Windows, what ran there, and what did not. It is written from the source and the records in this repository on 2026-12-01. Nobody ran Purix on Windows while writing it.

Evidence levels are the four used in the claims register: ran on Linux with a faked model, ran in a real process, ran against a real tool, not run. They are explained in [BETA_SCOPE.md](../BETA_SCOPE.md#how-to-read-an-evidence-level).

## What has run on Windows

| What | Evidence level | Where it is recorded |
|---|---|---|
| OpenCode with Purix connected and its hook installed, one run, on win32-x64 on 2026-11-03. The hook ran, a governed edit was blocked, an ungoverned edit was allowed, the hook config was untouched, and `purix check` passed (17 hook calls). | Ran against a real tool, but on Purix 0.4.0-beta.0. The current version is 0.4.0-beta.7, and no agent run on Windows is recorded for any code written since. | `docs/client-runs.json` |
| `scripts/windows-test.ps1` (launchers, CRLF, BOM, locked files, a killed server, secret file permissions). A full pass was reported on 2026-10-07. | Not run in this repository's records: there is no log in the repository, and the pass predates rounds 1 to 7. | `docs/TESTING-PLAN.md`, row 4.1 |
| The CI jobs for `windows-2022` and `windows-latest` | Not run as a gate. Both jobs have `continue-on-error: true`, so a failure does not stop a release. | `.github/workflows/ci.yml` |

Nothing else on this page has run on Windows.

## What has run on Linux for Windows cases

These tests run on Linux with Windows-shaped input. They show the logic handles that input. They do not show that Windows behaves that way.

- **Windows paths in the hook's protected-folder check.** `E:\p\.purix\a\b.db` counts as inside `E:\p\.purix`, and `E:\p\.purix-notes` does not. This came from the live OpenCode run, where a write tool could create files in `.purix/`. Evidence: ran on Linux with a faked model (`packages/core/src/hooks/decide_windows_paths.test.ts`).
- **Windows paths when a file is adopted.** Evidence: ran on Linux with a faked model (`packages/core/src/manifest/adopt_windows_paths.test.ts`, and the Windows-style stored path in `edges.test.ts`).
- **Retry on a locked file.** `platform/fs_retry.ts` wraps `rmSync` with retries because Windows can refuse to delete a file just after it closes. The retry options are Node's own. Evidence: not run on Windows. The tests on Linux check the wrapper's arguments, and the file is read in the source.
- **Killing a whole process tree.** On a time limit or an output cap, `platform/spawn_sync.ts` runs `taskkill /pid <pid> /T /F` on Windows and signals the process group on Linux. Evidence: the Linux branch ran in a real process (`spawn_tree_kill.test.ts`). The Windows branch was read and has not run.

## What Windows does not have

- **No isolation.** `sandbox/sandbox_exec.ts` says in its own message that a sandbox needs bubblewrap on Linux or `sandbox-exec` on macOS, and that Windows has none. Compiler, linter and test runs happen in an ordinary process as you. The result says `isolation: none` for the compiler. The style check's result does not carry an isolation level. Evidence: read in the source.
- **A person is asked about every change.** With no isolation the trust gate does not auto-commit, even at high confidence. The test is named "does not auto-commit when verification ran with no isolation" (ran on Linux with a faked model; `gates/trustgate.test.ts`). A `trust:no-isolation` waiver can relax this since 2026-12-02 (wired and tested on Linux with a faked model; never run on Windows).
- **Strict isolation refuses to run.** `PURIX_STRICT_ISOLATION=1` makes a step refuse to run without a sandbox, so on Windows it stops those steps. Evidence: ran on Linux with a faked model, by making the sandbox tool absent.
- **Semgrep.** The catalog lists Semgrep for Linux and macOS only (`tools/catalog_manifest.json`). Evidence: read in the catalog. Nothing in Purix runs it yet in any case.
- **Gitleaks and OSV-Scanner.** Not in the catalog on any platform.

## What to expect and what to check yourself

1. Run `purix connect` and then `purix hooks doctor`, and look at the hook's real result before relying on it. Only OpenCode has a Windows run on file. Claude Code, Codex, Gemini CLI, Antigravity and Cursor have none, and `docs/CLIENT_SUPPORT.md` lists them as not verified with the real client. Cursor also has reports of hooks not firing on Windows (`docs/HOOKS.md`).
2. Keep `purix check --strict` in a commit hook or in CI. It reads your files and does not depend on an agent's hook, so it is the backstop for an edit the hook missed.
3. Expect to confirm each change by hand, as the section above says.
4. To help close the gap, run `scripts/windows-test.ps1` on a Windows machine with the current version and send the log. A run of `scripts/real-agent-kit.mjs record` for another agent adds a row to `docs/client-runs.json`.

## Not live yet

Isolation on Windows and macOS is the first of the items listed in [What is not live yet](../README.md#what-is-not-live-yet). The same list holds the others: an agent supplying steps over MCP, the coverage override over MCP, undo of a set that added a component, and Gitleaks and OSV-Scanner. None of them is live on any platform, so none is live on Windows.
