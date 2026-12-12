# Release 1 scope

Last updated 2026-12-01. This file says what Release 1 covers and what it does not. It replaces the 2026-08-05 beta scope note, which is not in this snapshot of the repository. One sentence of that note is kept elsewhere in the project's records: "Purix beta ships with TypeScript and Python support. Rust, Go, and Ruby provider code has been removed from this release entirely — not deferred, removed."

## What Release 1 is

Release 1 is published as **0.4.0-beta.x** under the npm `beta` tag. What a user can learn about data handling is in [PRIVACY.md](./PRIVACY.md); how to report a vulnerability, and the limits that are known and documented, are in [SECURITY.md](./SECURITY.md).

A command-line tool and an MCP server that run on your own machine. Apache 2.0. Everything in this repository runs without a Purix account. Sign-in, billing, team features and the hosted API are not part of Release 1.

There is no limit on tracked components in Release 1: the free tier has none (changed 2026-11-02, since there is no way to pay). The client would still honour a limit sent by a server (`flags.componentLimit`); the hosted API is not part of Release 1. Earlier release notes (0.4.0-beta.0) mention a limit of 25; that no longer applies.

## Languages

- **TypeScript and Python.** JavaScript files (`.js`, `.jsx`, `.mjs`, `.cjs`) are claimed by the TypeScript provider. This file makes no claim beyond that mapping. Tests against the real Jest, Vitest and Mocha exist (`tests_baseline_runners.test.ts`); they need the runners installed and are skipped otherwise, they were run by earlier sessions (see the R3-E and R4-E2 handoffs), and they were not re-run for this file. A project that is only JavaScript was not run separately.
- **Rust, Go and Ruby** were removed, not hidden. The records give four reasons for choosing Python and not these three: whether the provider is gated as public or internal in `registry.ts`, the precedent in the tier configuration, a toolchain-isolation fix that Python and Go/Ruby went through together and Rust did not, and comparable test-suite depth.
- **Any other language is not supported.** A file in another language is not checked by Purix. Purix says so: "Unsupported language, not checked". A change made only of such files is stopped and not applied. In a mixed change those files are listed as not checked and the run is not shown as fully verified. Read a clean result as covering TypeScript, JavaScript and Python files only.

### Adding a language back

1. Add a manifest in `packages/core/src/language/manifests/` (file extensions, tier, capabilities).
2. Write a provider in `packages/core/src/language/providers/` and add it to the internal list in `registry.ts`. That list is empty today and is switched on with `PURIX_INTERNAL_LANGUAGES=true`, so a new language can be tried without shipping it.
3. Add its id to the `languages` list in `packages/core/src/language/conformance/run.ts` and add fixtures under `conformance/fixtures/<id>/`. The conformance suite must pass before the language is moved to the public list.

## Showing what Purix did (local only)

The result line, `purix watch`, `purix digest`, `purix receipt` (with `--redact` for a pull request), the local dashboard, `purix statusline --install` for Claude Code and `purix panel` for OpenCode read the project's own record on your machine. None of them makes a network call; the dashboard serves only to the machine it runs on. What they do not show: deployments, incidents and CI results (Purix cannot see them), and any saving against a plain agent. That last line reads "not measured": the paired-run scripts (`docs/BENCHMARK_PROTOCOL.md`) exist, and no one has run them against a real agent. The status line install, the OpenCode panel and the dashboard have been run only against stand-in input and a headless browser on Linux, not in a live Claude Code or OpenCode session, and not on Windows or macOS.

## Platforms and agents

- Linux is where the test suite and CI run. Windows and macOS jobs exist in CI but are set not to block releases, and the only real-agent run on file is OpenCode on Windows, and none is on file for macOS. Treat both as experimental.
- One real coding agent has been run with Purix connected: OpenCode on Windows, one run (`docs/client-runs.json`). `docs/CLIENT_SUPPORT.md` lists every other agent as "Not verified with the real client". Claude Code and Codex are the next planned runs.
- Cursor is experimental for a further reason: the sources for its hook format are third-party, and there are reports of its hooks not firing on Windows and in its command-line tool (`docs/HOOKS.md`).

## Not live yet

These are built in part or not at all. This list is kept in step with the one in [README.md](./README.md#what-is-not-live-yet), and the sentences below are written so that none of them reads as working.

- Waivers for the security gate and the trust gate: wired into `modify`, a change set and `ingest` on 2026-12-02 and tested on Linux with a faked model, including in real child processes, and never with a real model. The security gate inside the sandbox still passes none.
- An agent supplying a set of steps over MCP: no MCP tool takes steps.
- The coverage override over MCP: only the CLI has `--override-coverage`, and no MCP tool takes an override argument.
- Undo of a set that added a component: undo refuses it and says so.
- Isolation on Windows and macOS: Windows runs checks with no sandbox, and macOS (`sandbox-exec`) was never run in a session. Bubblewrap on Linux was run for real on 2026-12-01 (session S, one machine, one small project) and the repository's own tests still use a stand-in program.
- Gitleaks and OSV-Scanner as catalog tools: neither is in the catalog, and Purix runs neither.

The windows guide, [docs/WINDOWS.md](./docs/WINDOWS.md), says what Windows has and has not been run for.

## How to read an evidence level

Each row of the claims register ([docs/claims.json](./docs/claims.json), shown as [docs/WHAT_PURIX_CHECKS.md](./docs/WHAT_PURIX_CHECKS.md)) names an evidence level. There are four. **Ran on Linux with a faked model** means a test on Linux passed, with any model call, tool or agent replaced by a stand-in. **Ran in a real process** means the test started the real command-line tool, server or a killed child process, still on Linux and still with a faked model. **Ran against a real tool** means the real compiler, test runner, scanner or package manager ran. **Not run** means nothing named in the row was run. A row marked "not run, read in code" was only read.

## How to read a result

- **Results are reported, not settled.** A result is what Purix's checks reported on one machine. Until real agents, Windows and macOS have been run, Purix does not call any of its guarantees settled.
- **Shell screening is a tripwire, not prevention.** The hook's check of shell commands catches common ways of writing to a governed file and misses others. `docs/HOOKS.md` lists what it misses.
- **Isolation was run against real bubblewrap on Linux on 2026-12-01.** JavaScript and TypeScript test runs and the Python tools (pyright, pytest, ruff) ran inside it, on one machine and one small project, after a fix that lets the sandbox see a Node or a Python interpreter installed outside `/usr`. It is not checked on macOS. The repository's test suite uses stand-in tools, including a fake bubblewrap that checks the arguments Purix passes; the real runs are two scripts that are not part of the suite. A run with the real tools on each other system is still to do. The later re-check of dependents runs in a throwaway copy of your project, not in your real folder (`verify/impact.ts`, `verify/impact_copy.test.ts`). The TypeScript compiler and ESLint run in the same sandbox as the tests where one exists (project read-only, network off, only an allow-listed set of environment variables, a scratch HOME), and `PURIX_STRICT_ISOLATION=1` makes any step refuse to run without one. A project's own compiler or linter is still code the project chose: the sandbox contains it, it does not vet it. Where there is no sandbox tool (Windows, or a container that blocks it) these steps run unisolated and the result says `isolation: none` for the compiler; the style check's result does not carry an isolation level. Replayed on 2026-11-08 with no sandbox tool present (a record from that date, not re-run since): a project's own planted `node_modules/.bin/eslint` still runs as you, with no secrets in its environment (allow-listed variables, scratch HOME) but able to write files and reach the network, and with `PURIX_STRICT_ISOLATION=1` it does not run. A project whose tsconfig makes tsc write a build-info file (incremental or composite) gets "Could not check", not a failure of its code.
- **No safety rate is stated for the 0.75 auto-commit threshold.** It is a cutoff on the model's own stated confidence. Nothing in this repository measures how often a change above it is wrong.
- **A passing test run is not proof that the code is correct.**

## Not in Release 1

- The dependents check works from recorded dependency edges. Components Purix created, and components added with `adopt`, get edges from the JavaScript and TypeScript imports found at that time (`manifest/edges.ts`). Python imports are not read, a package import is not an edge, and the aggregate row made by `index` has none, so the check finds no dependents for those.
- Dependency checks inside verification are off unless a person turns them on. With the lookup on (`purix lookup on`, asked once at the end of `purix connect`, or `PURIX_DEP_LOOKUP`), a change that adds a package is checked against the package registry and OSV; this sends package names off the machine (see [PRIVACY.md](./PRIVACY.md)). With it off, a change that adds a dependency is not scanned for known vulnerabilities and nothing checks that the new package exists. `purix audit` runs the vulnerability scan on request. Until 2026-11-07 it returned nothing for pnpm projects that have known advisories. It now reads the reports of pnpm 10 and 11, Yarn 1 and 4 and npm 10, and says "skipped" for anything else. That was checked with stand-in package managers replaying recorded output, and not with a real pnpm in this round, so treat "none found" on a pnpm project with care until a real run is on file. SECURITY.md still carries the older warning.
- Retrieval over the component index, managed policy files per agent, Java and C#, binary tools in the tools catalog (the download method exists and no catalog entry uses it), and replay of recorded events. Mutation testing exists only as a report, off unless `PURIX_MUTATION_CHECK=report` is set (`verify/mutation_run.ts`), and it blocks nothing. Changed-line coverage exists only for JavaScript, TypeScript and Python runs. It is reported on the receipt, and it becomes a gate only if the coverage policy is set to `block` (the default is `warn`, see README.md); other languages have no coverage because they have no provider. Old events are deleted after `scheduler.logRetentionDays` (365 by default).
- The hosted API, Team and Enterprise tiers.

## What is not claimed anywhere in this repository

The compliance documents in `docs/compliance/` describe what the code does today and list known gaps. They are not a certification, and they do not claim conformity with ISO/IEC 42001 or the EU AI Act.
