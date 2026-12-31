# Environment variables Purix reads

This is the one list. `pnpm run env-docs-check` fails when the code reads a variable that is not written here in backticks. It checks that a name is listed, not that the description is right: the descriptions below come from reading the code that reads each variable and were not run against a real agent, Windows or macOS.

Core reads its variables only through `packages/core/src/platform/env.ts` (three functions, so the kind of read is visible at the call site). The cli and mcp-server packages read a few directly; those are in the last table.

## Defined by Purix (`purixEnv`)

| Variable | Read in | What it does |
|---|---|---|
| `PURIX_API_URL` | `security/api_client.ts` | Address of the Purix service; a default address is used when it is not set. |
| `PURIX_COST_CEILING_USD` | `llm/budget.ts` | The spend ceiling for model calls. |
| `PURIX_COVERAGE_MIN` | `verify/coverage_policy.ts` | A share from 0 to 1: the share of a change's executable lines that a test must have run before the coverage policy `block` lets it through. Read only by `block`. Without it the policy profile decides (`purix.policy.json`: strict `0.9`, standard `0.75`, relaxed none; these are the author's choice, only the 0.9 has a per-commit published source). It can raise a minimum the team wrote in `purix.policy.json` but not lower it. A value that is not understood is reported and the profile's value is used. |
| `PURIX_COVERAGE_POLICY` | `verify/coverage_policy.ts` | What to do with the coverage of the changed lines: `off` (not measured, nothing said), `warn` (the default in every profile: lines no test ran are named, nothing is blocked) or `block` (a change under the minimum is stopped, with no repair attempt; opt-in, never the default). It overrides the profile, but it cannot lower a policy the team set in `purix.policy.json` (`coverage.policy`): it leaves no record, so past a block the team chose there are two audited ways, `purix waive add --rule coverage ...` and a one-run override with a reason. A file the report did not mention is never counted as covered. |
| `PURIX_DEP_LOOKUP` | `security/dep_lookup.ts` | Off until you turn it on. When set, it decides on its own (a value that turns it off wins over the stored answer). When unset, the answer stored by `purix lookup on|off` (asked once at the end of `purix connect`, in a terminal only) decides, except in CI, where only this variable counts. `osv`, `registry`, `all` (or `1`) turns on the lookup of dependencies a change adds: names and exact versions go to api.osv.dev and/or the package registry. See `docs/internal/history/DECISIONS-2026-11-12.md`. |
| `PURIX_DEV_TIER` | `licensing/tier.ts` | Overrides the licence tier. For development and tests. |
| `PURIX_DUPLICATION_CHECK` | `verify/duplication.ts` | Off by default. Set to `1` to count, for each verified change, the lines of the changed files that sit in a repeating block of six or more lines elsewhere in the project, before and after. Runs on this machine, no network, information only. |
| `PURIX_HEAL_EARLY_STOP` | `recovery/heal_config.ts` | Settings for when the repair loop stops early. |
| `PURIX_INTERNAL_LANGUAGES` | `language/registry.ts` | When it is `true`, the registry starts with the internal language providers. |
| `PURIX_LLM_PROVIDER` | `llm/providers.ts` | Chooses the model provider. |
| `PURIX_LLM_TIMEOUT_MS` | `platform/net.ts` | Time limit for a model request, in milliseconds. |
| `PURIX_MUTATION_CHECK` | `verify/mutation_run.ts` | Off by default. Set to `report` to make small edits to the changed lines of JavaScript/TypeScript source (and, with pytest tests selected, Python source), inside the verification copy, and report which edits no selected test noticed. A team can turn it on for everyone with `"mutation_check": "report"` in `purix.policy.json`; this variable cannot then turn it off. Time and count limited. Information only, never a gate. |
| `PURIX_NO_INPUT` | `core/src/cli-io/confirm.ts` | `1` is the same as `--no-input`: no question is ever put to a person, even at a terminal, and nothing is read from stdin, so an answer waiting there is not used. It can only stop a question being asked, never answer one, so it never approves anything. See `docs/NON_INTERACTIVE.md`. |
| `PURIX_RESULT_LINE` | `observe/result_line.ts` | Set to `off` to stop Purix adding its one-line summary (checks, stops, spend, budget left) to MCP replies. On by default. |
| `PURIX_SANDBOX_ENV_PASS` | `sandbox/sandbox_env.ts` | Names of extra variables to pass into the sandbox. The sandbox otherwise filters the environment. |
| `PURIX_SCHEDULER_POLL_MS` | `state/scheduler.ts` | How often the scheduler polls, in milliseconds (30,000 by default). |
| `PURIX_SECRET_BACKEND` | `security/user_secrets.ts` | Where `purix secret set` keeps a key: `auto` (default: the OS keyring when it works, otherwise an encrypted file in your user folder), `file` (never touch the keyring; use this on a server or in CI with no desktop session) or `keyring` (never fall back to a file; fail instead). In `auto` mode the real keyring is also skipped when `NODE_ENV=test`, when `CI` is set, or when `PURIX_USER_DIR` is set. |
| `PURIX_STRICT_ISOLATION` | `sandbox/sandbox_env.ts` | Strict isolation switch; read as a trimmed, lower-cased text value. |
| `PURIX_USER_DIR` | `usage/consent.ts` and others | Where Purix keeps its per-user folder; defaults to the folder under the home directory. |
| `PURIX_WEBHOOK_SECRET` | `cli-io/notify.ts` | Secret for the notification webhook; a secret stored with `purix secret set PURIX_WEBHOOK_SECRET` is used when it is not set. |
| `PURIX_WEBHOOK_URL` | `cli-io/notify.ts` | Address of the notification webhook. |

## Defined by the platform, only read (`ambientEnv`)

| Variable | What Purix does with it |
|---|---|
| `AUTO_CONFIRM` | With `NODE_ENV=test`, answers confirmation prompts automatically (`cli-io/confirm.ts`). Ignored outside tests. |
| `CI` | Read as the usual continuous-integration marker. |
| `DO_NOT_TRACK` | Read as the usual opt-out marker. |
| `HOME` | The home directory, where it is used to find the user folder and agent settings. |
| `NODE_ENV` | `test` changes some prompts (see `AUTO_CONFIRM`). |

## Read from the environment snapshot (`envSnapshot`)

These are read in `llm/context/config.ts`, which receives the environment as a parameter (`loadContextConfig(env = envSnapshot())`) instead of calling `purixEnv`, so they are not in the `PURIX_ENV` list in `platform/env.ts`. They set how much of a project's files goes into a model call. Sizes are estimated tokens (3.5 characters per token, `llm/context/tokens.ts`; not a tokenizer). The defaults are conservative starting points, not measured optima (see the comment at the top of `config.ts`). A number that is not a number, or is below its minimum, is ignored and the default is used. `docs/CONTEXT_MAP.md` shows where each cap applies.

| Variable | Read in | What it does |
|---|---|---|
| `PURIX_CONTEXT_PACK` | `llm/context/config.ts` | On by default. `off`, `0`, `false` or `no` (any letter case) turns the context pack off: the model call gets the legacy content (all files of the component, no focusing, no project notes; `llm/context/pack.ts`). |
| `PURIX_CONTEXT_FULL_MAX_TOKENS` | `llm/context/config.ts` | A component whose files are at or below this many estimated tokens is sent in full. Default 12000, minimum 500. |
| `PURIX_CONTEXT_FOCUSED_MAX_TOKENS` | `llm/context/config.ts` | Above the full limit, the file section is cut down to at most this many estimated tokens. Default 6000, minimum 200. It is never larger than `PURIX_CONTEXT_FULL_MAX_TOKENS`: a larger value is lowered to it. |
| `PURIX_CONTEXT_NEIGHBOR_MAX_TOKENS` | `llm/context/config.ts` | When a call escalates, the files of neighbouring components (dependencies first, then dependents) are added up to this many estimated tokens. Default 6000, minimum 500. |
| `PURIX_PROJECT_CONTEXT` | `llm/context/config.ts` | On by default. `off`, `0`, `false` or `no` stops the project notes being added to a model call. |
| `PURIX_PROJECT_CONTEXT_MAX_TOKENS` | `llm/context/config.ts` | The most estimated tokens of project notes added to a call. Default 500; `0` adds none. Whole sections only, never a fragment. |

## Names that come from data

Some names cannot be listed because the data owns them: each model provider's key variable, per-model overrides, and brand-prefixed overrides, all read through `dataDrivenEnv` in `platform/env.ts`. Look at `llm/providers.ts` for the provider names.

| Name pattern | Read in | What it does |
|---|---|---|
| `PURIX_TIER_<CALL>` | `llm/router.ts` | Pins one call type to the `low` or `high` model tier, for example `PURIX_TIER_REPAIR=high`. `<CALL>` is the call type in upper case. Any other value is ignored. The name is built at run time, so `env-docs-check` cannot list each one; this row is the rule. |

## Read directly in the cli and mcp-server packages

| Variable | Read in | What it does |
|---|---|---|
| `PURIX_MCP_AUTO_APPROVE` | `mcp-server/src/server.ts` | `1` means nobody is asked to approve a gated action in this MCP session. Meant only for CI. |
| `PURIX_MCP_READ_ALLOW` | `mcp-server/src/server.ts` | Extra directories an agent-supplied read path may point into, split on the operating system's path separator. |
| `PURIX_MCP_MAX_GATED_ACTIONS` | `mcp-server/src/server.ts` | Limit on gated-action attempts in one MCP session. |
| `PURIX_MCP_MAX_IDENTICAL_CALLS` | `mcp-server/src/repeat_guard.ts` | How many times one identical change request (same words, same files) may be made in 30 minutes before the server answers "stopped" instead of running it again. Default 3. |
| `PURIX_MCP_AGENT_ID` | `cli/src/cli/commands/connect_agent.ts` | The agent's name in the audit trail. Written into the MCP server entry that `purix connect` creates. |
| `PURIX_YES` | `cli/src/cli/commands/index.ts` | `1` pre-answers one command's advisory prompt, like `--yes`. It never affects diff approval on create, modify or change. |
| `PURIX_QUIET` | `cli/src/cli/output.ts` | `1` turns on quiet output. |
| `PURIX_HOOK_PAYLOAD_LOG` | `cli/src/cli/commands/hook.ts` | A file path. When set, hook calls and answers are appended to it, as evidence for real-agent runs. Off by default. |
| `PURIX_DEBUG_TIMING` | `cli/src/cli.ts` | `1` prints start-up timing. |
| `PATH`, `PATHEXT` | `core/src/doctor/protection_facts.ts` | Read from the environment snapshot only to find whether a checker program (python, bubblewrap) is present. Never written or logged. Not covered by `env-docs-check`, which looks for `PURIX_` names. |
