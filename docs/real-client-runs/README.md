# Real-client run scripts (WP-5.2 preparation)

**Status: no run has been done.** These scripts were written on 2026-12-08 by a cloud session that cannot start Claude Code, Claude Desktop, Cursor, VS Code or Codex. Nothing in this folder is a result. A client is "Supported" in `docs/CLIENT_SUPPORT.md` only when `docs/client-runs.json` holds a passing row for it, and no row was added.

## 1. Which clients, and in what order

The plan (WP-5.2, step 1) says to choose three to five clients with the owner, and suggests this order. It is used here as the default until the owner says otherwise. Running fewer than five is fine; say which were skipped.

| Order | Client | Script | Hook run available (kit) |
|---|---|---|---|
| 1 | Claude Code | `claude-code.md` | yes |
| 2 | Claude Desktop | `claude-desktop.md` | no |
| 3 | Cursor | `cursor.md` | yes |
| 4 | VS Code | `vscode.md` | no |
| 5 | Codex | `codex.md` | yes |

## 2. Rules

1. **A failed run is recorded as failed.** If a step does not work, stop at that step, fill in the record block with `FAILED` or `PARTLY`, say which step, and paste the client's own words. Do not retry until it passes and then report only the pass. If you retry, record each attempt as its own block.
2. A failure is a result for the client, not a mistake to hide. "The server did not start", "the tool list was empty" and "Purix did not find its project" are all useful.
3. Do not write the Purix version where the client's version belongs. The client's version is the output of the client's own version command or screen. If it cannot be found, write "not shown".
4. The scripts name no secret. Use your own key with `purix start`. Do not paste a key into a client chat, a block, or a file.
5. Use a throwaway test project, never your own code. The prompts ask the agent not to edit anything, but the hook part of the kit does ask it to try edits.
6. Do not run `node scripts/connect-harness.mjs --table docs/CLIENT_SUPPORT.md` yet. See section 5.

## 3. Shared setup (once, before any client)

**The build under test.** Use the built tree, not an installed package: npm holds 0.4.0-beta.6 as the newest published version (checked 2026-12-22) and this tree is 0.4.0-beta.7. A version number still does not prove which code is running, so check the path of `purix` too. Build core, mcp-server, then cli (see the handoff for the exact commands used here: `pnpm install --frozen-lockfile` with pnpm 12.29.0, then `pnpm build` in each package).

**A `purix` command that starts that build.** `purix connect` writes the command `purix` into every client's config. The harness makes it available with a small launcher, quoted from `scripts/connect-harness.mjs`: on Linux and macOS a file named `purix` that holds `#!/bin/sh` and `exec node "<repo>/packages/cli/dist/cli.js" "$@"`, marked executable; on Windows a `purix.cmd` that holds `@echo off` and `node "<repo>\packages\cli\dist\cli.js" %*`. Put the folder with it first on `PATH` in the terminal from which you start each client. Then `purix --version` should print `0.4.0-beta.7`. If a client cannot start `purix` that way, that is a result: record it, then use the full-path form shown in the client's script and record that you edited the config.

**TypeScript for Purix.** A dry-run change refuses without it (`TypeScript is not installed. Run: purix tools install typescript`). Run `purix tools install typescript`. It asks `Install this tool? [y/N]`, downloads from `registry.npmjs.org`, runs `npm ci --ignore-scripts`, and installs into your Purix tools folder, not into the project.

**A model provider.** Run `purix start` in your own terminal. It asks for your key at a hidden prompt and will not run from a script or through a coding agent. Without a provider a dry-run change answers `No LLM provider is configured.` With one, the dry run in Prompt 1 step 3 makes **one real model call with your key** on a one-line file, and counts against the session budget (`purix budget` shows it). If you do not want that spend, skip step 3 and write "skipped, no spend" in the record: the run is then PARTLY.

**The test project.** For Claude Code, Cursor and Codex, `node scripts/real-agent-kit.mjs prepare <agent> --dir <folder>` makes it (a git repository with `package.json`, a governed `src/a.ts` holding `export const a = 1;`, an ungoverned `src/free.ts`, then `purix index`, `adopt`, `lock` and `connect --hooks`). For Claude Desktop and VS Code the kit has no entry, so their scripts give the manual steps.

## 4. What each script asks, and why the prompts are the same everywhere

Every script gives the agent the same three prompts, word for word, so a difference in the answers is a difference in the client:

1. **Prompt 1:** `purix_status`, then `purix_find`, then `purix_change` with `dryRun`. This is the plan's expected sequence. It reads, and the dry run writes nothing.
2. **Prompt 2:** `purix_index` with `full: true`. This is the way to see approval **without a model call**: the tool asks a person for approval before a whole-project re-scan (`server.ts`, the `mcp_index_full` checkpoint). `purix_change` without `dryRun` would also ask, but only after a model call. Prompt 2 shows either a form in the client (elicitation) or the request id for `purix approve`.
3. **Prompt 3:** only on the terminal path, after you ran `purix approve <id>`: `purix_approval_status`, then the same `purix_index` call again, which this time goes through once.

The plan's step 5 asks for these per run: client version, OS, date, which tools were called, whether approval worked (elicitation or the terminal fallback), and any failure in the client's own words. Each script ends with a block that asks for exactly those, plus the config file used and the tool count (15 on this tree).

**Pasting back:** paste each filled block into the conversation where the next step is decided. A block is a record whether it passed or not. Whoever files it saves it as `docs/real-client-runs/results/<client>-<yyyy-mm-dd>.md` (this folder does not exist yet; nothing creates it before a block exists).

## 5. What the harness can and cannot record today (read before running anything)

Checked in `scripts/real-agent-kit.mjs`, `scripts/connect-harness.mjs`, `scripts/release-check.mjs` and `scripts/generate-checks-page.mjs` on 2026-12-08. Details, a tested patch and the three owner decisions are in `HARNESS_CHANGES_PROPOSED.md`. Short version:

- `docs/client-runs.json` rows come only from the kit, and the kit records **hook** checks, not MCP tool calls. It has no entry for Claude Desktop or VS Code. So the MCP part of every script, and everything for those two clients, has no place in `client-runs.json` today. The filled blocks are the record.
- The support table lists only **passing** rows. A failed row would be stored but shown as "not run".
- The OpenCode row cannot be fixed with the harness as it is (no way to mark a row not current). Its `version` field holds `0.4.0-beta.0` in `docs/client-runs.json`, which is the Purix version, while `docs/CLIENT_SUPPORT.md` still shows `<the version text>` (it was generated on 2026-11-13). **Regenerating the table now would publish `0.4.0-beta.0` as OpenCode's version next to "Supported".** That is why rule 6 says not to.

## 6. Files here

| File | Purpose |
|---|---|
| `claude-code.md`, `claude-desktop.md`, `cursor.md`, `vscode.md`, `codex.md` | one script per client |
| `HARNESS_CHANGES_PROPOSED.md` | what the harness cannot do, and a proposed change (not applied) |
| `harness-changes-proposed.patch` | the proposed change as a patch against the four scripts; applies cleanly on this tree and was tested on a scratch copy |
