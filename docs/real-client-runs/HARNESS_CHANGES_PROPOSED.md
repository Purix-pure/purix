# Proposed changes to the client-run harness (not applied)

**Status: proposal.** Session B owns `docs/real-client-runs/`, `docs/client-runs.json` (through the harness only) and the generated `docs/CLIENT_SUPPORT.md`. It does not own the four scripts below, so nothing here was applied to them. The patch is `harness-changes-proposed.patch`. It applies with `patch -p1` from the repository root, and the result was tested on a scratch copy (below).

## 1. What was found

| # | Finding | Quoted from |
|---|---|---|
| F1 | The OpenCode row's `version` is `"0.4.0-beta.0"`. `docs/CLIENT_SUPPORT.md` shows `<the version text>` for the same row (generated 2026-11-13). The JSON note says: "The one existing row is a placeholder until its version is filled in." `docs/WHAT_PURIX_CHECKS.md` says the run was "on Purix 0.4.0-beta.0", so the stored value is the Purix version. | `docs/client-runs.json`, `docs/CLIENT_SUPPORT.md`, `docs/WHAT_PURIX_CHECKS.md` line 254 |
| F2 | No command can change or mark an existing row. `real-agent-kit.mjs` has `prepare`, `check`, `record`; `record` only appends. The only way to alter the OpenCode row today is a hand edit of `docs/client-runs.json`, which the task forbids. | `scripts/real-agent-kit.mjs` |
| F3 | The real version of that OpenCode run is not recorded anywhere in the tree. Filling it in would be invention. | search of `docs/` for the run |
| F4 | `scripts/release-check.mjs` accepts `0.4.0-beta.0` as a real version (it refuses only an empty value or one in angle brackets). `scripts/generate-checks-page.mjs` prints the row as "pass" with that version (it prints "not recorded" only for an empty value or one starting with `<`). So two consumers treat the wrong value as good. | `release-check.mjs` lines 208 to 210; `generate-checks-page.mjs` `runsSection` |
| F5 | `connect-harness.mjs --table` keeps only rows with `pass === true`. A failed run is stored by `record` but shown as "not run". The plan's done-when says a failed run is "listed as failed, not hidden". | `connect-harness.mjs`, table section |
| F6 | The kit has no entry for Claude Desktop or VS Code (`CONNECT_ID`: claude-code, cursor, codex, gemini, antigravity, opencode), and what it records is hook checks, not MCP tool calls, tools called, or the approval path. The plan's step 5 asks for those three. | `scripts/real-agent-kit.mjs` header and `CONNECT_ID` |
| F7 | `README-017` in `docs/claims.json` is "true only while docs/client-runs.json holds exactly one passing row (OpenCode, win32-x64, 2026-11-03)". Any change to that row, or a new row, makes the claim need an edit. | `docs/WHAT_PURIX_CHECKS.md` line 254 |

## 2. The OpenCode row: what to do

The task says to fix it only through the harness's own mechanism, and, if the harness cannot mark a row "not current" without a script change, to write the proposed change and stop. The harness cannot (F2). **Stopped there: the row was not touched and the table was not regenerated.**

Proposed part 1 adds the mechanism: `node scripts/real-agent-kit.mjs mark opencode --date 2026-11-03 --not-current --reason "..." --clear-version`. It sets `current: false` and `notCurrentReason`, and with `--clear-version` moves the stored text to `versionRejected` and sets `version` to `null`, so the Purix version no longer stands where the client's belongs. The table then reads "not current (2026-11-03): <reason>", status "Not verified with the real client". The owner decides whether to apply it and runs the command; or runs the real OpenCode and records a new row, if the real version can be had.

## 3. The proposed change, in four parts

| Part | File | What |
|---|---|---|
| 1 | `scripts/real-agent-kit.mjs` | new `mark` (above) and new `record-mcp` (below); `claude-desktop` and `vscode` accepted by those two commands only; the placeholder test is one function used by `record` and `record-mcp` |
| 2 | `scripts/connect-harness.mjs` | the table shows the latest hook run even when it failed (`FAILED: <version>, <os>, <date>`), a "not current" row as such, and a new column "MCP run"; Supported needs the latest current hook row to be a pass |
| 3 | `scripts/release-check.mjs` | the "real version" test skips rows marked `current: false` (without this, clearing the OpenCode version would fail the release check) |
| 4 | `scripts/generate-checks-page.mjs` | rows marked `current: false` are not counted as runs on file |

`record-mcp <agent> --version "<text>" --result pass|fail|partly --tools "<list>" --approval form|terminal|none|unknown [--failure "<text>"]` appends a row with `"kind": "mcp"`. It checks nothing and says so in its header: it stores what the person saw. Rows without `kind` are hook rows, as today.

## 4. Tested on a scratch copy (Linux, built tree, no client)

- `node --check` on the four edited scripts: clean.
- `mark opencode --date 2026-11-03 ... --clear-version`: row became `version: null`, `current: false`, `versionRejected: "0.4.0-beta.0"`. A date with no row: refused ("expected exactly one row ... found 0").
- `record-mcp claude-desktop` with a scratch version text: stored. With `<the version text>`: refused.
- A scratch failed hook row for `cursor` (not a real run): the table shows `FAILED: ...`. Not-current OpenCode: shown as not current. Claude Desktop: its MCP row appears in the new column and its status stays "Not verified with the real client".
- `node --test scripts/generate-checks-page.test.mjs`: 11 of 11 pass with the edited script and the unchanged `client-runs.json`; `--check` exits 0. After the `mark`, `--check` exits 1, as it should until the page is regenerated; the regenerated page then counts only current rows.
- Not run: `scripts/release-check.mjs` end to end (it is long; its change is one `continue` line), any real client, Windows, macOS.
- The scratch rows were never copied into the repository.

## 5. Owner decisions this exposes

1. **Can an MCP-only pass make a client "Supported"?** Today "Supported" means a passing hook run (C-20). Claude Desktop and VS Code have no hook in the kit, so they can never become Supported. The proposal keeps the definition and adds the "MCP run" column; it does not decide this. The plan's MC-10 reads "A recorded run for each client listed as supported", which could be read either way.
2. Whether to apply the patch at all, or a smaller one (only `mark`, F2).
3. A new version number covers none of this; these are scripts only.

## 6. For the coordinator (files only the merging session edits)

- `docs/claims.json`, `README-017` and `docs/WHAT_PURIX_CHECKS.md`: if the OpenCode row is marked not current, the claim "holds exactly one passing row" is no longer true. Zero passing current rows would make the sentence read the other way. Suggested replacement for the claim text once the patch is applied and the row marked: "No run of a real coding agent that records its own version is on file; one earlier OpenCode run is marked not current." Re-run `node scripts/generate-checks-page.mjs` and `node scripts/check-claims.mjs` after the edit. Not applied here.
- No new environment variable, no new exported subpath.
