# Command surface, 2026-12-07 (WP-3.7, evidence for PD-11)

**Status: evidence only. No command was renamed, added or removed.** The decision belongs to the owner (PD-11) and, as this file explains, follows PD-1.

## PD-1 (answered by the owner)

The owner stated earlier that `@purix/cli` **0.4.0-beta.4 was published to npm and dogfooded**. The repository is at **0.4.0-beta.5** (`packages/cli/package.json`, and `purix --help` prints "Purix v0.4.0-beta.5"). Whether beta.5 is published is unknown: stated by the owner earlier, confirm. This session did not check the registry.

What follows from a "yes". `AGENTS.md` (line 96) says: "Command and tool names are interfaces. Do all renames before the next `npm publish` - after publish, a rename needs a real deprecation path, not a straight edit." A version is already out, so every rename below needs the alias and the deprecation message listed in section 4. Names also live outside Purix: section 4 shows three that are written into other programs' config files.

## 1. The count, by script

`scripts/spikes/count-commands.mjs` imports `buildProgram()` from the built CLI (`packages/cli/dist/cli.js`) and walks the registered commands. It reads and prints; it writes nothing. Run on the tree this file sits in (built, version 0.4.0-beta.5):

```

top-level: 49
subcommands: 58
total: 107
hidden top-level: create, modify, hook, hooks
hidden subcommands: lang install, lang uninstall
```

Counting rules, from the script: a top-level command is a direct child of the root program; `help` (added by the commander library) is not counted; a subcommand is any command under a top-level one, at any depth; total is the sum.

| Number | Script output | Plan (Document 1, "about") | Difference |
|---|---|---|---|
| Top level | 49 | about 33 | +16 |
| Subcommands | 58 | not stated | |
| Total | 107 | about 106 | +1 |

The total is within one of the plan. The top-level figure is not: 49 against about 33. Cause not established: the plan gives no list of the 33, so this file cannot say which commands it left out. Facts that may help the next reader: 34 of the 49 top-level commands have no subcommands, 15 have subcommands; 44 are listed in `purix --help` (49 minus `create`, `modify`, `hook`, `hooks`, `statusline`); the plan's total was a count of registrations "including subcommands" and this script finds one more.

Two further counts from the same code: `READ_ONLY_COMMANDS` holds 60 paths (29 top-level, 31 subcommands), and 11 top-level commands plus 13 subcommands accept `--json` (the registrations, not the document, were counted; they match the list in `docs/CLI_JSON.md`).

## 2. Every top-level command

Columns. **Purpose** is the description string given in code (`.description(...)`); em dashes in those strings are written here as " - ". **In READ_ONLY_COMMANDS** is membership of the exact path in the set in `packages/cli/src/cli.ts` (line 270). That set means "skip reconcile and the repository lock", and its own comment says it is an allowlist so that a new command defaults to the reconciled path. It is wider than "reads only": `connect`, `login`, `start`, `provider set`, `telemetry enable` and `git-hooks install` are in it because they do not open the project's store, not because they write nothing. For a command with subcommands, "N of M subs" counts the subcommand paths in the set. **Hidden from `--help`** is yes when the command is registered hidden or is named in `UNLISTED_COMMANDS` (`cli.ts` line 496). **`--json`** is read from the registered options and agrees with `docs/CLI_JSON.md`; `status --json` prints a bare array (not enveloped, PD-15). **`--no-input`** summarises `docs/NON_INTERACTIVE.md` (its inventory, written from the code); "no question site in the inventory" means the document lists none, not that this session tested it.

| Command | Purpose | In READ_ONLY_COMMANDS | Hidden from --help | --json | --no-input |
|---|---|---|---|---|---|
| `create` | Scaffold a new component (Greenfield, Instruction Path) | no | yes (registered hidden) | no | stops before the model call if language or type checker is unknown; write confirm ends Cancelled, exit 0 |
| `modify` | Modify an existing component via the Instruction Path ( Brownfield ) | no | yes (registered hidden) | no | diff approval ends Cancelled, exit 0; flagged-text prompt ends Aborted, exit 1; first-approver registration refuses, exit 1 |
| `ingest` | Ingest an external diff (PR patch, pre-commit hook output, agent-authored diff) against a tracked component | no | no | no | flagged text: Aborted, exit 1; diff approval: Cancelled, exit 0 |
| `delete` | Permanently remove a component from the manifest (DESTRUCTIVE) | no | no | no | Cancelled, exit 0; no flag answers it |
| `start` | Set Purix up in a few questions: choose the model provider, give Purix its own API key, check it, connect your coding agent | yes | no | no | prints the manual steps and changes nothing, exit 1 |
| `change` | Describe a change in plain words; Purix finds the component and applies it (or proposes a new one) | no | no | no | as modify, plus: several matching components exits 1 (use `--component <id>`); adopt offer exits 0 with `purix adopt <file>` named |
| `migration` | Inspect and manage component migrations and drift | no; 0 of 4 subs | no | no | accept-drift, activate, rollback return without acting, exit 0 |
| `status` | List all manifest components | yes | no | yes | no question site in the inventory |
| `library` | Show the self-extending local operation library | yes | no | yes | no question site in the inventory |
| `stats` | §10 Observability: measured metrics (escalation rate, confidence trend, failure clustering, test-integrity/coverage flag rates, approval fatigue, library growth) | yes | no | yes | no question site in the inventory |
| `audit` | Dependency pinning + vuln scan + idiom check | yes | no | yes | no question site in the inventory |
| `audit-log` | Compliance audit-trail export and tamper-evidence verification | no; 2 of 2 subs | no | subs: trail, verify | no question site in the inventory |
| `diagnostics` | Review recent local diagnostics/error logs with automatic path/secret redaction | yes | no | yes | no question site in the inventory |
| `secret` | Manage stored credentials. One store per user (OS keyring when available, else an encrypted file in your user folder), not one per folder | no; 1 of 5 subs | no | subs: status | `migrate` refuses, exit 1; `set` and `rotate` take a piped value, and at a terminal under `--no-input` fail at once |
| `provider` | Choose and inspect Purix's LLM provider (BYOK) | no; 4 of 4 subs | no | subs: status, list | `trust` declined, exit 1; `set` has no prompt (flags only) |
| `tier-status` | Show current tier and what it unlocks (refreshes from the server if logged in) | yes | no | yes | no question site in the inventory |
| `backup` | Export or restore the manifest + pending operations | no; 0 of 2 subs | no | no | `restore` returns without acting, exit 0 |
| `reconcile` | Force a reconciliation pass for crash-interrupted operations | no | no | no | no question site in the inventory |
| `remember` | Record a convention or decision into Repository Memory | no | no | no | no question site in the inventory |
| `check` | Check that governed files still match what Purix recorded and the audit chain is intact (read-only; no model, no network) | yes | no | yes | no question site in the inventory |
| `evidence` | Evidence a reviewer can check without trusting Purix: bundle, PR report, git trailer | yes; 3 of 4 subs | no | subs: report | no question site in the inventory |
| `lock` | Write purix.lock.json: a hash per governed file, to commit so CI can run "purix check --strict" on a fresh checkout | yes | no | yes | no question site in the inventory |
| `tools` | Find, install and check the tools Purix runs (pytest, ruff, tsc, ...). Installs always ask you first. | yes; 3 of 6 subs | no | subs: list, plan | no question site in the inventory |
| `config` | List optional data flows, or read or change local Purix configuration for this project | yes; 2 of 4 subs | no | yes; subs: list, get | no question site in the inventory |
| `login` | Log in to sync savings history and unlock your web dashboard | yes | no | no | refuses with exit 1; no flag or variable answers it |
| `logout` | Log out and clear the local session | yes | no | no | no question site in the inventory |
| `lang` | Manage language packs and verification tooling | no; 4 of 6 subs | no | subs: list, status | no question site in the inventory |
| `adopt` | Make an indexed file changeable: register it (and its test file) as a component, then use modify / change on it | no | no | no | no question site in the inventory |
| `index` | Index codebase components (symbols only: nothing is compiled or tested) and sync manifest/components.json | no | no | no | `--full` asks; no answer ends as Cancelled, exit 0; `--yes` or `PURIX_YES=1` answers it |
| `mcp-serve` | Start the local Purix MCP server over stdio transport | no | no | no | no question site in the inventory |
| `connect` | Register Purix's MCP server with a coding agent (Claude Code, Cursor, Codex, OpenCode, etc.) - auto-detects the agent(s) in this project if none is given | yes | no | no | no agent named and none found: exit 1 with the agent list; the hook offer follows `--hooks` or `--no-hooks` |
| `hook` | Run by a coding agent's hook configuration (not by hand): reads the agent's payload on stdin and allows or blocks the call | yes | yes (registered hidden) | no | no question site in the inventory |
| `hooks` | Make Purix enforce, not just advise: block an agent's direct edits to governed files (Claude Code, Cursor, Codex, Gemini CLI, Antigravity, OpenCode) | no; 0 of 4 subs | yes (registered hidden) | no | no question site in the inventory |
| `telemetry` | Control anonymous usage data (off by default) | yes; 6 of 6 subs | no | subs: status | no question site in the inventory |
| `approve` | Approve a request an agent made through MCP (needs a terminal; list waiting requests with --list) | yes | no | no | refuses with exit 1 (needs a person at a terminal); `--list` needs no terminal |
| `deny` | Deny a request an agent made through MCP (needs a terminal) | yes | no | no | refuses with exit 1 (needs a person at a terminal) |
| `budget` | Show this repository's model spend against its ceiling, or start a new budget | no; 0 of 2 subs | no | no | no question site in the inventory |
| `watch` | Show what Purix is doing in this project, live: checks, stops, and approvals waiting for you (read-only) | yes | no | no | no question site in the inventory |
| `statusline` | One line of Purix facts for an agent's status line (Claude Code runs it and passes JSON on stdin). --install wires it into Claude Code | yes | yes (UNLISTED_COMMANDS) | no | reads the agent's JSON on stdin; not a prompt, unchanged by `--no-input` |
| `feedback` | Say whether a change helped (your own answer, kept on this machine, shown beside the measured numbers) | yes | no | no | no question site in the inventory |
| `dashboard` | Open a local, read-only page of what Purix did across your projects (127.0.0.1 only, nothing leaves this machine) | yes | no | no | no question site in the inventory |
| `digest` | Summarise the last days of this project's record beside the period before (read-only, nothing leaves this machine) | yes | no | yes | no question site in the inventory |
| `receipt` | Print one change's receipt as Markdown for a pull request (read-only; default: the latest landed change) | yes | no | no | no question site in the inventory |
| `lookup` | Turn the check of newly added packages on or off (off by default; it sends package names off this machine) | yes; 3 of 3 subs | no | no | no question site in the inventory |
| `doctor` | Show what protects a change here: what is on, off, not checked, and not isolated (reads settings; runs nothing) | yes | no | yes | no question site in the inventory |
| `git-hooks` | Run `purix check` from git's pre-commit and pre-push hooks (never overwrites a hook you already have) | yes; 3 of 3 subs | no | no | no question site in the inventory |
| `panel` | Show the Purix line in OpenCode's sidebar (OpenCode 1.x; writes one plugin file and one tui.json entry) | yes | no | no | no question site in the inventory |
| `undo` | Put back the files the last change to a component replaced (shows the diff first) | no | no | no | Cancelled, exit 0; `--dry-run` shows the plan |
| `waive` | Accept a finding for a named reason, owner and expiry date (recorded; never a pass) | no; 0 of 3 subs | no | no | no question site in the inventory |

Hidden subcommands: `lang install` and `lang uninstall` (kept only to say "moved to `purix tools`", exit 1).

## 3. Groupings

The help output already groups commands. `HELP_GROUPS` in `cli.ts` (line 487) defines five headings plus a catch-all "More", and its comment says the order "is a judgment from the workflow, not measured use". Three groupings are compared below. None is recommended here; the owner decides.

### G1. Keep all 49 names, help groups only (today)

Start here: start, connect, change, check, tools. Everyday work: undo, adopt, index, status, remember, approve, deny. Evidence and trust: evidence, waive, lock, stats, dashboard, watch, digest, receipt, feedback, audit-log, audit. Account and setup: login, logout, config, budget, provider, secret, lang, tier-status, lookup, panel. Advanced and operator: ingest, migration, library, mcp-serve, backup, reconcile, diagnostics, delete, telemetry. Unlisted: hook, hooks, statusline, create, modify (also `doctor` and `git-hooks` fall in "More").

- Gains: no name changes, so nothing breaks for the beta.4 users. Help already puts the first-run commands at the top.
- Costs: 44 names still print in one `--help`. A person scanning for "where do I see what happened" meets `evidence`, `receipt`, `digest`, `watch`, `stats`, `audit`, `audit-log` and `dashboard` as seven or eight siblings.

### G2. Fold the long tail under four parents (renames, 49 to 16 visible top-level)

Keep 12 daily names as they are: start, connect, change, check, undo, approve, deny, status, adopt, index, remember, tools. Four parents hold the rest.

| Parent | Takes in | Count |
|---|---|---|
| `evidence` (exists) | receipt, lock, waive, audit-log, audit, stats, digest, feedback, dashboard, watch | 10 |
| `config` (exists) | budget, provider, secret, lang, lookup, telemetry, tier-status, login, logout | 9 |
| `agent` (new name) | hooks, hook, statusline, panel, mcp-serve, git-hooks | 6 |
| `admin` (new name) | ingest, migration, library, backup, reconcile, diagnostics, delete, doctor, create, modify | 10 |

That is 35 moved commands, 12 + 4 = 16 visible top-level names. Total registrations do not fall: each moved name needs a hidden stub at the old path (section 4), so the script would then report about 16 + 35 = 51 top-level and the same 58 subcommands plus the 35 moved, about 144 in all (an estimate, not a run).

- Gains: a short, learnable `--help`; the daily path is unchanged; related commands sit together.
- Costs: 35 renames after a publish. Three of the old names are written into other programs' files (section 4) and cannot go away. Every script, CI file and doc that names an old command keeps working only through the stubs. `READ_ONLY_COMMANDS` is keyed on the full path, so each new path must be added or it takes the reconcile and lock path (the set's own comment warns of this default). `--json` schema names such as `purix.receipt` follow the command name today; they would need a stated rule (keep the old schema name).

### G3. Keep all names, two-level help (no rename)

Show about 12 daily commands in `purix --help` and the rest under a second page, such as `purix help --all`. The same 49 names keep working.

- Gains: the short help of G2 with no rename, no stubs, no deprecation clock.
- Costs: it reverses a stated decision. The `HELP_GROUPS` comment says "There is deliberately no second, longer help (`--all`): a person sees the whole command set in one place". A command that is not on the first page is harder to find, and the first page needs a rule for what counts as daily (the order today is a judgment, not usage data; `purix stats` could supply usage once real use exists).

## 4. What any rename needs

Facts from the code that apply to every rename:

1. **No alias mechanism is in use.** `grep` for `.alias(` in `packages/cli/src` finds only a dashboard helper, no commander alias. Commander's `.alias()` cannot point a top-level name at a nested path, so a moved command needs a hidden stub at the old path that runs the same action.
2. **The precedent for a stub exists.** `lang install` and `lang uninstall` are registered `{ hidden: true }` and print "no longer exists ... See ... purix tools". For `create` and `modify`, `legacy_commands.ts` keeps the command working, hides it, and prints one line to stderr (`LEGACY_COMMANDS_HIDDEN`, `legacyNotice()`). The second pattern is the right one for a rename: same flags, same output, one stderr line, exit code unchanged.
3. **Three names are written into other programs' configs.** `purix mcp-serve` is the command in every MCP client config `purix connect` writes (the written entry is `"command": "purix", "args": ["mcp-serve"]`). `purix hook <agent> <event>` is the command in every installed agent hook (a test in `packages/core` expects `purix hook codex pre-tool-use` in the written file). `purix statusline` is matched by a regular expression in `statusline_install.ts`. These keep working for as long as any user's files still contain them. A deprecation note on `hook` must stay silent: `cli.ts` already keeps `hook` and `mcp-serve` quiet because "an agent reads stderr as the reason for a block" and stdio is the protocol.
4. **Message wording** (proposed, using the existing pattern): `Note: "purix <old>" still works but is being replaced by: purix <new>`. Sent to stderr, once per run, never on `--json` stdout, and silent for `hook` and `mcp-serve`. The removal version is the owner's to set; none is proposed here.

Aliases and messages for G2 (the full list, one line per rename):

| Old | New | Stub message (stderr) |
|---|---|---|
| `receipt`, `lock`, `waive`, `audit-log`, `audit`, `stats`, `digest`, `feedback`, `dashboard`, `watch` | `evidence <same>` | `Note: "purix <old>" still works but is being replaced by: purix evidence <old>` |
| `budget`, `provider`, `secret`, `lang`, `lookup`, `telemetry`, `tier-status`, `login`, `logout` | `config <same>` | `Note: "purix <old>" still works but is being replaced by: purix config <old>` |
| `hooks`, `statusline`, `panel`, `git-hooks` | `agent <same>` | same wording with `agent` |
| `hook`, `mcp-serve` | `agent <same>` | no message (written into other programs' files); the old name stays for good |
| `ingest`, `migration`, `library`, `backup`, `reconcile`, `diagnostics`, `delete`, `doctor`, `create`, `modify` | `admin <same>` | same wording with `admin` (`create` and `modify` already carry a note pointing at `change`; keep that one) |

G1 and G3 need no alias and no message.

## 5. What the owner decides (PD-11)

- Whether to rename at all after a published beta (G2), or to leave names alone and work on help only (G1 or G3).
- If G2: the removal version for the old names, and whether `hook` and `mcp-serve` stay as permanent names.
- Whether PD-1's "confirm" for beta.5 changes the answer.
