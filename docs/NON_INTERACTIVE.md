# What Purix does when nobody can answer (WP-3.3, CL-4)

This is the contract for a run with no person at a terminal: a script, a pipe, CI, or a coding agent's shell call. It was written from the code (every site below was found with a search for `confirm(`, `confirmGated(`, `promptLine(`, `readInputLine(`, `withExclusiveStdin(` and `isTTY`) and from the process tests in `packages/cli/src/cli/commands/non_interactive.process.test.ts`. Those tests run the real CLI with fake model replies and stdin closed. Nothing here was run in a real agent, with a real model, or at a real terminal.

## The rules

1. **Nothing hangs.** Closed input answers every question with "no". Process tests assert each run ends on its own, within 60 seconds.
2. **No answer is never an approval.** A question that gets no answer is treated as "no", and nothing is changed.
3. **`--no-input` (or `PURIX_NO_INPUT=1`) makes every command behave as if no terminal were present, even in one.** It reads nothing from stdin, so an answer waiting there (a piped `y`) is not used. It can only stop a question being put. It never answers one, so it can never approve anything. It is a global flag and works before or after the command name. `AUTO_CONFIRM` is a separate, test-only path (`NODE_ENV=test`) and is not changed.
4. **`-y` / `--yes` / `PURIX_YES=1` are advisory only.** `--yes` exists on one command, `index`, and pre-answers its one advisory question (`index --full`). It is not accepted by `change`, `modify`, `create` or any command that approves a diff (Commander refuses it as a usage error, exit 2). `PURIX_YES=1` is read only by `index`. There is no route that approves a diff without a person. A process test proves each of these.
5. **The note goes to stderr and says what to do instead.** It names a flag only where one exists in the code. For a diff approval it says no flag approves a change, points to `--dry-run` (shows the diff, writes nothing) and to the agent route: `purix approve <id>` after an MCP request. stdout stays the command's result.
6. **Exit codes are unchanged by this package.** See "Exit codes" below.

## Exit codes (pending WP-3.2)

WP-3.2 (code 6, `approval_needed`) waits for PD-1 and PD-7 and is **not defined**. This package moves no exit code. The one value a command uses when it refuses before doing anything is `NO_ANSWER_EXIT_CODE` in `core/src/cli-io/confirm.ts`: 1, which is what those sites already used. WP-3.2 changes that one constant.

Two kinds of site exist today:

- **Refused up front, exit 1:** `login`, `start`, `approve`, `deny`, `approve --register`, `secret migrate`, the approver registration inside `change`/`modify`/`create`, the injection abort, `provider trust` declined.
- **Asked, no answer, ended as "Cancelled", exit 0:** the sites marked "0" below. A script cannot tell this from a person typing "n". Changing it moves an existing exit code, so it is left for WP-3.2 and PD-7(b). Document 1 and clig.dev ("if input is missing, fail") both point to non-zero for these.

## Inventory

"Today" means the behaviour with closed stdin, from the code. "Stream" is where the note goes. Sites marked * use the central `terminalAvailable()` / `confirm()` path, so `--no-input` reaches them without any change at the site.

| Command | Site | What it asks | With no terminal and no answer | Exit | Alternative named |
|---|---|---|---|---|---|
| `index --full` | `index.ts` `confirmGated(..., "purix_index_full")` * | "Perform full re-index of ...?" | `Cancelled.` | 0 | `--yes` / `PURIX_YES=1` |
| `create` (and `change` for a new component) | `lifecycle.ts` preflight: `greenfield_preflight.ts` `if (!io.interactive) return { ok: false, message: ... "purix tools install <id>" ... }` | which language, which type checker | stops before the model is called, names `purix tools install <id>` or `purix config set language <id>` | 1 | yes, in the message |
| `create` | `lifecycle.ts` `confirmGated(..., "create_write")` * | "Write these files and register the component?" | `Cancelled — nothing written.` | 0 | `--dry-run`; agent route |
| `modify` / `change` | `lifecycle.ts` `confirmGated(..., "intent_refinement")` * | "Proceed with this interpretation?" | `Cancelled — nothing touched.` | 0 | `--dry-run` |
| `modify` / `change` | `lifecycle.ts` `confirmGated(..., "injection_risk_proceed")` * (twice) | send flagged text to the model anyway? | `Aborted after suspicious content was flagged` | 1 | none: a person looks at the text |
| `modify` / `change` | `lifecycle.ts` `confirmGated(..., trust_gate / contract_changing / deterministic_override_floor / escalation_fix)` * | "Apply this change to real files now?" (the diff approval) | `Cancelled — no real files touched.` | 0 | `--dry-run`; `purix approve <id>` for an agent's request |
| `modify` / `change` / `create` | `core/security/auth.ts` `assertAuthorizedToApprove` (first call on a project) | "Register ... as the sole approver now?" | throws: "this shell cannot ask ... run: purix approve --register" | 1 | yes, in the message |
| `change` | `change.ts` `promptLine("Choose 1-N ...")` * | which of several components | `No choice made — nothing changed. To skip this question, re-run with --component <id>.` | 1 | `--component <id>` |
| `change` | `change.ts` `promptLine("Register it as a component now and continue? [y/N]")` * | adopt an indexed file first | `Nothing changed. To do it yourself: purix adopt <file>` | 0 | `purix adopt <file>` |
| `change --steps` | `change_steps.ts` `confirmGated(..., "change_set")` * | "Apply all N steps to your files now?" | `Cancelled — nothing was changed.` | 0 | `--dry-run`; agent route |
| `ingest` | `lifecycle_ingest.ts` `confirmGated` x2 (`injection_risk_proceed`, `diff_ingest` / `escalation_fix`) * | send flagged text on; apply the diff | `Aborted ...` (exit 1) / `Cancelled — no real files touched.` (exit 0) | 1 / 0 | agent route for the diff |
| `delete` | `lifecycle_delete.ts` `confirmGated(..., "component_delete")` * | "This will permanently delete ... Continue?" | `Cancelled — nothing deleted.` | 0 | none: a person has to |
| `undo` | `undo.ts` `confirmGated(..., "undo")` * (two sites) | "Restore these files now?" | `Cancelled: no files touched.` | 0 | `purix undo <x> --dry-run` shows the plan |
| `migration accept-drift`, `migration activate`, `migration rollback` | `migrations.ts` `confirmGated` x3 (`accept_drift`, `migration_activate`, `migration_rollback`) * | accept / activate / roll back | returns without acting; no code set | 0 | none: a person has to |
| `backup restore` | `backup.ts` `confirmGated(..., "restore")` * | "This will WIPE and replace the current manifest ... Continue?" | returns without acting; no code set | 0 | none: a person has to |
| `approve <id>`, `deny <id>` | `approve.ts` `if (!deps.interactive)` (now `terminalAvailable()`) | the final yes/no | `Approve needs a person at a terminal. Nothing was changed.` (stdout) | 1 | none: a person at a terminal. The agent route is the request id |
| `approve --register` | `approve.ts` `runRegister` | one-time approver registration | `Registering an approver needs a person at a terminal. Nothing was changed.` (stdout) | 1 | none |
| `login` | `auth.ts` `if (!stdinTerminalAvailable())` | email, then a code | `needs a terminal ... No flag or environment variable answers these questions, and --no-input turns them off.` (stderr) | 1 | none exists |
| `start` | `start.ts` `interactive: terminalAvailable()`; `start_flow.ts` `NOT_A_TERMINAL_LINES` | provider, key, agent | prints the manual steps (`purix provider set`, `purix secret set`, `purix connect`), changes nothing | 1 | yes, the manual steps |
| `secret migrate` | `security.ts` `if (!terminalAvailable())` | copy keys, remove old copy | `needs a person at a terminal ... Nothing was changed.` (stderr) | 1 | none |
| `secret set` / `secret rotate` / `start` key entry | `secret_input.ts` `readSecretValue` | the value, hidden | a piped value is accepted (data, not a prompt). At a terminal under `--no-input` it fails at once: `No value on stdin ... Pipe it in, e.g.: printf %s "$KEY" \| purix secret set NAME` | 1 | pipe the value |
| `connect` | `connect.ts` `pickAgent` * and the `terminalAvailable()` check | which agent | `No coding agent was found ... there is no terminal to ask in. Nothing was connected.` plus the agent list | 1 | `purix connect <agent>` |
| `connect` | `connect_extras.ts` `canPrompt(env, stdin, stdout, noInput)` for the hook offer and the package-check question | install hooks? send package names? | not asked; the hook offer follows `--hooks` / `--no-hooks`; the lookup question is skipped | unchanged | `--hooks` / `--no-hooks` |
| `provider trust` | `provider.ts` `confirm("Send your KEY key to URL?")` * | accept a project's custom endpoint | `Not accepted. Nothing changed.` | 1 | none. The note's default advice (the MCP tools) is wrong here; a proposed fix is in the handoff |
| `provider set` | none | no prompt; every input is a flag | a missing custom-provider flag is named in stderr | 1 | the flags |
| `escalate` (inside modify/change) | `core/recovery/escalate.ts` `confirm()` x2 * | send flagged dependency text on; promote a fix to the library | not sent / not promoted, recorded as "no" | n/a | none |
| `observe` (statusline hook) | `observe.ts` `readStdin` | not a prompt: reads the agent's JSON from stdin | unchanged by `--no-input` | n/a | n/a |

## What a script or an agent should do

- Check the exit code, and read stderr for the alternative.
- Use `--dry-run` / `-n` on `change`, `modify`, `create` to see the diff without applying it.
- For a change that must be approved: let the agent use the MCP request route and have a person run `purix approve <id>` (`purix approve --list` shows ids). A person at a terminal can run the command directly.
- Add `--no-input` (or set `PURIX_NO_INPUT=1`) to be sure no question is ever put, even if a terminal happens to be attached.

## Known gaps

- Exit 0 after a question that nobody could answer (see "Exit codes"). WP-3.2.
- `approve`, `deny`, `approve --register` write their refusal to stdout. Moving it to stderr changes what existing tests read and is left.
- `provider trust` shows the default "instead" text, which names the MCP tools. `provider.ts` belongs to another session; the fix is one argument: `confirm(question, { instead: "..." })`.
- `escalate.ts` treats `--no-input` as "no" through `confirm()`, and keeps asking `assertAuthorizedToApprove()` first before the library-promotion question; with no approver on record that throws after a fix was verified. Not changed here.
