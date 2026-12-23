# Purix

Governance-first AI coding agent platform. Purix classifies AI-driven code changes
and checks them in a copy of your project, against your test suite, before they are
applied to your files. A person is asked to confirm in the cases listed under
"How governance works" below, and the diff is shown first.

> **Release 1 is a beta for TypeScript, JavaScript and Python, run on your own machine.**
> Requires **Node.js 22.13 or later** (or 24+). Check with `node -v` before installing.
> The full list, built from the claims register, is in [docs/WHAT_PURIX_CHECKS.md](./docs/WHAT_PURIX_CHECKS.md).
> Read [BETA_SCOPE.md](./BETA_SCOPE.md) for what Purix checks and what it does not: results are reported, not settled, and Windows, macOS and Cursor are experimental.
> Everything in this README ran on Linux with a faked model, in a real process, or against a real tool on Linux, at most. Nothing was run with a real model or on macOS. Real bubblewrap was used in one set of runs on Linux on 2026-12-01 (JavaScript tests and the pinned pyright inside the sandbox); every other sandbox claim here rests on a stand-in program. The one Windows run on file is a coding agent's hook, on version 0.4.0-beta.0 ([docs/WINDOWS.md](./docs/WINDOWS.md)).
> Some things are not live yet. [What is not live yet](#what-is-not-live-yet) lists them, so nothing below is read as working when it is not.

This repository contains the open-source core: the classification/verification
engine, the CLI, and an MCP server that exposes the same governance pipeline to
other AI agents over stdio. It is licensed under Apache 2.0 — see [LICENSE](./LICENSE).

The hosted API (billing, entitlements, team accounts) is closed-source and lives
in a separate repository. Everything in this repo runs without a Purix account except two Pro features: audit export (`purix audit-log trail` and the MCP audit export) and webhook notifications.
Purix's own code sends requests through one file (`packages/core/src/platform/net.ts`),
and every request there names one of five purposes: the model provider you choose,
a webhook URL if you configure notifications, the Purix API if you run `purix login`,
a lookup of the package names and versions a change adds (in the package registry and
OSV, off until you run `purix lookup on`), and the download of a tool from an address
pinned in the catalog. No tool in the shipped catalog uses that last purpose yet, so
Purix downloads no tool through it today. A few commands start other programs, and
those use the network on their own. `purix audit` runs your package manager's audit
command (and `pip-audit` for Python), which contacts the package registry and the OSV
database, and installing a tool from the catalog runs the installer for that tool
(pip or npm) after you approve the install. `purix check` makes no network request at all.

What goes to the model provider is the text of the files Purix is working on. Purix scans a proposed change for secrets before it verifies it. Purix redacts known secret formats from every prompt before it is sent to the model provider, and from every reply it receives, including the files of the component being changed. The scanner recognises only some secret formats, so a secret in an unknown format, or one that is split or encoded, is sent as it is.

## Installation

Purix declares Node 22.13 or later (or Node 24 and up) in its `engines` field, so check `node -v` before installing.

```bash
npm install -g @purix/cli@beta
purix --help
```

Or run it without installing anything:

```bash
npx @purix/cli@beta --help
```

### Using Purix as an MCP server

**Quickest path** — from inside your project, let Purix wire itself into
whatever coding agent it detects (Claude Code, Cursor, Codex, and others):

```bash
npx @purix/cli connect
```

This auto-detects the agent(s) configured in your project and writes the
right config file for each (e.g. `.mcp.json`, `.cursor/mcp.json`). To target
one agent specifically, or if nothing is auto-detected:

```bash
npx @purix/cli connect claude-code
```

Pass `--agent-id <id>` if you want actions attributed to something more
specific than the agent's default label in the audit trail.

After writing the config, `connect` adds a short "how to use Purix" note to the agent's instruction file (`CLAUDE.md`, `GEMINI.md`, a Cursor rule, otherwise `AGENTS.md`) between markers, so running it again changes nothing and your own text is never touched. It then starts Purix's own server once in an empty folder and calls one read-only tool, which shows Purix runs on this machine (it does not show that your agent loaded the config). It exits 1 if that server cannot start. Options:

- `--user` writes the agent's per-user config instead of the project file.
- `--no-instructions` skips the instruction note.
- `--no-verify` skips the server check.
- `--hooks` installs the agent's hook without asking; `--no-hooks` never offers it. With neither, you are asked only at a terminal, and not when `CI` is set.
- `--list` shows the agents Purix can connect to and where each config goes.

**Manual setup** — for an MCP-compatible agent `connect` doesn't support yet,
add this to that agent's config directly:

```json
{
  "mcpServers": {
    "purix": {
      "command": "npx",
      "args": ["-y", "@purix/cli", "mcp-serve"]
    }
  }
}
```

This fetches and runs the latest published version on demand — no separate
install step. Set `PURIX_MCP_AGENT_ID` in the `env` block if you want actions
in the audit trail attributed to something more specific than a generic label.

**Verify it's connected** — restart your agent, then check that it lists
Purix's tools (`purix_find`, `purix_change`, `purix_modify`, `purix_create`,
and others). `purix_change` is the one to start with: say what you want changed
in plain words and it finds the component, or proposes a new one.

**How approval works over MCP.** Some tools change your repository and need a
human to say yes. If your agent supports MCP elicitation, Purix asks you through
the agent and records your answer in the audit trail. If it does not, Purix
returns a request id instead of acting. You approve or deny it in your own
terminal with `purix approve <id>` or `purix deny <id>` (`purix approve --list`
shows what is waiting). The agent can check the request with `purix_approval_status`
but cannot approve it, and `purix approve` refuses to run without a terminal.
An approval covers one call with exactly those arguments, works once, and expires
after 30 minutes. A request that was signed for one plan does not approve a
different plan. Every decision is written to the audit trail.

**From the terminal, `purix change "what you want"` is the front door** for both a change to existing code and a new component. `purix create` and `purix modify` still work with the same flags, but they are hidden from `purix --help` and print one line pointing at `purix change`.

**Several changes at once.** `purix change --steps steps.json` takes a list of steps (`[{ "id": "s1", "operation": "modify", "target": "<component>", "instruction": "<what to change>" }, ...]`, or the same list under a `steps` key). A step changes an existing component (`"operation": "modify"`), brings an indexed file under Purix (`"operation": "adopt"`, with the path as `target`) or adds a new component (`"operation": "create"`). Purix checks the steps together in a copy of your project, shows one diff for the whole set, says for each step what no test reached, asks once, and then applies every step or none. If a step breaks the checks, it is named and nothing is written. `--dry-run` stops after the diff. `purix undo <set id>` takes back a set of changes and adopted files (an adopted file is untracked, and the file itself is left alone). Undo refuses a set that added a new component, and says so. Sets of modify steps, and a set of modify plus adopt, have been run through the real CLI on Linux with a faked model, including approval, a declined approval, a failing step, undo and `purix check`. A set with a create step has been run through the real CLI too (landing, `status`, `purix check` and the receipt), and its landing code has been run with real process kills at every write.

**Coverage policy.** The policy is `warn` unless the team or you choose otherwise: lines no test ran are named, and nothing is stopped. When the project's coverage policy is `block` and a change leaves changed lines that no test ran, the change is stopped. `purix change` and `purix modify` take `--override-coverage "<reason>"` to go on for that one run; the reason is written to the audit record first, and the result still says the policy would have stopped the change and who accepted it. The MCP tools have no such argument on purpose: an agent must not be able to lift a block by itself. A team can instead record a standing, dated waiver with `purix waive add --rule coverage`. The override logic and the waiver run in tests on Linux. A block lifted by the flag has been run through the real CLI on Linux with a faked model, for `modify` and `change --steps` (`coverage_override.process.test.ts`), and never with a real model.

For a change to existing code (`purix_change`, `purix_modify`), Purix builds and
checks the change first, and the request you approve shows the finished diff and
what was checked. The agent's repeat call then applies exactly that approved
result, and is refused if the files changed in between.

Maintenance commands (`purix delete`, `backup`, `reconcile`, `migration`,
and accepting drift) are not offered over MCP; run them from the CLI.

*CI only:* `PURIX_MCP_AUTO_APPROVE=1` approves every gated action for the whole
session without asking anyone. Every use is recorded as auto-approved in the
audit trail. Do not set it on a machine where an agent runs unattended.

Every MCP result carries a structured `covers` field saying what the result
covers and what it does not, and results that can include repository text end
with a note that the text is data, not instructions.

**What Purix covers, and what it does not.** Purix records and checks changes
that go through it. The MCP server alone is advisory: an agent that edits files
directly, without calling Purix, is not stopped by it. `purix hooks install`
adds agent hooks that block direct edits to governed files for Claude Code,
Cursor, Codex, Gemini CLI, Antigravity and OpenCode (see
[docs/HOOKS.md](docs/HOOKS.md)). Those hooks are tested against fake payloads and
a real CLI process, and inside one real agent so far (OpenCode, on Windows, one
run, on version 0.4.0-beta.0); they have not been run inside the other five, and they are not a security
boundary against a determined agent. The shell-command check in them is a
tripwire, not prevention: it catches common ways of writing to a governed file and
misses others (docs/HOOKS.md lists them). One run inside a real agent is on file
(`docs/client-runs.json`), so none of this is called settled. A passing
test run is not proof that the code is correct.

## What is not live yet

Each item below is built in part or not at all. The line says what exists and the highest evidence level it reached. Read no other part of this README as covering these items.

- **Waivers for the security gate and the trust gate: wired on 2026-12-02 and run in real child processes on Linux with a faked model.** `modify`, a change set and `ingest`, on the CLI and over MCP, now read `purix.waivers.json` from the real project, never from the copy being checked, and pass it to the trust decision and to the security advisories they show (`gates/waiver_wiring.ts`). A trust waiver can cover one of four reasons (`trust:no-coverage`, `trust:contract-changing`, `trust:no-isolation`, `trust:mid-confidence`) and never a weakened test, an injection flag or the deterministic floor. A use is written to the audit chain before it is honoured, and it is recorded only when it decided the outcome. A security waiver is applied to the advisories those doors show; the security gate inside the sandbox (`sandbox/sandbox.ts`) still passes none. Evidence: ran on Linux with a faked model (`gates/waiver_wiring.test.ts`, `entrypoints/change_set_decision_waivers.test.ts`); waived changes have run through real child processes (`modify`, `change --steps` and `ingest`; `waived_change.process.test.ts`, `change_steps.waivers.process.test.ts`, `waived_dependency_advisory.process.test.ts`), never with a real model and never on Windows or macOS. The waiver for the coverage policy is a separate one, and the coverage check does read it.
- **An agent supplying a set of steps over MCP.** No MCP tool takes steps. It is not built, and it waits for a founder decision. A set can be started only from the CLI.
- **The coverage override over MCP.** Only the CLI has `--override-coverage`. A test (`mcp_no_override_args.test.ts`) fails if any MCP tool gains an override argument, and whether that rule bends for coverage is not decided.
- **Undo of a set that added a component.** Undo refuses it and names the component. What undo should delete for a created file is not decided.
- **Isolation on Windows and macOS.** Windows has no sandbox: checks run in an ordinary process, the result says `isolation: none`, and the trust gate then sends the change to a person even at high confidence. On macOS the `sandbox-exec` path is written and was run only against a stand-in program. On Linux, the bubblewrap path was run against real bubblewrap on 2026-12-01: JavaScript tests and the pinned pyright ran inside it, and a Node or a Python tool interpreter that lives outside `/usr` (nvm, volta, pyenv, conda, uv), which the sandbox could not see before that day, now works. That was one machine and one small project, and a real pyenv, conda or uv install was not tried. Evidence: ran against a real tool on Linux for bubblewrap, ran with a stand-in tool for the argument lists, not run anywhere else.
- **Gitleaks and OSV-Scanner as catalog tools.** Neither has a catalog entry, so Purix cannot install or run either. The download door for tools of this kind exists and was run against local servers only, and no catalog entry uses it. Evidence: not run against a real host. (`purix audit` reaches OSV through your package manager, which is a different thing.)

Run end to end only with a faked model on Linux, never with a real model: a coverage block lifted through the real CLI (`coverage_override.process.test.ts`), and a waived change in real processes. A create step through `purix change --steps`, and the `--override-budget`, `--override-security` and `--override-trust` flags through `--steps`, were run in real CLI processes on Linux with a faked model on 2026-12-02 (`change_steps.proofs.process.test.ts`). Two flaws in what a set reports were fixed the same day: a receipt that said "no passing verification recorded" although the set was verified, and a protection summary printed twice.

## What's in this repo

| Package | What it is |
|---|---|
| `packages/core` | The classify → sandbox-verify → commit pipeline, language providers, manifest/audit trail |
| `packages/cli` | The `@purix/cli` command-line tool |
| `packages/mcp-server` | `purix mcp-serve` — exposes the same pipeline as MCP tools over stdio, for use by other agents/orchestrators |

## Tools: `purix tools`

Everything Purix runs on your code (type checker, test runner, linter, dependency audit) is chosen, installed and located in one place, the tools broker. Nothing else in Purix installs software.

```bash
purix tools "run tests"      # what in the catalog fits, and its state here (offline, installs nothing)
purix tools plan             # what THIS project needs, and why each tool was chosen
purix tools install pytest   # shows exactly what will run, asks you, installs from a committed lock file whose hashes are checked
purix tools status           # what is installed, and any install requests waiting for you
purix tools remove pytest
```

Installs always need a human to confirm; agents (MCP) can only request one. A pin is a resolve date, not a freeze: the catalog records the day each lock was resolved (`lockedAsOf`), and a fresh resolve today would move some of the packages those locks hold back (6 of 10 entries on 2026-11-30). Semgrep is in the catalog for Linux and macOS only. Purix can install it, and nothing in Purix runs it yet. Tools live in your Purix user folder (`~/.purix/tools/`, one folder per project), never inside the project, your `package.json` or global packages.

## Supported languages (beta)

**TypeScript and Python.** JavaScript files go through the TypeScript provider. Purix does not check files in any other language. See [BETA_SCOPE.md](./BETA_SCOPE.md) for what Release 1 covers, why Rust, Go and Ruby were removed, and how a language gets added back.

## Quick start

This repository pins pnpm 12.29.0 (root `package.json`). Use the pinned version here, so the lockfile is not rewritten.

```bash
pnpm install
pnpm run boundary-check   # verifies packages/core never imports from packages/cli
pnpm run typecheck
pnpm run test
```

See [SETUP.md](./SETUP.md) for the full local development walkthrough.

Running the CLI directly:

```bash
pnpm run purix -- --help
```

Running the MCP server:

```bash
pnpm run purix -- mcp-serve
```

Whoever launches the MCP server should set `PURIX_MCP_AGENT_ID` to identify
themselves — this isn't cryptographic (stdio has no channel to verify an
identity over), but it means every action the server takes is attributed to
something more useful than a generic label in the audit trail.

## How governance works

Every change that goes through `purix change`, `purix modify` or `purix create`, or through the matching MCP tools (an edit an agent makes without calling Purix does not, see above), passes through:

1. **Classification**: how confident is the model this change is safe, and does it change a public contract?
2. **Human confirmation**: a person is asked when the model's stated confidence is below 0.75, when the change changes a public contract, when no test is related to a changed file, when a touched test was weakened, when verification ran with no isolation, or when the request looks like an injection. Below 0.35 the change is stopped. The rules are in `packages/core/src/gates/trustgate.ts`. The threshold is 0.75 on the model's own stated confidence; nothing here measures how often a change above it is wrong, so Purix states no safety rate for it.
3. **Verification in a copy**: the change is applied and tested in a copy of your project before it is committed. Where the machine has bubblewrap (Linux), that copy runs isolated, and each result records the isolation level it got; on Windows, or where bubblewrap cannot start, the tests run without isolation and Purix says so. Isolation was run against real bubblewrap on Linux on 2026-12-01, for JavaScript and TypeScript test runs and for the Python tools (pyright, pytest, ruff), on one machine and one small project. It is not checked on macOS (sandbox-exec), and the repository's own tests still use stand-in tools: they check the arguments Purix passes, and the real runs are two scripts, `scripts/pyright-sandbox-proof.ts` and `scripts/python-verify-real-run.ts`, that are not part of the suite. The later re-check of components that depend on the changed one runs in a throwaway copy of your project, not in your real folder, and the manifest status is still written for the real project.
4. **Audit trail**: every classification, confirmation, and verification result is recorded (`packages/core/src/manifest/`), in an ordinary table that is not hash-chained. Landed changes, tool installs and drift are also written to a hash-chained log, which makes a later edit to those records detectable but does not prevent it (see `docs/EVIDENCE.md`). Overrides of the security gate are written in a table of their own and also in that hash-chained log, so a later edit or deletion of an override row can be detected.

Checks on the dependencies a change adds are off by default. With the lookup on (`purix lookup on`, or `PURIX_DEP_LOOKUP`), a change that adds a package is checked against the package registry and OSV, which sends package names off the machine; with it off, the added dependency is listed as "not checked". `purix audit` runs the vulnerability scan on request. It reads the report of pnpm 10 and 11, Yarn 1 and 4, and npm 10, and prints "skipped" instead of "no known vulnerabilities" when the package manager gives anything that is not an audit report, for example when the registry cannot be reached. That was checked on Linux against recorded output of pnpm 10.34.9 and 11.28.11, Yarn 1.22.22 and 4.18.1 and npm 10.9.9, replayed by stand-in package managers; Yarn 2 and 3, Windows and macOS were not run, and nobody but the session that wrote the fix has re-run it.

## License and licensing model:

Core, CLI, and MCP server: Apache 2.0, free to use, self-host, and modify.
Which tier an account is on is decided by the hosted API. The client in this
repository asks for it after `purix login`, keeps the answer for a time the
server sets, and applies that tier's limits (for example the free tier's
component limit); logged out, it is the free tier. There is no local license
key. Until the entitlement signing key ships in the client, the cached answer is
not signature-checked, so someone who edits that cache file can change what
their own copy of the client allows. Because the source is open, a modified copy
can also skip its own checks, so anything that must hold for every user has to
be enforced by the server.

## Release status

The version in this repository is **0.4.0-beta.7**. It goes to npm under the `beta` tag, and you install it with `@purix/cli@beta`. The three packages (`@purix/core`, `@purix/mcp-server`, `@purix/cli`) move together at one version number. What changed is in the [changelog](./docs/compliance/CHANGELOG.md), what is and is not covered is in [BETA_SCOPE.md](./BETA_SCOPE.md), and the node-version policy is in [docs/NODE_SUPPORT_POLICY.md](./docs/NODE_SUPPORT_POLICY.md).

Scripts that read `--json` output or exit codes: [docs/OUTPUT_STABILITY.md](./docs/OUTPUT_STABILITY.md) says what you may depend on.

Support: bugs through [GitHub Issues](https://github.com/purix-pure/purix/issues), questions through [GitHub Discussions](https://github.com/purix-pure/purix/discussions), security reports through the private reporting link in [SECURITY.md](./SECURITY.md).

## Privacy

[PRIVACY.md](./PRIVACY.md) lists what leaves your machine, what Purix stores on it, and how to delete it. Usage-data sharing is off by default (`purix telemetry status`), and upload is not part of this version.

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md) for setup, the checks CI runs on
a pull request, and conventions this codebase already follows. Security issues:
see [SECURITY.md](./SECURITY.md) — please don't file those as public issues.
