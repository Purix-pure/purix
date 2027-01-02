# Changelog

All notable changes to Purix are documented here. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.0.0/); versioning follows
[Semantic Versioning](https://semver.org/) once 1.0 ships. `@purix/core`,
`@purix/mcp-server`, and `@purix/cli` (the CLI, command `purix`) currently move in lockstep at the
same version number.

## [Unreleased]

## [0.4.0-beta.8]

### Fixes from the 0.4.0-beta.7 package test

- **Connect through npx:** `npx @purix/cli connect` now writes an `npx` command with the version pinned, and does not install hooks when `purix` is not on PATH (they would have blocked every edit).
- **Security gate:** `job.run("item-" + n)` is no longer read as SQL. A parameterised `LIKE` such as `execute("... %s", ("%" + q + "%",))` is not blocked. A Python file that cannot be parsed is reported as not checked. Variables built from each other no longer make the check run for minutes.
- **Settings:** all `scheduler.*` settings are accepted by `config set`.
- **Pipes:** a command whose output pipe closes early keeps its own exit code, so a failing `check --strict` does not exit 0.
- **Changed:** writing without approval is now off by default. Turn it on from a terminal with `purix config set auto-commit true`. A changed export now counts as a contract change whatever the model answered.
- **Security gate:** SQL and shell strings are followed through variables inside one function (TypeScript, JavaScript, Python). Passwords under `dbPassword` / `DB_PASSWORD` names, passwords with a placeholder word glued inside, and `os.system('..' + x)` are found. `run()` without SQL text and Python `%s` parameters are no longer blocked.
- **Tests in `test/` or `tests/`:** `adopt` includes tests that import the file directly; `ingest` asks to link one.
- **First run:** missing Python tools are named together; `tools plan` names the runner the verifier uses; plain JavaScript `node:test` files run without `tsx` when it is not installed (a `.js` test that imports TypeScript still uses it).
- **Messages:** an open pipe no longer hangs a prompt; `| head` no longer crashes; unknown settings are refused; provider connection errors say where and why; `help <command> <subcommand>` works.

### Changed
- `@purix/cli` and `@purix/mcp-server` now depend on the exact matching version of the other Purix packages. Before, installing an older CLI could pull newer packages that had not been tested with it.
- Publishing runs all of CI on the released commit, including Windows, and checks the packed files, including a change sent over MCP, before uploading them. See `docs/RELEASING.md`.

## [0.4.0-beta.7]

### Fixed (found by the CI run of 2026-12-27)
- An audit record is no longer lost when another writer keeps the database locked past SQLite's 5 second wait: the append is tried again. On a Windows runner one of four concurrent writers crashed.
- The database retry notice is printed to stderr, not stdout.

### Fixed (found by the CI run of 2026-12-23)
- A writer to `.purix/config.json` now waits up to 10 seconds for the lock. Two writers at once could time out on a slow disk (seen on a Windows runner).
- `hooks status`, `hooks doctor`, `waive list` and `migration list` no longer take the repository lock or run reconcile. A busy lock no longer stops them, and they do less work.

### Fixed (found on a real project, 2026-12-23)

- **MCP changes could not be applied.** `purix mcp-serve` released the project lock as soon as it had connected, so every commit made through MCP was refused ("This process no longer holds the repository lock"). Reproduced on the published `0.4.0-beta.6`. The server now takes the lock for each tool call that writes, and holds nothing between calls, so `purix approve` and other commands run beside it.
- A Vitest or Jest test file that failed to load was left out of the result without a word while the other files passed. It is now a failing entry named after the file: named as already failing when it failed before the change, and refused when the change broke it.
- `purix tools plan`, `purix lang status`, `purix tools search` and the MCP tool plan showed the catalog's version for a tool the project provides. They show the project's installed version.
- The refusal for an edit to a file outside the component no longer says to "link" it; there is no command that does.
- README: "runs without a Purix account" now names the two Pro features.
- Version sentences in `docs/WINDOWS.md` and `docs/real-client-runs/README.md` are now covered by `scripts/sync-versions.mjs`.

### Fixed (dependency audit, 2026-12-21)

- The Python dependency audit (`pip-audit`) now runs on Linux with bubblewrap. It was started with the network removed, so it could not reach the OSV service, printed no report, and Purix correctly said "scan did not run", which meant no Python audit at all there. That one step is now run with the network allowed (`allowNetwork`); no other step is. Files stay confined as before: the project is read-only, one folder is writable, and the only extra mounts are the read-only name-lookup and certificate files (`/etc/resolv.conf`, `/etc/hosts`, `/etc/nsswitch.conf`, `/etc/ssl`, `/etc/ca-certificates`, `/etc/pki`). Such a run reports isolation `filesystem-only`, not `network-namespace`. Checked on Linux with real bubblewrap (network reached, home folder and `/etc/passwd` not visible, writes outside the project refused) and with unit tests that use a fake bubblewrap. The macOS profile for the same option is written but not run on macOS.
- Dependency advisories: the lockfile now resolves `hono`, `@hono/node-server`, `fast-uri`, `ip-address`, `qs`, `minimatch` (under `ts-morph`) and `semver` to patched versions through `overrides`; `pnpm audit` reports none. The one ignored advisory (picomatch, no fixed release) was reviewed again and its next review date is 2027-01-21.
- pnpm 13 compatibility: the audit ignore list moved from `auditConfig.ignoreGhsas` to `audit.ignore`.
- The root `package.json` no longer names an `index.js` that does not exist.

### Added (checks, 2026-12-20)

- More ways to make a test run pass without fixing the code are now held for a person, with a short reason that names the file and the route (test settings, test setup, CI settings, saved snapshot). Test settings: `pytest.toml`, `noxfile.py`, coverage-gate files (`codecov.yml`, `.nycrc`, `.c8rc`), and the files a runner loads before every test (`jest.setup.*`, `vitest.setup.*`, `setupTests.*`, jest presets). CI settings: nested and `.yaml` spellings of the GitLab, Azure, CircleCI, Travis, AppVeyor, Bitbucket, Drone and Jenkins files, plus Woodpecker, Semaphore, Codefresh, Bitrise and TeamCity. The outcome is the one `conftest.py` always had: a confirmation, never a block.
- New skip and expected-failure markers are now seen in more spellings. TypeScript: `it.runIf(...)`, `it.skip.each` / `it.fails.each`, `{ skip: true }` and `{ fails: true }` options (node:test and vitest), `pending()`, `xspecify`, `xcontext`. Python: `pytestmark = pytest.mark.skip` without a call, `marks=pytest.mark.xfail` in `pytest.param`, `raise SkipTest`, `__test__ = False`, bare `@expectedFailure`.

### Changed (checks, 2026-12-20)

- A saved snapshot that changes together with a source file in the same change is no longer held by the floor. Before, every snapshot edit was held. A snapshot that changes alone, or with only docs, tests or settings, is still held. This is path-level: it does not check that the source file is the one the snapshot's test exercises.
- The held reason for `conftest.py` now says it is a test setup file. Reasons for other floor paths are unchanged.

### Changed (agent's own edit, C1)

- An agent's own edit is now the default way a change reaches Purix: `purix_ingest` (MCP) and `purix ingest` check the edit in a copy and apply it only if the checks pass, with no Purix model call (no classifier, no repair of a failed edit). `purix_ingest` takes the edit as `diff`, `files` or `diffFilePath`. Nobody rates the edit, so a person always confirms it, and the dependents are re-checked. `purix_change` / `purix_modify` / `purix change` / `purix modify` are the fallback: Purix's own model writes the change. Paths outside the project, absolute paths, `..`, `.git` and `.purix` are refused. The receipt has a new optional line, "Edit made by"; older changes show "not recorded". The MCP tool fingerprint changed (additive). Checked on Linux with a fake model provider and a fake `tsc`; not run on Windows.

### Changed (MCP server, 2026-12-18)

- An agent that asks for the same change again is answered, not re-run. A dry run of the same request on the same files is served from what the session already built (no model call, no tests), and a third identical call gets a plain "stopped" with the next step. A "no" given in the agent's own window is remembered for ten minutes, so the same request is not put to the person again, and the decline message now says "Do not retry the same request". The limit is `PURIX_MCP_MAX_IDENTICAL_CALLS` (default 3). It is kept in memory for one server process; approval requests on disk are unchanged.
- `opencode.jsonc` is protected from direct edits and recognised as an OpenCode project, like `opencode.json`. `purix connect opencode` creates the `.jsonc` file in a project that has neither.

## [0.4.0-beta.6]

### Changed (2026-12-10)

- The default OpenAI models are `gpt-6-luna` (low) and `gpt-6.2-sol` (high). `gpt-4.1` and `gpt-4.1-mini` are deprecated by OpenAI with a shutdown date of 2027-01-14. Set another model with `purix provider set` if you prefer.
- The output limit on a retry after a cut-off reply is sent as `max_completion_tokens` to xAI, Groq, Moonshot and OpenRouter (their references mark `max_tokens` deprecated), as it already was for OpenAI.
- Gemini thinking tokens are counted as output tokens, so cost and the spend ceiling no longer under-count them.
- `purix budget show` and `purix evidence sbom` no longer take the repository lock or run reconcile first (about 330 ms faster).
- The client-run harness lists failed runs in the support table, can mark a row not current, rejects Purix's own version as a client version, and has a separate MCP-run column.

### Added (CLI)

- `--json` on `change`, `create`, `modify`, `delete`, `undo` and `approve --list` (docs/CLI_JSON.md).

### Changed (CLI)

- Refusals and failures of `approve` and `deny` are written to stderr, not stdout. A script that read them from stdout must change.
- `provider trust` names the right next step when nobody can answer.
- Several error messages now say what to do next.

### Fixed

- A verified fix is no longer lost when no approver is on record at the optional "promote to library" question.
- The licensing message told people to run `purix tier`; the command is `purix tier-status`.
- `purix change --help`, `create --help`, `modify --help`, `delete --help` and `ingest --help` took about 500 ms because they loaded the TypeScript compiler; they now take about 130 ms. No behaviour change.
- When the Python dependency scan cannot run, the result now carries a `reason` (exit code and the end of pip-audit's own output), and the language conformance suite prints it. Before, it printed only `ran:false`. No behaviour change otherwise.
- The speed test knows eight commands it did not (`doctor`, `evidence sbom`, `waive list|add|remove`, `git-hooks status|install|uninstall`).
- About 36 error messages (evidence trailer, audit-log trail, receipt, secret input, `change --steps`, backup restore, connect, lock, ingest and approve refusals, scaffold, waivers, memory notes, override reasons) now say what to do next. Exit codes are unchanged (docs/internal/history/ERROR_REVIEW-2026-12-09.md).

### Added (evaluation tooling)

- An end-to-end corpus of 29 constructed cases (`benchmark/corpus/`) with a replay runner (`scripts/e2e-corpus.mjs`), for the paired benchmark in `docs/BENCHMARK_PROTOCOL.md`. Replay only: no model is called.
- A weekly and on-demand workflow for the live L2 eval (`.github/workflows/eval-l2-live.yml`) with a required cost ceiling and a regression-set compare (`scripts/eval-l2-compare.mjs`). Not yet run.
- `scripts/calibrate-tokens.ts`: prints measured characters per token from the call log and, with a key, from Anthropic's token-count endpoint. Measures only; `CHARS_PER_TOKEN` is unchanged.
- `docs/internal/history/WP-0.4-RUN-SHEET-2026-12-09.md`: the commands for the baseline run.
- `docs/real-client-runs/`: one script per client (Claude Code, Claude Desktop, Cursor, VS Code, Codex) for the first real-client runs of the MCP tools. No run has been done; no result is recorded. A proposed, unapplied patch to the run harness sits beside them.

### Tests and documents (round 3, 2026-12-09)

- `--json` process tests for `modify` and `change --steps`, the escalate no-approver step, and a whole delegated `purix_change` over 25 files. `docs/MCP_RESULT_EXPOSURE.md` line references refreshed and now checked by `pnpm run exposure-quotes:check` in the release workflow. The help snapshot covers 99 pages. No behaviour change in these.
- Hook pages re-read whole (docs/HOOKS_FORMAT_CHECK-2026-12-09-REREAD.md); the Cursor and Antigravity test payloads carry the full field set. No engine or default change.
- docs/MODEL_CANDIDATES-2026-12-09-ADDENDUM.md and docs/TELEMETRY_NAMES-2026-12-09.md: facts only, no code change.

### Changed (MCP result safety)

- `purix_index` over MCP no longer returns the `components` list. It returns `componentCount`; use `purix_find` to look a component up. A client that read `components` must change.
- `structuredContent.notTested` and `notChecked` now hold at most 20 names of at most 200 characters, with secret-shaped text redacted. `truncated: true` says a list was cut.

### Changed (Phase 4, WP-4.2 and WP-4.8: MCP input limits and a pinned tool surface)
- Every free-text MCP input now declares a `maxLength`, and the server refuses a longer string before any handler runs, with an error that names the field and the limit. Before, only `intent`, `toolId` and the remember note had a limit. New limits: instruction 4000, component id or name 200, find query 1000, paths 1024, adopt target 500, approval id 64, source agent 100, since 64, purpose 200. This narrows inputs that were unbounded, so a call with a very long value that used to work now fails.
- `purix_index` `languages` is now declared as an array of language names, the shape `purix_tools_plan` already used. The old comma-separated string is still accepted (up to 400 characters).
- (Provisional, pending PD-10) `purix_change`, `purix_modify`, `purix_create`, `purix_ingest` and `purix_approval_status` declare an `outputSchema`; their results carry `structuredContent.status` (or `state` for approval status). The server instructions name the status values.
- `componentId`, `target` and `purpose` carry an `examples` value. The tool list is returned in name order, and `docs/mcp-fingerprint.txt` pins the tool-surface fingerprint so a change to the tool surface cannot ship unnoticed.

### Fixed (merge 2026-12-05: the three findings R10-Z left open, and stale claims)
- F1: `change --steps` and the create doors (CLI and MCP) now run the dependency lookup before the synchronous security gate, as `modify` and `ingest` already did. Before, a dependency advisory there read "not checked" even with `PURIX_DEP_LOOKUP` on. New helper `prefetchLookupForPlan` in `entrypoints/create_verify.ts`; `entrypoints/change_set.ts` awaits `prefetchDependencyLookup` before `verifyChangeSetOnce`. Test: `entrypoints/lookup_wiring.test.ts`.
- F2: `purix ingest` shows an open security note before the person is asked to apply the diff, not only after the change landed.
- F3: `purix ingest` says when a waiver for a rule that door reads has ended ("waiver w0 for security:known-vulnerability ended 2026-10-01 and is no longer honoured: the finding counts again"). Tests in `waived_dependency_advisory.process.test.ts`.
- README, BETA_SCOPE and five claim rows no longer say that a waived change or a coverage block was never run in a real process. They say it ran in real child processes on Linux with a faked model and not with a real model. R7Y-README-17 moved from "not run" to "ran in a real process, faked model".

### Changed (round 10, session Z merged: a dependency-advisory waiver and a coverage block in real processes, the remaining reason named, fewer print sites, 2026-12-04)
- `waived_dependency_advisory.process.test.ts` (3 tests): `purix ingest` as a real process with the lookup on and a fake registry and OSV. A `security:known-vulnerability` waiver changes the note shown and writes one SecurityGate record; an expired waiver changes nothing. A dependency change always needs a person, so no change lands "only with the waiver".
- `coverage_override.process.test.ts` (8 tests): a coverage block stops `modify` and `change --steps`, `--override-coverage "<reason>"` lifts it with one audit record, an empty reason is refused before any model call, and another gate's flag does not lift it. The tests now fail when the real run reports no changed-line coverage (set `PURIX_TEST_NO_COVERAGE=1` on a machine that cannot measure it); before the merge they passed even with the policy disabled.
- `decideTrust` names the reason that remains when a waiver covered another one ("trust:mid-confidence is waived by ana, but trust:no-isolation still applies, and no waiver covers it; no waiver was used"). The decision is unchanged and nothing is recorded in that case. `waiver_remaining_reason.test.ts` (5 tests).
- Console output folded in `llm/classify.ts` (5 to 1) and `language/conformance/run.ts` (5 to 3). Single-point R1 is 38.
- `verify/stopped_runs_remainder.test.ts`: the `runToolIsolated` signal test now carries the POSIX guard its siblings have, so it skips on Windows instead of failing.

### Changed (round 9, session X2 merged: waivers proven in a real process, wording tightened, 2026-12-04)
- `waived_change.process.test.ts` (12 tests) runs `purix modify` and `purix change --steps` as real child processes, each with a `trust:no-coverage` waiver and with a `security:scan-limit` waiver, live, absent and expired. A change lands only with the trust waiver, one `waiver_use` record is written per waived rule, and an expired waiver changes nothing and records nothing. The security tests run only where real bubblewrap is absent.
- `sandbox_waivers.test.ts` (4 tests) records why no waivers are passed into the security gate inside the sandbox: every waivable category is Low or Medium and the gate blocks only on Critical and High.
- `waive_rules_read.test.ts` (3 tests) names every core file that imports the waivers module and the rule it reads. It sits beside `waiver_readers.test.ts`, which pins the files that call `loadWaivers(`; both read `isRuleRead` from one list.
- Console output folded in `manifest/store.ts` (10 calls to 3) and `manifest/commit_and_cascade.ts` (4 to 2); single-point R1 is 44.
- SECURITY.md, SETUP.md, AGENTS.md and the three package descriptions no longer say "in a sandbox" or "anything risky" without saying where a sandbox exists. SETUP.md no longer states the private repository's pnpm pin.

### Changed (round 8, session X: waivers wired, set reporting fixed, console output folded, 2026-12-02)
- The audited waivers are now read by `modify`, a change set and `ingest` (CLI and MCP) through the new subpath `@purix/core/gates/waiver_wiring`. Waivers come from the real project, never from the copy being checked; a use is written to the audit chain before it is honoured and recorded only when it decided the outcome; an unrecordable use is not honoured. The deterministic floor now applies per modify step in a set, so a step's reason may name the floor. The security gate inside the sandbox still passes no waiver.
- A landed change set now records one set-level `verification_pass`, so its receipt no longer says "no passing verification recorded". The set's protection summary is printed once, not twice. A receipt for a set says it is not judged as a whole.
- `purix waive add` warns when nothing reads the rule (only `security:`, `trust:`, `licence` and `coverage` are read today).
- Console output folded to one print helper per file in `state/reconcile.ts`, `state/scheduler.ts`, `llm/budget.ts`, `llm/escalate.ts`, `state/drift.ts` and `security/secrets_manager.ts`. Same streams, same text, no signature changed. Single-point R1 fell from 75 to 53.
- New real-process tests for a create step and for `--override-budget`, `--override-security` and `--override-trust` through `--steps`.

### Fixed (round 7, session S: the sandbox could not see Node or the tool interpreter outside /usr, 2026-12-01)
- On Linux with bubblewrap, a Node installed anywhere except under `/usr` (nvm, volta, fnm, asdf, `/opt`, a tarball in the home folder) was missing inside every sandboxed run. JavaScript test runs failed with `/usr/bin/env: 'node': No such file or directory`, reported as a failed check on the person's code, and pyright could not find a Node and tried to download one. The sandbox now mounts the install folder of the Node that runs Purix read-only, and adds its folder to the end of the sandbox `PATH` when `PATH` does not name it. Nothing wider is mounted: never the root, a top-level folder or the home folder.
- A Purix-installed Python tool (pyright, pytest, ruff) made from an interpreter outside `/usr` (pyenv, conda, uv) failed to start in the sandbox because the venv's `python` pointed at nothing. The interpreter's install folder is now mounted read-only beside the tool's own folder.
- Three tests added in round 6 (`tools/npm_runtime`, `tools/release_download`, `tools/release_install`) wrote into the home folder when run alone. They now isolate their home like the other 420. The sweep (`scripts/check-core-test-homes.ts`) reports 0 files left behind.
- Two proof scripts, report-only: `scripts/pyright-sandbox-proof.ts` and `scripts/python-verify-real-run.ts`. They install the pinned tools through the broker and run them inside real bubblewrap.

### Changed (round 7, session Y: claims in the docs now match what exists, 2026-12-01)
- README.md, BETA_SCOPE.md, the claims register (docs/claims.json) and docs/WHAT_PURIX_CHECKS.md (regenerated) now say plainly what is not live yet: waivers at the gate call sites, an agent supplying steps over MCP, the coverage override over MCP, undo of a set that added a component, Windows and macOS isolation, and Gitleaks and OSV-Scanner. They also say what was never run: a real model, macOS, and any Windows run since version 0.4.0-beta.0. Merge note 2026-12-02: the isolation sentences were then rewritten, because session S ran real bubblewrap on Linux on 2026-12-01.
- Statements corrected because the code had moved: the README said the dependents re-check runs in the real folder (it runs in a copy); said Purix sends requests to three kinds of place (five purposes, one unused by the catalog); said dependency checks are not part of the pipeline (an opt-in lookup exists); said overrides sit outside the hash-chained log (they are inside it); and listed human confirmation as only confidence and contract changes (also no related test, weakened tests, no isolation, injection). BETA_SCOPE said coverage is never a gate (it can be, with the policy `block`), that mutation testing is absent (an opt-in report exists), that adopted components have no dependency edges (JavaScript and TypeScript ones do), and that pnpm audit returns nothing (fixed 2026-11-07, checked only against replayed output).
- The claims register has an evidence level on every row whose evidence was run in this session (69 test files, 791 passing, 3 skipped on Linux), 50 new rows and 9 rewritten ones, and a fix record on F05-01. New file docs/WINDOWS.md.
- No code changed.

### Added and changed (round 5, session N2: change sets from the terminal, coverage override, home-folder hygiene, 2026-11-30)
- `purix change --steps <file.json>`: several changes to existing components are checked together in a copy, shown as one diff (with, per step, what no test reached), approved once and applied all or none. `--dry-run` stops after the diff. A failing step is named and nothing is written; a declined approval writes nothing. The set id and the protection summary are printed after it lands, and `purix undo <set id>` takes the whole set back. The command is an option on `change` (`change [intent]`); there is no new command and no MCP `steps` field. For now a step that adds a new component or adopts a file is refused before anything runs; the code that lands a set is behind one seam (`entrypoints/change_set_land.ts`) so the merge can swap it.
- `--override-budget` and `--override-trust` on a set each lift only their own gate (new optional `gates` on the set's `override`); two different reasons are refused, because a set records one.
- `purix change` and `purix modify` take `--override-coverage "<reason>"` (S2.13): an empty reason is refused before any model call; the reason is recorded before the block is lifted; every summary then carries a line saying the policy would have stopped the change and who accepted it, and the measured figure is worded as below the minimum, accepted. The MCP tools do not take it (see the handoff: it conflicts with `mcp_no_override_args.test.ts`).
- `recovery/heal.ts` no longer prints from inside core: every line goes through one function, comes back in `output` and goes to an optional `emit`. What a person sees is unchanged. Console calls in that file: 8 to 1 (single-point R1 82 to 75).
- Home-folder hygiene (S1.7): 23 core test files wrote into the home folder when run outside the repo's runner (login, credential key, trusted custom providers, audit-export key, machine id, tool cache). Each now imports `test-support/isolated_home.js` first. A guard test and a report-only sweep (`scripts/check-core-test-homes.ts`) fail when a core test leaves a file in a home it did not create: before 23 of 419 files, after 0 of 420.

### Added (round 6, session N1b: undo of a change set that adopted a file, 2026-11-30)
- `purix undo <change set id>` now takes back a set that brought a file under Purix: the adopted component is untracked (its manifest row is removed, no project file is touched), in the same all-or-nothing landing as the restored files. It refuses when the adopted component changed after the set, and refuses to undo an undo that untracked (use `purix adopt`). A set that added a new component still cannot be undone (founder decision D11 is open).
- The journal is schema 3 (kind `untrack`); schemas 1 and 2 are still read and recovered. Recovery and `purix check` handle an interrupted untrack. Tested with a real process killed at five points.
- Create and adopt steps are checked to show in the ledger summary, the change record and the evidence bundle.

### Added and changed (round 6, session W: tool downloads and pins, 2026-11-30)
- Release-binary tool installs download through a pinned, size-capped, deadline-bound network door (`tool-download`). It follows a redirect to another host (every GitHub release makes one), sends headers to the first host and same-origin hops only, never goes from https down to http, and follows at most 5 redirects. Node's own proxy support is not switched on for the process; a failure says what to set.
- Pyright runs from the pinned runtime the broker installed, not from a cache it fills from the network.
- Catalog lock regeneration is reproducible per entry: ten entries carry a `lockedAsOf` date used by the generator. No lock changed.

### Added (round 5, session N1: land every kind of step, 2026-11-29)
- `landVerifiedChangeSet(set, { targetDir, changeSetId? })` (`manifest/commit_change_set_items.ts`) lands a verified change set of any mix of modify, create and adopt steps, all together or not at all, in one journal and one database transaction. A create writes its files and adds a version-1 row; an adopt adds a row and writes no project file. Everything that cannot land safely (a create over an existing file, a name no longer free, an adopt whose file changed or now belongs to another component) is refused before anything is written.
- The change-set journal has a new schema (2) with create and adopt step kinds; journals of schema 1 still read and recover. `purix check` lists a mixed journal and `purix reconcile` rolls it back or forward. Rolling back a create removes only files that still hold exactly the text the journal recorded; anything else is left for a person and nothing is touched.
- The dependents re-check after a landed change now judges failures against the code from before the change (`baselineFromBefore`): a test that already failed is named and not counted against the change, and a regression the change caused is never forgiven. Without the contents from before, the older rule stays.
- `purix undo <change set id>` on a set that created a component now refuses, in plain words (what undoing a create should delete is not decided). A set that adopted a component also refuses for now.

### Added and changed (round 5, session T: tools, waivers, Semgrep, doctor settings, 2026-11-29)
- Waivers now cover the security gate's Low and Medium advisories (typosquatting risk, scan limit, dependency not found, new package, dependency check, known vulnerability, override added, lockfile unreadable) and the trust gate's reasons (no coverage, contract changing, no isolation, mid confidence). A secret finding, an injection sighting, a weakened test, a confidence below the reject line and the deterministic floor can never be waived. Waivers are read from the real project, so a change cannot waive itself; every use is written to a hash-chained audit record, and a use that cannot be recorded is not honoured. `isWaivable` keeps its signature. New: `gates/security_waivers`, `gates/trust_waivers`. The call sites are not wired yet (see the handoff).
- Pyright's runtime is pinned: the `npm install pyright@<version>` that pyright-python runs on first use is replaced by an `npm ci` from a committed lock, seeded at install time. Run with the network blocked after install. This changes the pyright catalog lock hash (`89628172...` to `9a1c106f...`), shown as a diff in the handoff.
- New install method `release-binary`: pinned URL, sha256 and size per platform in `release.lock.json`, in-memory tar.gz or zip member extraction, one file written into the tool folder, never PATH, same consent flow. Refuses a wrong hash, a short or cut download, an oversized download, a path that leaves the folder, a link member and a missing platform. The network door is injected and not wired in this build, so a release-binary install refuses plainly until it is (see the handoff). No shipped catalog entry uses it yet.
- Semgrep 1.186.0 run for real through the broker with local rules, `--metrics=off` and a blocked network (report-only script `scripts/semgrep-real-run.ts`). `generate-tool-catalog.mjs` knows `npmRuntime` and release-binary entries.
- `purix doctor` shows the coverage policy and the mutation check as on, off or set by the team file.
- Not done: Gitleaks and OSV-Scanner entries are built-not-run (no access to the release hosts from this machine). Run on Linux with a faked model only.

### Added and changed (round 4, session K: summary text, review brief for create and ingest, parity, 2026-11-29)
- The protection summary now lists round 3's and round 4's checks, and a line says "Checked" only when that check ran in this run and had something to look at. A setting is used only to word a "Not checked" line. Changed-line coverage names the policy it was held to; mutation is "Checked" with counts only when it ran and tried something, otherwise "Not checked" with the reason; tests that already failed before the change are listed under "Not checked"; review checks (installed-package names, removed exports, removed guards, new environment variables, licences) get a line only when the review ran and the change has a file that check looks at. All four doors (modify, CLI create and ingest, MCP create and ingest) call one function, `round3Facts`. Create no longer says "no existing test was weakened or removed", because that check does not run for create.
- Review brief above the diff for create and ingest, in the CLI and MCP (built from files, the "no test reached" list and findings; no model).
- MCP ingest now passes the changed-line coverage figure to the trust gate. `injection_flag` is one event per run holding every sighting, with the door in `source`, in all doors (the CLI modify used two events when both the instruction and a file hit; CLI ingest recorded none).
- `recovery/escalate.ts` no longer prints from many places: every line goes through one function that returns it in the result's `output` and hands it to an optional `emit`. What a person sees is unchanged. Console calls in that file fell from 21 to 1 (single-point R1 100 to 82 after this merge).
- Test hygiene: two tests in `providers_key_status.test.ts` stored an API key in the real user folder when run with plain `node --test`; they now use an isolated folder. Other core tests still leave files in the home folder under plain `node --test` (see the handoff); use the repo's own runner.
- Not done: command naming (no founder answer was attached). Run on Linux with a faked model only.

### Added and changed (round 4, session E2: test results and checks after a passing run, 2026-11-29)
- Vitest 5 runs are read again. Vitest 5 writes its JSON report to a file and prints one line, so a Vitest 5 failure used to name no test. Purix now gives each Vitest run its own `--outputFile` (removed afterwards) and still reads a report printed on stdout (Vitest 2 to 4). Run for real on Vitest 2.1.9, 3.2.7, 4.1.12 and 5.1.2.
- Coverage `block` can now be gone past on the record: a waiver (`purix waive add --rule coverage --reason ... --owner ... --expires ...`) covering every uncovered file, or a one-run override whose reason is written to the override audit chain (the run stays blocked if that write fails). A change cannot waive itself: waivers are read from the real project, not the verification copy. `block` is still never the default.
- Coverage and mutation settings can be set in `purix.policy.json` (`coverage`, `mutation_check`) per profile: strict 90%, standard 75%, relaxed none. Profiles only tighten; `PURIX_COVERAGE_*` and `PURIX_MUTATION_CHECK` still override where the team file is silent, and a loosening attempt is ignored and said so. The default minimum is now 75% (was 90%); the 90% figure is Google's per-commit lower threshold and stays as the strict profile. Default policy is still `warn`.
- A plain JavaScript or TypeScript project whose tests Purix cannot run (no node:test, Jest, Vitest or Mocha; for example AVA, tap, uvu) now says "NOT TESTED" and names the runner it found, instead of failing or passing. "No tests ran" is never read as a pass.
- Python mutation check (`PURIX_MUTATION_CHECK=report`, off by default, report-only): small edits to changed lines of `.py` files, made in the verification copy only, run against the selected pytest files. Found with Python's own `ast`; bytecode caching is switched off for the mutant runs because a cached `.pyc` hid same-size edits.
- Dependents re-check can compare against the unmodified code (optional `baseline` through `baselineFromBefore`). The default is unchanged: a test that fails on both copies is forgiven only in the main run; the dependents re-check keeps the stricter rule, with a test showing why.

### Change sets: validate, apply in order, verify once, decide once (round 4, session L)
- New: a change set (modify, create, adopt steps) is validated by code before any model call (max 10 steps, dependency order, cycles, missing targets and taken names refused, a cost estimate against the budget), applied step by step in memory so later steps see earlier results, verified in ONE sandbox run, and named by step when it fails.
- New: one trust decision for the set (strictest step wins; a create or an adopt always asks a person), one grouped diff, one override record.
- Nothing is landed by this code. It returns a verified set and one landing input per step; landing is session M.
- New script `scripts/measure-change-set.ts` (real compiler): set vs separate verification timing, and guilty-step accuracy.

### Added (round 4, session M: landing a change set, 2026-11-29)
- `landChangeSet` (`@purix/core/manifest/commit_change_set`): lands a list of the existing per-component landing input all together or not at all. It writes a journal with full pre-images before the first file changes, replaces every file atomically, then moves every component to its new version in ONE database transaction (the commit point), then writes the undo copies and the audit records. Nothing lands partly: a failed write, a component that moved underneath the run, or a file edited since verification puts every file back and leaves every component at its old version.
- Crash recovery: a journal left by a killed process is listed by `purix check` under "Interrupted operations" and finished by `purix reconcile` (which every command also runs first, under the repository lock). Components all at their old version: the files are rolled back. All at their new version: only the record is finished. Anything else, or a file holding content that is neither the original nor the new text: left for a person, nothing touched. Tested by killing a real process (SIGKILL) at seven points of the landing, including inside the transaction.
- `purix undo <change set id>` backs out every step of a change set in reverse order, as one landing of its own, refusing the whole set if any touched file was edited since, any component changed again, or any saved copy is missing.
- Change set id in the record: each step's audit record and `change_landed` event carry `change_set_id`, `step` and `steps`, and one closing `change_set_landed` audit record names the set. Records written before this carry none and are read as a set of one step. The audit chain still verifies (the hash covers the stored text, so adding a field to new records changes nothing for old ones).
- Counting: `ProjectSummary.landed` counts the chain as change sets and as component changes with one shared function (`observe/landed_counts.ts`); `changesLanded` keeps its meaning (component changes). The receipt has a "Change set" line, the digest says when its count is components in sets, the dashboard tile names the unit, and the evidence bundle and PR report carry `landed`.

### Added (round 3, session E: checks after a passing test run, 2026-11-28)
- Coverage policy, `PURIX_COVERAGE_POLICY=off|warn|block` (default `warn`, exactly as before) and `PURIX_COVERAGE_MIN` (default `0.9`): `block` stops a change when too small a share of its changed executable lines were run by a test, with no repair attempt. Opt-in, never the default. A file the coverage report did not mention is never counted as covered and never causes a stop; it reads "not checked".
- Optional mutation check, `PURIX_MUTATION_CHECK=report`: small edits to the changed lines of JavaScript/TypeScript source, made inside the verification copy, report which edits no selected test noticed. Time and count limited, never a gate. Python is not covered yet.
- A test that fails on the changed copy and also on the unmodified code is now carried in the verification result (`preExistingFailures`) and recorded in the `change_review` event, not only printed. Baseline compare is now tested against real Jest, Vitest and Mocha as well as node:test.
- Test-integrity check: removing `expect.assertions(...)` or `expect.hasAssertions()`, adding `jest.retryTimes(...)`, and putting an assertion inside `pytest.raises(Exception)` or `pytest.raises(BaseException)` are now flagged for a person to look at.

### Added and changed (master plan round 3, session G; 2026-11-28)
- `purix create` and `purix ingest` (CLI), and `purix_create` and `purix_ingest` (MCP), now show the report-only review notes that modify already showed (unresolved imports, new exports without a test, files outside the component, diff size) and the protection summary (what was checked, what was not). One shared module, `entrypoints/review_stage.ts`, serves both. Nothing blocks.
- Six places where the CLI and MCP doors recorded or decided differently now behave the same: idiom findings are recorded for both and listed in the MCP result; the "classification" event carries the same fields; a run that ends in a verification stop leaves one final `verification_failure` event for both (and the CLI now records a TrustGate abort too); MCP escalation is given the restated instruction, as in the CLI; an injection hit in the CLI now raises the TrustGate decision to "a person must approve" and names what was seen, as MCP did; the CLI now records an `injection_flag` event.
- The text printed after `purix approve` now carries the protection summary. It is stored in the pending request as an optional field; requests stored before this still apply.
- Review note `intent_scope`: a changed file outside the component whose path, or the identifiers that changed in it, share no word with the request. Word matching only, no model. A human stop for such files exists behind the project setting `scope_stop_on_surprise` (`purix config set scope_stop_on_surprise true`) and is off by default.
- Review brief at the top of each diff (CLI and MCP, modify): what changed, which files had no test, and up to three places to read first, from facts the run already holds. No model.
- Run on Linux only with a faked model; nothing was run on Windows or macOS or against a real model.

### 2026-11-28: Round 3, session F: prove the code is real (S4.5, S4.4, S4.6, S4.7, S4.8, S4.12)

All six checks are report-only: they appear as review findings or soft idiom findings and block nothing. Each states what it could not check instead of staying silent.

- **S4.5.** Plain JavaScript in a project with no `tsconfig.json` or `jsconfig.json` is now type-checked with `checkJs` (non-strict, settings on the command line, nothing written to the project). Before this, such a file failed verification with `TS6504` ("enable allowJs"), so every JavaScript change in such a project was refused and none was type-checked. A project's own config always wins. Findings ride the existing idiom channel ("Idiom findings (soft, non-blocking)", rule `checkjs TSxxxx`).
- **S4.4.** A name imported from an installed package, or a member reached through one, is checked against the installed type declarations (`api_surface`). A package with no declarations installed is listed under "not checked", never passed. TypeScript and JavaScript only; for Python, pyright in verification already reports unknown module members.
- **S4.6.** A use of an API that the installed declarations mark `@deprecated` is reported (`version_fit`), read from the overload the call resolves to.
- **S4.7.** A removed export, a changed signature (required parameter added or removed, parameter type changed) or a removed public class member is reported (`breaking_change`), naming the dependent components from the stored `depended_on_by` edges, or "dependents not known" when none are stored.
- **S4.8.** Less validation, authorisation, error handling or logging in a function that exists before and after is reported as a question (`guard_removal`).
- **S4.12.** An environment variable that a change newly reads and that no file in the project declares is reported as a question (`undeclared_env`).
- **Where.** S4.4 to S4.8 and S4.12 run inside the existing change review (`runChangeReview`, one call to the new `verify/review_extras.ts`), so the CLI and the MCP server show the same lines and the same `change_review` event.

### Added (round 3, session H: S6.3, S6.4, S4.11, S4.10 in part, S6.6, 2026-11-28)
- `purix.policy.json`: one committed policy file with three profiles (relaxed, standard, strict). A profile only tightens the optional checks (diff budget, denied licence classes, waiver cap); no key reaches the trust-gate floor, an unknown key makes the file invalid, and a missing or unusable file means the standard profile and says so. `purix doctor` shows which profile is in force.
- `purix waive add|list|remove` and `purix.waivers.json`: a finding accepted for a named reason, owner and expiry date. Recorded in the audit chain; the file is not changed if the record cannot be written. A waived finding is shown as waived, never as a pass; an expired waiver is ignored and the finding comes back; floor, secret and injection findings cannot be waived.
- Licence check on added dependencies, in the change review notes (rule `licence`, report-only): AGPL is forbidden, GPL/LGPL restricted, MPL/EPL/CDDL reciprocal (Google's classes); which classes are denied is the profile's decision. Reads the licence from the installed package, so nothing is sent anywhere; an unknown licence or an uninstalled package is "not checked".
- Tool catalog: Semgrep 1.186.0 (pip, fully hash-locked, Linux and macOS) with a new `code-scan` capability. Installed only after approval, like every catalog tool. Gitleaks and OSV-Scanner are not added yet (see the handoff).
- `purix evidence sbom`: a CycloneDX 1.6 bill of materials from package-lock.json, pnpm-lock.yaml, yarn.lock, requirements.txt, poetry.lock and uv.lock. Flat component list with hashes; no dependency graph yet.

### R3-B2 (2026-11-28)
- Python type check (pyright): a failed download of pyright's own node package (npm `SELF_SIGNED_CERT*`, `ENOTFOUND`, `ECONNREFUSED`, `ETIMEDOUT`, `EAI_AGAIN`) is now reported as `not_installed` with a hint, not as `fail`. It is not a statement about the user's code.
- pyright now gets `PYRIGHT_PYTHON_CACHE_DIR` under `.purix/tmp/python/pyright_cache`, so the node package is fetched once, not on every verify run.

### 2026-11-27: Round 2, session A: one modify pipeline, a protection summary, `change` as the front door

- **S1.1 / S1.2.** The part of a modify that the CLI (`runModify`) and the MCP tool (`purix_modify`) each carried as a near-copy, from classify and compile through verification, the test-integrity check, review notes, the TrustGate and the Deterministic Override Floor, now lives in one function: `runModifyPipeline` in `packages/core/src/entrypoints/modify_pipeline.ts`. Approval and apply stay in each door, because they really differ: the CLI asks in the terminal, MCP files a request and applies the stored result on a repeat call. No new behaviour: each door passes the same arguments and records the same event details as before. `lifecycle.ts` 808 to 711 lines, `server.ts` 2,152 to 2,052.
- **S2.2.** One "Protection summary" (Checked / Not checked), built once in `packages/core/src/entrypoints/protection_summary.ts` from what the run actually did, shown by both doors with the same words. A fact that was not measured reads "not recorded".
- **S1.5.** `purix change` is the documented front door. `purix create` and `purix modify` still work with the same flags and output, are hidden from `purix --help`, and print one line on stderr naming `purix change` (decision D1 not ratified, so option b). Un-hide is one line: `LEGACY_COMMANDS_HIDDEN` in `packages/cli/src/cli/legacy_commands.ts`.
- **Evidence.** Output-equality tests were written first and recorded from the old code: CLI 6 scenarios, MCP 6 scenarios. They passed on the old code and on the moved code. They then changed only by the added summary lines and the notice line. Run on Linux with a fake model. Nothing ran on Windows or macOS.

### Added (round 2, session C: S3.1, S3.4; S3.2 measured, 2026-11-27)
- Dependency edges between governed components are now derived from import statements (`depends_on` / `depended_on_by`), at adoption and again each time a change lands, so a contract change re-checks the components that import it. Read from the files of the governed components only, never a repository walk. JavaScript and TypeScript only; a computed import specifier or a package import is not an edge. Measured against TypeScript's own module resolution on Purix's core source: 1,836 true edges, 100% found, 99.1% of the edges derived are true.
- A verification run that is stopped (deadline or output cap) now takes down its whole process tree, not only the first process: process group on Linux and macOS, `taskkill /T /F` on Windows (the Windows path is not run in this session). Used by the sandboxed test and tool runs.
- Tests for the two open items from the real-machine run: a real tree past the 20,000-file cap is reported as cut, never as "no test is related".

### Added (master plan S2.1, S2.7, S6.1, S6.2, S2.4; 2026-11-27, round 2 session D)
- `purix doctor [--json]`: one screen of what is on, off, not checked and not isolated (security gate, syntax and type checks for TypeScript and Python, package existence and advisories, isolation, agent hooks, git hooks, lock file, record, duplication). Facts come from a new core module (`@purix/core/doctor/protection_facts`) that returns data; the command only formats it. It needs no project and no network and creates nothing. A check reads "on" only when its input says on (a pure function with a test over every input combination). Windows, and macOS or Linux without a sandbox tool, read "not isolated". The macOS sandbox path is reported "on" with the note that it has not been run on a Mac.
- `purix git-hooks install [--strict] | uninstall | status`: installs `pre-commit` and `pre-push` hooks that run `purix check`. It never overwrites a hook it did not write, refuses when `core.hooksPath` is set, works in worktrees, writes LF line endings, and removes only its own hooks. If `purix` cannot be found when git runs the hook, the hook prints a notice and lets the commit through.
- Python manifests (`requirements.txt`, `pyproject.toml`) get a look-alike check in the security gate: Medium, report-only. Names are normalised the PEP 503 way, and the 5,000 most downloaded PyPI names are never flagged. Measured on the real rule over 15,000 real PyPI names: 18 flagged (0.12%), none in the top 5,000. Recall was not measured on real malicious names.
- Requirements parsing now handles trailing `\` continuations and skips URL, VCS and path lines instead of reading them as package names.
- `docs/ci/purix-check.yml`: posts one sticky report comment on the pull request and fails on `purix check --strict` and on nothing else. Least-privilege permissions; pull requests from forks get the report in the job summary only; the description is read only as data. CI cannot render a receipt, so it compares the receipt's chain head with the commits' `Purix-Evidence` trailers and says plainly that this is not a verification of the chain.
- Package-existence check by default (S2.4): `purix start` asks once whether to send package names to the registry. The default stays OFF behind `PACKAGE_EXISTENCE_ON_BY_DEFAULT` in `packages/core/src/security/dep_lookup_setting.ts` because decision D7 is not ratified.
- Run on Linux only; nothing was run on Windows or macOS, with a real GitHub runner, or with bubblewrap.

### Changed (master plan S1.3, 2026-11-27)
- `purix create` and `purix_create` now check the planned files before writing anything: secrets, security gate, compile and tests run in a copy of the project (new `@purix/core/entrypoints/create_verify`, one function both doors call). A plan the gate blocks, that does not compile or whose tests fail stops with the real reason, writes nothing and, over MCP, asks nobody. Before this, create wrote the files into the project first, compiled them after, and ran no security gate and no tests: a plan containing SQL built by string concatenation was created and reported as "created (v1)".
- A created component is stored as `pass` only when tests exercised every new file; otherwise it stays `pending` and the files are listed as not tested. A `verification_pass` event (stage `create_sandbox`) is recorded either way, so `purix check` and the evidence export read it like an edited component.
- `--dry-run` / `dryRun: true`: if the check cannot run (no compiler installed, no sandbox) the plan is still shown and marked "Not checked"; a real create stops instead.
- Run on Linux only: core, cli and mcp-server suites, with the real TypeScript compiler in the MCP end-to-end tests. The CLI `runCreate` path has no automated test (it needs a model); it was typechecked and shares `verifyNewComponent` with the tested MCP path. Nothing was run on Windows.

### Added (scripts, 2026-11-27)
- `scripts/bench-verification-copy.ts`: times the real verification copy at 1,000 / 5,000 / 20,000 files (median of timed runs). See `docs/MEASUREMENTS-2026-11-27.md`.
### Changed (master plan S2.5, S2.8, S2.9; 2026-11-27)
- The deterministic floor now also holds the files that run with a developer's authority or decide whether tests run: composite actions and Dependabot settings, more CI services, Makefile and Taskfile and justfile, git hook folders and managers, `.npmrc` and other install-time settings, `setup.py`, `.vscode` and `.devcontainer`, Compose v2 files (`compose.yaml`), Terraform, Kubernetes and Helm folders, common deploy settings, test-runner configs, snapshots and `conftest.py`. A hit only turns an auto-commit into a human confirmation. The test-runner and snapshot lists come from `language/provider-kit.ts`, so the repair lock and the floor cannot drift. Which names to include is a judgement; no measurement of how often each is abused exists.
- The test-integrity check now also flags `skipIf`, `fixme`, expected-failure markers (`fails`, `failing`, `fail`) and a bare `return` before the assertions in TypeScript, and in Python `skipIf`, `skipUnless`, `skipTest`, `importorskip`, class-level skip and expected-failure decorators and a bare `return`. Fixed a false positive: adding an assertion inside `it.each(...)` was flagged as "outside any test".
- Typosquat check: the top 5,000 npm names by downloads (npm-high-impact 1.13.0) are never flagged. Measured on the real rule over 15,916 popular names: 13 of 8,730 unscoped names were flagged (0.15%), 6 after (0.07%), and none in the top 5,000. Widening the compared list made it worse (top 100: 0.46%, top 250: about 1%), so it stays at 30 names. `scripts/typosquat-names.ts` regenerates the list and repeats the measurement. The source warns download counts can be gamed, which is why only the top is kept. Nothing was run on Windows.
### Added (master plan S1.4, S2.12, S2.6, S2.10, S2.11, 2026-11-27)
- `purix undo <component>`: puts back the files the newest change replaced. It shows the diff first, refuses if any touched file was edited since or the saved copy is incomplete, records the undo as a new version (so it can be undone), and does not re-run tests. Needs the pre-change copies below, so changes landed before this version cannot be undone.
- Every landed modify or ingest now keeps the previous text of the files it changed in `.purix/undo/` (self-ignoring, local only; last 20 per component; a file over 5 MB makes the copy incomplete).
- Report-only review notes on `modify` (CLI and MCP, one shared function): a new import that matches no file or no declared package, a new export no test in the change mentions, a diff past 400 changed lines (a stronger note at 1,000), and files outside the component. They never block. Anything not judged (aliases, Python third-party names) is listed as "not checked". New event kind `change_review`.

### Added (open items and decisions, 2026-11-24)
- `purix panel`: Purix line in OpenCode 1.x's sidebar (one plugin file and one `tui.json` entry; never touches what it did not write). Not checked in a live OpenCode session.
- Dashboard: `purix check` state on each project card (background, read-only, never shown as clean when it could not run) and a per-agent split on the project page.
- Python changed-line coverage through pytest-cov; pytest-cov is locked into the pinned pytest install.
- `purix lookup on|off|status` and a one-time question at the end of `purix connect`; the dependency lookup stays off until a person says yes, and the stored answer is ignored in CI.
- `docs/PR_RECEIPTS.md` (trailer plus redacted receipt; bundle on request) and `docs/BENCHMARK_PROTOCOL.md` with `scripts/benchmark-analyze.ts`.
- The R6 guard test for the dashboard folder now also forbids network clients, dynamic imports of network modules and `require`, and allows a child process only in `check_state.ts` (`execFile`, no shell).

### Added (showing what Purix did, 2026-11-24)
- `purix receipt [changeId] [--last n] [--out file] [--redact]`: one change's receipt as Markdown for a pull request, from the local record, read-only, with the chain head to compare with the `Purix-Evidence` trailer.
- Change receipt: "Changed lines", "Dependencies added" and "Rework risk" lines; a missing fact reads "not measured" or "not checked", never none. The verification event now stores changed-line coverage as counts (no file names).
- Project page: a four-week trend table and a Process panel (repairs, library reuse, changed-line coverage, landed by agent, drift accepted, notes kept, approvals by kind). `/telemetry` shows what `purix telemetry show` would send.
- Optional duplication check, `PURIX_DUPLICATION_CHECK=1`: lines of the changed files inside a repeating block of six or more lines elsewhere in the project, before and after. Local, no network, information only, never a gate.
- `/how` no longer lists finished work as "not built yet".

### Added (showing what Purix did, 2026-11-22 and 2026-11-23)
- One local record of what Purix does, read by every surface: a result line on MCP replies (`PURIX_RESULT_LINE=off` turns it off), `purix watch`, `purix statusline`, `purix dashboard` (127.0.0.1 only, read-only), `purix feedback`, and `purix digest [--days n] [--json]`. Description: `docs/OBSERVABILITY.md`.
- Stored per change: a change id, test counts and verification time, approval wait times, `change_landed`, plus events for secrets removed from prompts and replies (counts and format names, never values), dependency lookups, `purix audit` runs and rolled-back applies. A project registry (`projects.json`) in the user folder lists the projects Purix has run in.
- A change stopped by the secret scan or by a Critical or High security-gate finding stores a `policy_block` event: source, finding count, categories and up to 10 paths. Never a matched value and never message text. Nothing is written in a folder that has no store.
- `purix budget show` also says how much is left.
- The dashboard's Security panel lists what the scans look for, including the advisory scan that `purix modify` runs (rate limiting, input validation, `eval`). A test reads the scanner source files and fails when a category exists there that the list does not name.
- `purix digest` reads the same record as the dashboard. It takes no repository lock, so a change in progress does not stop it. Invalid `--days` exits 2.

### Added (2026-11-24)
- `purix statusline --install | --uninstall | --status [--shared|--user]`: adds or removes Claude Code's `statusLine` entry that runs `purix statusline`. It never replaces a status line that is not Purix's, keeps every other setting, and refuses a settings file that is not valid JSON.
- Change receipt (dashboard): a "Dependencies added" line and a "Rework risk" line. Each says "not recorded" or "too recent to judge" instead of "none" when the record cannot say.
- `purix digest` says when the record does not cover the period before (the date the record starts), and prints no "the period before" figure when the record starts inside the current period. `--json` carries `firstEventAt`.
- The result line is capped at 120 characters; the least urgent parts are dropped first.

### Changed (what the software sends or stores, 2026-11-24)
- `PRIVACY.md` now lists the dependency lookup (`PURIX_DEP_LOOKUP`, off by default) as a fourth place Purix can send package names, says what it sends and to which hosts, and describes the project list `projects.json`, the new event fields stored per project, the result line and the local dashboard. The code already did all of this; the document had said "three kinds of place" and "only when you run `purix audit`".

### Fixed
- `BETA_SCOPE.md` no longer says the free tier enforces 25 components; `licensing/tier.ts` has had no free-tier cap since 2026-11-02.
- `docs/OBSERVABILITY.md` listed built features as "not built yet".
- The CLI test suite no longer writes `projects.json` and the usage ledger into the real user folder (`PURIX_USER_DIR` is set to a temporary folder for the run).

### Not done
- OpenCode sidebar panel, changed-line coverage, an optional duplication check, pull-request receipts, and a benchmark mode. All of it was run only on Linux, Node 22, with no real model; nothing on Windows or macOS.

## [0.4.0-beta.5]

### Added (`purix start`, 2026-11-21)
- `purix start` is a guided first-run setup for a person at a terminal: choose the model provider, paste Purix's own API key at a hidden prompt, check it with one tiny request, and connect a coding agent (it runs `purix connect`, so detection and the hook offer are the same). It does not index the project and it does not touch the coding agent's own login. Decisions and evidence: `docs/research/PURIX-RESEARCH-KEY-MANAGEMENT-AND-START-2026-11-21.md`.
- `purix start` refuses to run without a terminal (stdin and stdout) and is human-only in the hook rules, because it asks for a key and decides which provider and key Purix uses.
- The provider choice can now be kept per user: `purix start` saves a default in the user folder (`provider-default.json`), so one setup covers every folder, including an MCP server an agent starts in a folder of its own choosing. Lookup order: the `PURIX_LLM_PROVIDER` variable, then the project's own `provider-config.json`, then this default. A custom endpoint is never kept there; it stays a per-project choice behind `purix provider trust`.
- If the key is in the environment, `purix start` offers to save a copy in the user-level store, because apps started outside a terminal often do not see shell variables.
- The "No LLM provider is configured" and "API key isn't available" messages now name `purix start` first. `purix start` replaces the old "There is no start step" hint.
- Not done: nothing here has run on Windows or macOS, with a real OS keyring, or with a key the provider accepts (the key check was exercised against a real provider with a made-up key, which it rejected). Linux desktop behaviour of the keyring inside an agent-started MCP server is untested (research note, open item P1).

### Changed (one credential store per user, 2026-11-21)
- `purix secret set`, `rotate` and `remove` now work on one store per person, found from the user folder and not from the folder a command runs in. A key saved in one folder is found from every folder. The store is the OS keyring (Windows Credential Manager, macOS Keychain, Linux Secret Service) through the optional package `@napi-rs/keyring`, with an encrypted file in `~/.purix` as a fallback that is announced each time it is used. On Linux the keyring is used only when a desktop session bus is present, and every keyring write is read back before it counts as stored. `PURIX_SECRET_BACKEND=file|keyring|auto` overrides this.
- A key is now looked up in the environment (including `.env`) first, then the user-level store, then this folder's old store. Before, a stored key beat the environment, so an old stored key hid a good environment key. `purix provider status`, `purix secret status` and the "key refused" note name the place the key came from and say when another place holds a different value that was not used.
- `purix secret migrate` copies keys from this folder's old store into the user-level store. It asks before copying and before removing an old copy, never overwrites a different key, and needs a person at a terminal. It is human-only in the hook rules.
- The hook rules refuse an agent's shell command or `mcp__` file tool that names a credential file or reads the OS keyring (rule `secret-read`), and any write into the user-level Purix folder. Claude Code's built-in `Read` tool is not in the registered hook matcher and is not covered.
- An old per-folder key store is now found from the folder it was saved in and from every folder below it (the nearest one wins). Before, only the exact folder Purix was run in was read, so a key saved in a project root was "not found" from its subfolders. `purix secret status` and the migration notice name the store's real location.
- The hook rule also refuses a shell command that names a credential file by its file name (`secrets.master.key`, `secrets.enc.json`, `user-secrets.enc.json`, `user-secrets.master.key`, `session.enc`) in any folder, such as another project's old store. Still a text check on the command, not a wall.
- In `auto` mode the real OS keyring is not used when `NODE_ENV=test`, when `CI` is set, or when `PURIX_USER_DIR` points Purix at a specific folder, so a test run cannot write into a developer's Credential Manager or Keychain. `PURIX_SECRET_BACKEND=keyring` still forces it.

### Changed (plain-language `purix check`, 2026-11-21)
- Every drift failure in `purix check` now ends with what to do. A deleted file says to restore it from version control, or to run `purix migration accept-drift <id>` yourself in a terminal if the deletion was intended; an edited file says to review it, then accept or revert. A next step shared by several items (for example `purix adopt` for five files an agent wrote) is printed once under the group, not once per file. `purix check --json` items gain an optional `next` field.
- The note for a file an agent wrote outside Purix no longer uses Purix's internal term "component": it says `written by an agent (<name>); not governed by Purix, so Purix did not verify it`.
- The drift warning in `purix modify` and the related commands now says when files are missing from disk instead of claiming someone edited them.
- `purix doctor` is not a command; the error now suggests `purix hooks doctor`.

### Fixed (approver and prompt messages, 2026-11-21)
- A question that nobody could answer (an agent's shell, a pipe, CI) was reported as "Bootstrap declined" or "Cancelled", as if a person had said no. The text now says no input was available, that nothing was changed, and what to do: run `purix approve --register` once in your own terminal, and use the `purix_create` / `purix_modify` MCP tools with `purix approve` for later changes.
- A webhook secret stored the documented way (`purix secret set PURIX_WEBHOOK_SECRET`) was never read, because the sender looked for the lowercase name `purix_webhook_secret`. It now reads the documented name and still accepts the old one.

### Fixed (credentials and dry-run findings, 2026-11-20)
- `purix secret set`, `rotate` and `remove` follow one rule set (`security/credential_guard.ts`): only names Purix reads are accepted, an already-stored name is refused (use `rotate`), a stored key that differs from the environment variable is refused, and a pasted value with spaces, wrapping quotes, line breaks or control characters is refused before it is stored. A provider error that suggests a bad key now says which copy was sent (stored or environment). `secret status` and `provider status` show the store location and warn about dead entries and conflicts. `purix secret set|rotate|remove` is human-only in the hook rules.
- The hidden key prompt skips terminal escape sequences, including bracketed-paste markers, so a pasted key no longer carries `[200~` or `[A` into the stored value, and it prints how many characters arrived (never the key). Reproduced on Linux with simulated input only; a Windows terminal still needs a manual check.
- `purix provider status` prints which credential store it read (superseded 2026-11-21: the store is now per user, not per folder).
- The refusal for an `unclassified` change now says what happened and how to rephrase (name the file and the intended behaviour, or split the request), instead of "cannot be applied automatically yet".
- The write-blocking secret scan no longer blocks the four credentials that AWS prints in its own documentation (`AKIAIOSFODNN7EXAMPLE`, `AKIAI44QH8DHBEXAMPLE` and their secret keys), matched exactly. The redaction path still redacts them, and a real-looking key on the same line still blocks.
- The advisory `dangerous_eval` finding no longer fires on `eval(` written in a comment or a string, or on a method that is only named `eval` (`redis.eval(`, `model.eval()`); `window.eval(`, `globalThis.eval(`, a bare `eval(` and `new Function(` still do.

### Fixed
- `purix index` read symbols with one regex over raw text (problem register 2026-11-20, items 2 to 5; reproduced on 0.4.0-beta.4 by probes IDX-01 to IDX-06). On Purix's own source that made 352 of 1,845 TypeScript entries false (text inside comments and strings, mostly fixtures in test files), 87 (name, file) pairs duplicated, and all 346 symbols in test files "reusable". The extractor is now `manifest/index_extract.ts`: the TypeScript compiler's own parser for TypeScript and JavaScript, and a string- and comment-aware scanner for Python. Measured on the same source: 0 duplicate pairs, 0 reusable entries in test files, 1,961 components (was 2,201).
- The index now records `export default`, `export enum`, `export abstract class`, `export namespace`, `export { a, b as c }`, `export * as ns`, re-exports with a name, `export var`, and the public methods of an exported class (`Class.method`, TypeScript and Python). Private, protected and `#private` members, Python names starting with `_`, and `export * from` (which names nothing) are not recorded.
- A symbol's `signature` now carries parameters, generics, heritage and return type (`export function real(a: number, b: string): boolean`), cut at 300 characters. A constant's initialiser is never copied, so a value that is a secret cannot land in `components.json`; a function-valued constant keeps its parameters and return type.
- `reusable` now means what the indexer can check: the symbol is exported and its file is not a test file (the same `isTestPath` and `isPythonTestPath` rules the verifier uses). The field keeps its name: renaming it needs a manifest migration, and who owns `manifest/` is an open ruling (D-l).
- `purix index` said only "N file(s) ... left out". It now says which file types (`Left out by type: 90 .json, 60 .md ...`), and `purix index --list-skipped` lists every file. The result carries `unsupportedFiles`; the MCP `purix_index` result carries `unsupportedByExtension` instead of hundreds of paths.
- `purix status --detail full` and `purix status --json` were "unknown option". Both now print every manifest entry as JSON, the same text the MCP tool `purix_status` returns for detail "full". `--detail concise` and the default are unchanged. A bad level, or `--json` with `--detail concise`, exits 2 (invalid usage).

### Changed
- The note `purix connect` writes into an agent's instruction file now names every tool the server offers (purix_create, purix_adopt, purix_remember, purix_ingest and the tool broker were missing), says to keep each change small, and tells an agent to call again with `componentId` when several components match. The model prompts and their golden file were aligned with the same set (`purix-llm-alignment.patch`, applied as given).

### Known, not changed
- The index still records no import edges between files (register item 1). Storing them changes the manifest, which is under the open ruling D-l, and the register's own research (RepoGraph, ICLR 2025) measured a different, line-level graph on Python repositories, so it is not evidence for a Purix design. It needs that ruling and a `purix eval` before and after.
- `rationale` stays empty and every entry stays `pending` at index time (register item 6, probe IDX-08). Verifying each file at index time cost about 1.5 s per file, which is why it was removed; the indexer header says so. `purix index --why` does not exist.

## [0.4.0-beta.4]

### Changed
- `purix secret set <name>` and `purix secret rotate <name>` now ask for the value (hidden prompt on a terminal) or read it from stdin, so the key never has to be typed on the command line, where it is saved in shell history and visible in `ps`. The old form with the value as an argument still works and now prints a warning. Hints elsewhere no longer tell people to type the key as an argument.

### Fixed
- `purix lang verify` put its scratch workspace under the folder found by walking up from the Purix module's own location (reproduced: run from another project, it wrote into the Purix source tree; for an installed copy it could reach any enclosing project that has a `.git` or `pnpm-workspace.yaml`), not under the folder it was run in. It now uses `.purix/tmp/conformance/` in the current folder, as CI already did. The install message no longer names a path that was not the real install location.
- `SECURITY.md`, `PRIVACY.md` and the compliance notes named the removed commands `secret-set` and `secret-rotate`; they now name `purix secret set` and `purix secret rotate`.
- Removed 31 unused imports (lint warnings 186 to 155; errors stay at 0).

## [0.4.0-beta.3]

### Fixed
- The repository is now spelled `Purix-pure/purix`, GitHub's own spelling, in `server.json` (name and repository), both `mcpName` fields, the three packages' homepage and issues links, and the brand default. npm provenance and the MCP registry both compare it case-sensitively. `version-check` now fails on a case difference and also checks `mcpName`.
- A blocked name with an empty value in a project `.env` (`PURIX_QUIET=`) no longer produces the "ignored" notice, since it could not change anything.
- `.env.example` now holds only what a project `.env` may set (provider keys, per-provider model names); the shell-only Purix settings are listed as comments, and the header no longer claims every value reaches Purix or names the old `secret-set` and `provider-set` commands.
- The "ignored ... from ./.env" notice no longer prints on every command. It shows once per folder and per set of names, and again if the `.env` gains a new blocked name. The names are still ignored on every run; only the notice is remembered (`env-notice.json` in the Purix user folder).

- `purix_create` checks that an approver is registered **before** it calls the model. It used to check afterwards, so a fresh project paid for a model call and was then told to run `purix approve --register`.
- `purix_change` offers to adopt an indexed file that no component owns (as `purix change` does) instead of proposing a duplicate component with a name made up from the sentence. It points to `purix_adopt`; adopting still needs a person.
- `@purix/mcp-server` failed to build: the stdio entry file added for the no-prompt end-to-end test sat in `src/` and was compiled into the published package. `tsconfig.build.json` now excludes `src/**/*_server.ts`; the test still runs it from source.
- `purix_modify` now does what `purix modify` does first: it reads the recorded conventions and notes for the component and has the model restate the instruction before classifying. The restated instruction and its assumptions are recorded in the classification event. This is **one more model call** per modify over MCP.

### Added

- `purix_remember` (MCP): an agent can record a convention or decision. One plain statement, at most 500 characters, refused if it reads as an instruction to a model or contains hidden characters, saved as an `agent-note`, at most 20 per session, audited as `memory_recorded`. It reverses the 2026-10-14 decision (MCP-5) that moved `remember` to the CLI only; `purix remember` and the tool share one function.
- Creating a component shows the planner the recorded conventions and the ids of existing components, tells it `depends_on` may only use those ids, retries once on an invented id, and drops what is still invented. After a create lands, one `create` memory line records what the component is for and what it depends on.
- A change shows the model the neighbouring components' files (read-only, inside the existing neighbour token budget, secrets redacted, injection-screened) on the **first** classification, not only in escalation after a failure. Expect more input tokens per modify on components that have neighbours.
- When a request names no component and a new one is about to be proposed, `purix change` and `purix_change` name the existing components it resembles (suggestion only, no model call). Ranking is BM25 over each component's id, file names and recorded purpose notes, so the purpose line a create writes makes the component findable by what it is for; one shared module (`entrypoints/briefing.ts`) supplies conventions, existing ids and similar components to create, change and both doors. On 12 hand-written cases the top three held the right component 10 times, against 9 for the word overlap it replaces (small synthetic set, not a real-project recall figure).
- The approval text for an MCP modify shows how the model read the instruction (`Interpreted as: ...`, plus assumptions) when that differs from what the agent sent. Model text is cut to one line, control and hidden direction characters removed.

### Changed

- `purix remember` no longer writes an identical note twice, and trims the note.
- `.gitattributes`: `*.zip` and web fonts are binary; `*.cmd` and `*.bat` use CRLF.

## [0.4.0-beta.2]

### Fixed

- The MCP server no longer asks a question on its own stdin/stdout. Before, the first gated call on a fresh project (for example `purix_create`) reached the "register you as the sole approver?" prompt, wrote it into the reply stream and read the agent's next request as the answer, so that call and every later one timed out (-32001). The server now refuses to prompt, treats the question as "no", and tells the person to run **`purix approve --register`** in a terminal. Library promotion during escalation is skipped (and recorded as skipped) where nobody can be asked, instead of failing a fix that already passed verification.

### Added

- `purix approve --register`: the one-time step that records who may approve. It needs a person at a terminal.

### Changed

- A command line Purix cannot use (unknown command, unknown option, missing or extra argument, a command group run with no subcommand) now exits **2**, the code the exit map reserves for invalid usage. It exited 1 before, the same as a failed check. `--help` and `--version` still exit 0.
- Release tooling (no change to what the packages do): `scripts/sync-versions.mjs` (`pnpm run version-check` / `version-set`) fails when a release version, pnpm pin, Node range or repository URL disagrees between the files that write it; the eight dependencies shared by more than one package now live once in the pnpm `catalog:` in `pnpm-workspace.yaml`; `scripts/check-registry.mjs` asks npm before publishing (version not already taken, tag fits) and after (all three packages, dist-tag, provenance, fresh install).

## [0.4.0-beta.1] — release pipeline

Same code as 0.4.0-beta.0; the version number changed so the release can go out through GitHub Actions with npm trusted publishing (and npm provenance).

## [0.4.0-beta.0] — published 2026-11-14 (by hand, without provenance)

(Labelled 0.3.0-beta.1 in earlier drafts. Nothing was ever published under that number; the version was aligned to 0.4.0-beta.0 on 2026-11-08.)

Initial beta scope: TypeScript and Python language support (JavaScript files go through the TypeScript provider). See
[BETA_SCOPE.md](../../BETA_SCOPE.md) for why Rust/Go/Ruby providers were removed
(not just gated off) for this release. Published under the npm `beta` tag: install it with `@purix/cli@beta`.

Versions `0.1.0`, `0.2.0-beta.0` and `0.3.0-beta.0` of all three packages are already on npm (September 2026) and have no entries in this file. `0.3.0-beta.1` was never published.

Everything below was tested on Linux with stubbed models. None of it has been run with a real model, a real coding agent, bubblewrap, Windows or macOS.

### Read before upgrading: `purix check` reports more than before

- After an MCP diff-ingest, files that were left untested now stay listed as "not tested" in `purix check`, the evidence bundle and `purix status`. Before, the MCP `purix_ingest` handler wrote a second verification event without the untested list, which made the earlier entry disappear and let "not tested" read as "tested".
- A write by an agent to a file no component governs is allowed and named: in the hook's stderr, as an `unadopted_write` event, and in `purix check` under "Edits made outside Purix" with outcome `skipped`. With `--strict`, `purix check` exits 1 until the file is adopted. A shell command that writes a file is not named.

### Added
- `PRIVACY.md`: what leaves the machine, what is stored, and how to delete it.
- `docs/NODE_SUPPORT_POLICY.md`: the Node range, the CI legs, and what is not covered.
- A `README.md` and a `LICENSE` file in each published package, so the npm pages and tarballs carry them.
- Root scripts `ci-bypass-flow` and `connect-harness`. `publish.yml` already called both, so a tag push would have failed at those steps.
- Secret scanning: more secret formats are recognised, and the patterns that used to only redact text from a prompt now also block a write that contains one.
- Security gate: shell scripts have their own three rules. Advisories, and the list of files the code rules did not read, are stored on the verification event and shown by `purix check`.
- Planted-tool replays: a project's own planted tool binary (for example `node_modules/.bin/eslint`) is covered by replay tests, and `PURIX_STRICT_ISOLATION=1` makes such a step refuse to run without a sandbox.
- Flaky-failure baseline compare for the TypeScript provider in the sandbox path (`BASELINE_RUNS` = 3). The dependents re-check and Python are unchanged.

### Changed
- `SECURITY.md` rewritten: supported versions, scope, the documented limitations, and how to verify a release.
- `purix index` no longer verifies each file: it lists files and records symbols, all `pending`, with result `verification: "not_run"`. `--incremental` and `--full` are not read by it; the CLI help now says so.
- The README, `SETUP.md` and `BETA_SCOPE.md` link to the privacy and security documents and state the release status.
- `docker-compose.yml` image tags updated from `0.2.0-beta.0` to `0.4.0-beta.0`.
- Package metadata (`homepage`, `bugs`, `publishConfig.access`) added to the three packages, and a description to `@purix/core`.
- Correction (2026-10-31): an earlier entry here said the monorepo moved from
  pnpm to npm and that the CLI package was renamed to `purix`. Neither is true of
  this repository. It uses pnpm 12.4.1 (`packageManager` in the root
  `package.json`, `pnpm-workspace.yaml`), and the CLI package is `@purix/cli`
  with the command `purix`. See `README.md` / `SETUP.md` for the setup.

### Fixed
- CLI (`purix`) entry point silently did nothing when invoked through any
  symlinked bin — `npm install -g purix`, `npx purix`, and even local
  `node_modules/.bin/purix` all go through a symlink, and the "am I the
  directly-executed entry point" guard compared a non-realpath'd
  `process.argv[1]` against a realpath'd `import.meta.url`, which never
  matched under a symlink. This affected every real install path; it did
  not affect local `tsx src/cli.ts` dev-mode invocation, which is why it
  wasn't caught earlier.
- `verify.ts`'s "TypeScript not installed" hint always suggested
  `pnpm add -D typescript` regardless of the target project's actual package
  manager. Now detects the target's lockfile (`pnpm-lock.yaml`, `yarn.lock`,
  `bun.lock(b)`, or defaults to npm) and suggests the matching command.
- Seven test files hardcoded a `packages/core/../../node_modules` path to
  find a real local `tsc`/`tsx` to spawn — correct under pnpm's non-hoisted
  `node_modules` layout, broken under npm's hoisted layout (the path simply
  doesn't exist). Centralized into `packages/core/src/test-support/real_node_modules.ts`,
  which walks up from the package directory to find the real one regardless
  of which package manager installed it.
- Error text sent back to a model (an MCP tool error, a provider error body) now has absolute paths, known secret formats, masked key fragments and stack frames removed (`security/error_text.ts`). (H3)
- A full disk is reported as a full disk. Before, `status`, `stats`, `lock` and `check` said the store was "damaged". (H5)
- A record or `purix.lock.json` written by a newer Purix is refused with an "upgrade Purix" message. Before, a newer record was read as current. (H4)
- A store that another Purix process holds is reported as busy ("wait a few seconds and run the command again"), not as "damaged" and not as an audit failure. Before, the start-up audit check wrote a "FAILED" status when it only met a lock. The last real audit verdict is kept. (H5)
- `purix stats --calls` no longer slows with the square of the log size (60,000 logged calls took 13 s, now under 4 s on the test machine; research 15, finding 1).
- The events table and the model-call log are pruned once a day to the last 365 days (`scheduler.logRetentionDays`). The budget and savings ledger are not touched. No roll-up row is kept for removed rows. (Research 15, finding 4)
- An event recorded while another Purix process holds the store's write lock for longer than the 5 second wait is no longer lost. It is kept in `events-pending.jsonl` next to the store and written, with its original id and time, on the next successful event or read. A spool past 1 MiB, or a store that never opened, still drops the event with a warning (research 15, finding 3). The 5 second stall itself is unchanged.
- `@purix/core` no longer exports every file. Its `exports` list names the 101 paths the CLI, the MCP server and the repository scripts import, and `pnpm run exports-check` (part of `release-check`) fails when the list and the imports disagree. Any other deep import of `@purix/core/...` stops resolving.
- The published packages no longer include source maps (they pointed at `src`, which is not published): `@purix/core` 3.1 MB to 2.0 MB unpacked.

### Removed
- The `build:bundled` script in `@purix/cli`. It pointed at `build-bundled.mjs`, which is not in the repository, and nothing else used it.

### Known gaps
- Not run anywhere: a real bubblewrap sandbox, a real model or coding agent (one OpenCode run on Windows is on file), macOS.
- The stall of up to 5 seconds when the store is busy is not shortened; only the loss of the event is fixed.
- A check that a newly added package exists (F03-03) needs a registry lookup and is not built. Dependency checks are not part of verification; `purix audit` runs on request.
- The free tier's limit of 25 tracked components is still enforced by the client, and there is no way to lift it yet.
- See [BETA_SCOPE.md](../../BETA_SCOPE.md) for the full list.
