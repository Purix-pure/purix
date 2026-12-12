# Hook format check: six agents, 7 December 2026 (WP-3.5, CL-6)

**Where a page is covered by `docs/HOOKS_FORMAT_CHECK-2026-12-09-REREAD.md`, that document replaces the "excerpt only" status here.**

**What this is.** Each agent's hook format compared with what Purix writes and reads (`core/src/hooks/install.ts`, `protocol.ts`, `decide.ts`, `cli/src/cli/commands/hook.ts`).

**How it was read, and the limit.** Every source below was reached through a search tool that returns excerpts, not whole pages. No vendor page was read from top to bottom. A quote is a line from an excerpt that carried the vendor's own domain (`code.claude.com`, `cursor.com`, `developers.openai.com`, `geminicli.com`, `opencode.ai`). A row says **vendor excerpt**, **third party** (a package, an article or a forum post that describes the vendor) or **not reached**. Nothing here was run in a real agent. The word "verified" below means "the line was seen in a vendor excerpt", not "tested".

## Table

| Agent | Payload fields (PreToolUse) | How a block is signalled | If the hook fails, crashes or times out | Config location | Status |
|---|---|---|---|---|---|
| Claude Code | common fields plus `tool_name`, `tool_input`, `tool_use_id` (`session_id`, `transcript_path`, `cwd`, `permission_mode`, `hook_event_name` are in the sample payloads) | exit 2 with the reason on stderr; or exit 0 with `hookSpecificOutput.permissionDecision` of `allow`, `deny`, `ask` or `defer` | not a block, unless the entry sets `"onFailure": "block"` (Claude Code 2.1.295 or later) | `.claude/settings.json`, `.claude/settings.local.json`, `~/.claude/settings.json` | vendor excerpt |
| Cursor | not seen in a vendor excerpt for `preToolUse`; Purix reads `tool_name`, `tool_input`, `workspace_roots` | exit 2 (the vendor says it equals `permission: "deny"`), or `{"permission":"deny"}` | other exit codes: the action proceeds, fail-open by default; `failClosed: true` changes that | `<project>/.cursor/hooks.json`, `~/.cursor/hooks.json` | exit codes, locations: vendor excerpt. `failClosed` and `preToolUse` output shape: third party |
| Codex | not in an OpenAI excerpt. A third-party reading shows `session_id`, `cwd`, `hook_event_name`, `model`, `permission_mode`, `turn_id`, `tool_name`, `tool_input`, `tool_use_id`; for `apply_patch` the patch text is `tool_input.command` | exit 2 with the reason on stderr, or a deny JSON (third party) | third party says any other failure, including a timeout, marks the hook failed and the tool runs | `~/.codex/hooks.json`, `~/.codex/config.toml`, `<repo>/.codex/hooks.json`, `<repo>/.codex/config.toml` | locations, trust, timeout: vendor excerpt. Payload and block signal: third party |
| Gemini CLI | `BeforeTool`; the `matcher` is compared with the tool name (`write_file`, `run_shell_command`, `mcp_<server>_<tool>`) | exit 2 (reason from stderr), or exit 0 with `{"decision":"deny","reason":...}` (`"block"` is an alias) | exit codes other than 0 and 2 are a warning; the CLI continues | `.gemini/settings.json`, `~/.gemini/settings.json`, `/etc/gemini-cli/settings.json`, extensions | vendor excerpt |
| Antigravity | not seen in a vendor excerpt | `{"decision":"deny","reason":...}` on stdout; `deny` "hard blocks" | third party (a live test on agy 1.1.2): fails closed on a missing or malformed decision | `.agents/hooks.json`, `~/.gemini/config/hooks.json` | a copy of the vendor's hooks page inside a GitHub issue gives the locations and `deny`; the rest is third party |
| OpenCode | a plugin hook `tool.execute.before(input, output)`: `input.tool`, `output.args` | the plugin throws an `Error` | not described in the excerpts; Purix's plugin throws when it cannot run the command | `.opencode/plugins/`, `~/.config/opencode/plugins/` | vendor excerpt. The docs page is labelled "OpenCode V1" |

## Quoted lines

Each is one short line from one source.

- **Claude Code** (code.claude.com/docs/en/hooks): "In addition to the common input fields, PreToolUse hooks receive tool_name, tool_input, and tool_use_id." On failure: "To block the action instead, set "onFailure": "block" on a command, http, or mcp_tool hook." And: "Without onFailure set, the same missing script is a non-blocking error and ls runs." A 600-second default timeout is named for a background hook in the same excerpt; the 600-second default for a command hook comes from the third-party articles quoting the reference (the dev.to and wmedia.es pages), not from an excerpt of the vendor page itself.
- **Cursor** (cursor.com/docs/agent/hooks): exit code 2 is "Block the action (equivalent to returning permission: "deny")", and other exit codes mean the hook failed and the action proceeds, "fail-open by default".
- **Codex** (developers.openai.com/codex/hooks): "Before a non-managed command hook can run, Codex requires you to review and trust the exact hook definition." Also: "Project-local hooks load only when the project `.codex/` layer is trusted." Trust is kept against the hook's hash, so a new or changed hook is skipped until reviewed. `--dangerously-bypass-hook-trust` runs enabled hooks without the trust record for one run. Timeout is in seconds; the Japanese edition says the default is 600 for most hooks.
- **Gemini CLI** (geminicli.com/docs/hooks/reference): "Exit Code 2 (Block Tool): Prevents execution." The index page lists exit 0 as the preferred code, "including intentional blocks (for example, {"decision": "deny"})".
- **Antigravity** (a copy of antigravity.google/docs/hooks in a GitHub issue): `"deny" : Hard blocks execution immediately.` The same copy says hooks in `~/.gemini/antigravity-cli/settings.json` are not loaded.
- **OpenCode** (opencode.ai/docs/plugins): the example plugin hook `tool.execute.before` throws `new Error("Do not read .env files")`.

## What differs from what Purix writes or says

| # | Row | Finding | Action |
|---|---|---|---|
| 1 | Claude Code `onFailure` | The page supports what `install.ts` already writes: `onFailure: "block"`, a 30-second timeout, the wrapper kept for older versions. A settings validator is reported to accept only `"continue"` or `"block"` (third party), which matches. | None. **No config change was needed**, so no config diff exists. The checklist in `HOOK_REAL_RUN.md` has Mian confirm it on a real version. |
| 2 | Codex trust | `HOOKS.md` says to open `/hooks` and trust once. The excerpts add two things it does not say: the project `.codex/` layer itself must be trusted, and trust is tied to the hook's hash, so **every re-install that changes the entry needs a new review**. | Added to `HOOKS.md` (a short note) and to `HOOK_REAL_RUN.md`. |
| 3 | Codex block and failure | Only third-party sources give exit 2 and the fail-open behaviour. Purix's wrapper already maps every other exit code to a block. | None; the row stays "third party". |
| 4 | Antigravity timeout unit | `install.ts` writes `timeout: 10`. No source seen states the unit. | Left as is; listed in the checklist as something to watch. |
| 5 | OpenCode V1/V2 | The plugin docs page says it is for OpenCode V1 and points to V2 docs elsewhere. Purix's `.opencode/plugins/purix-guard.ts` follows the V1 page. Whether V2 loads it was not checked. | Open question for Mian. |
| 6 | OpenCode subagents | A report on the OpenCode repository says `tool.execute.before` does not see calls from subagents started by the `task` tool (third party; the vendor did not confirm it in an excerpt). `HOOKS.md` already carries this as "reported". | None. |
| 7 | Cursor `failClosed` | Seen only in third-party text. `install.ts` writes it. | None. |
| 8 | Test fixtures | `scripts/ci-hook-flow.mjs` sent only the fields Purix reads. | The Claude Code and Codex payloads now carry the full field set listed above. `pnpm run ci-hook-flow` passes before and after (all checks passed). No engine behaviour changed. |

## Not done

- No real agent was run. `purix hooks doctor` steps 2 and 3 still use simulated payloads.
- Cursor, Codex and Antigravity payload fields for the file tools were not read from a vendor page.
- `docs/HOOKS.md` still says hooks have not been run inside any real agent. This document makes no stronger claim.
