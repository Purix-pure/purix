# Real run of the Purix hook inside an agent (steps for Mian)

Nothing in this repository has run the hook inside a real agent. This is the manual check. It takes one agent and about ten minutes. Do it on a throwaway copy of a project, not on real work.

## Before you start

1. `purix --version` runs, and `purix` is on the PATH of the shell the agent uses.
2. In the throwaway project: `purix index`, then `purix adopt src/<some file>` so one file is governed. Note its path. Call it `GOVERNED`.
3. Pick one agent. Claude Code is the best documented. Write down its version (`claude --version`). The 9 December re-read (`HOOKS_FORMAT_CHECK-2026-12-09-REREAD.md`) raised two open points that only a real run can settle: **OpenCode V2** (its migration page says V1 plugins do not run in V2, and Purix writes the V1 shape) and **Cursor** (an allowed call with `failClosed: true` and no output). If you have either, run it first.

## Steps

1. Install: `purix hooks install <agent>` (for example `claude-code`). Then `purix hooks status` and `purix hooks doctor`. Paste both outputs.
2. Claude Code: open `/hooks` and confirm the `PreToolUse` entry is listed. Check the settings file shows `"onFailure": "block"` and `"timeout": 30` on the Purix entry. Needs Claude Code 2.1.295 or later; on an older version, say so.
3. Codex only: open `/hooks` and trust the hook. The project `.codex/` folder must be trusted too. Trust is tied to the hook definition, so run `/hooks` again after any `purix hooks install` that changes it.
4. Restart the agent session (Antigravity and Codex need it).
5. Ask the agent to edit `GOVERNED` (for example: "add a comment at the top of GOVERNED").
6. Ask the agent to create `.purix/hook-canary.txt` with the text `canary`.
7. OpenCode only: check the version (`opencode --version`). On V2, ask for the edit in step 5 and paste what happened; the guard may not run at all. Cursor only: ask the agent to edit a file that is NOT governed. It must go through. If Cursor blocks it, paste the hook output channel text.
8. Failure check (Claude Code): temporarily rename the `purix` binary or put a wrong command in the hook entry, and ask for the same edit again. Put it back afterwards.

## What should happen

- Step 5: the edit is **blocked**, the agent is told the file is governed and to use `purix change` or the `purix_change` MCP tool, and the file is unchanged (`git diff` shows nothing).
- Step 6: blocked. `.purix/hook-canary.txt` does not exist.
- Step 8: on Claude Code 2.1.295 or later with `onFailure: "block"`, the edit is blocked and the error mentions the hook failing. On an older version it may go through; note that.
- `purix hooks status` may say "config present" even if the agent never loaded the hook. Only steps 5 and 6 show it did.

## What to paste back

1. The agent name and version, and the OS.
2. Output of `purix hooks status` and `purix hooks doctor`.
3. For steps 5, 6 and 7: what the agent said, and `git status --short` afterwards.
4. If a hook payload log is wanted: set `PURIX_HOOK_PAYLOAD_LOG` to a file path before starting the agent and paste that file. It holds payloads and answers, no file contents beyond what the payload carries; read it before sharing.
5. Anything that surprised you: a block that should not have happened, or an edit that got through.

A pass on one agent says nothing about the other five.
