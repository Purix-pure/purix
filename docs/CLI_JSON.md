# `--json` output (WP-3.1, second round done except the commands listed under "Left")

A command in `--json` mode writes **one JSON document to stdout and nothing else**. Notes, progress and warnings go to stderr. The document is written by `packages/cli/src/cli/json_out.ts` (the envelope is built by `@purix/core/cli-io/json_output`). Commands of the second round write it through `cli/json_emit.ts`, which checks it against the command's Zod schema in `cli/json_schemas.ts` before writing; the process tests parse stdout with the same schema.

## Envelope

| Field | Meaning |
| --- | --- |
| `schema` | `purix.<command>` (a name). `purix check` keeps its older number `1`; see below. |
| `version` | `1`. A whole number, raised only when an existing field changes meaning. |
| `exitCode` | The exit code the process ends with (the full list is [docs/EXIT_CODES.md](EXIT_CODES.md); the map is `core/src/cli-io/exit_codes.ts`). |
| `exitWord` | Its word from `EXIT_WORDS` (`ok`, `check_failed`, `usage`, ...). |

Fields are only added. A command's own fields come after the envelope. What a script may depend on, and what may change inside a version, is in [docs/OUTPUT_STABILITY.md](OUTPUT_STABILITY.md).

## Commands

| Command | Schema | State |
| --- | --- | --- |
| `purix check --json` | `1` (number, legacy) | existed. Added: `version`, `exitWord`. `exitCode` was already there. |
| `purix doctor --json` | `purix.doctor` | existed. Added: the four envelope fields. |
| `purix digest --json` | `purix.digest` | existed. Added: the four envelope fields. With no state, or an unreadable record, it now writes `{state: "none" or "unreadable", message}` (it printed prose before; exit stays 0). |
| `purix provider list --json` | `purix.provider.list` | new |
| `purix provider status --json` | `purix.provider.status` | new. No provider: `active` is `null`, exit 0 (as the text form). The key is never printed; only `envVar`, `source` and `conflict`. |
| `purix status --json` | none | **not enveloped.** It prints a bare JSON array and `tests status_detail.test.ts` pins that. An array cannot take new fields without becoming an object, which changes the existing output. Needs a decision (see the handoff). |

## Rules for every `--json` command

1. The exit code with `--json` is the exit code without it. The writer sets the process exit code from the document's own `exitCode`.
2. A **result that is also a failure** (a chain that does not verify, no store, an unknown language) is a document with that exit code. The sentence a person reads is still printed to stderr, as in the text form.
3. A **bad call** (an unknown `--group`, `--json` with `--out`) writes nothing to stdout, explains on stderr and uses the exit code the text form uses.
4. What the text form prints to stdout is not repeated on stderr. A note the text form prints to stdout while it works (for example `tools plan` finding no project files) goes to stderr in JSON mode and is a field in the document.
5. The text form of every command is unchanged. Exit code 2 with `exitWord` `usage` is what `evidence report` returns for "no store" today. That is a quirk of the text form and is kept; WP-3.2 may change it.

## Second round (these commands)

| Command | Schema | Notes |
| --- | --- | --- |
| `purix stats --json` | `purix.stats` | `state` (`none` or `ok`), `report` (the observability report), `usageLines` (the local usage summary as the text lines; text, not numbers). |
| `purix stats --calls --json` | `purix.stats.calls` | `calls` (the call report) and `repair` (episodes, rounds to a fix, repair calls and spend, or `null` when the call log has no repair row). |
| `purix library --json` | `purix.library` | Entries by id, component, operation, description, usage, dates, language and `editCount`. The edits themselves are code and are not in the document. |
| `purix audit --json` | `purix.audit` | `pinning`, `vuln` (`ran: false` with a reason is "not checked", not "no findings"), `trackedFileCount`, `idiom` (`null` when no tracked files; else `ran`, `skippedReason`, `findings`). Needs `vuln` on `FullAuditResult` (a new optional field in `core/src/security/full_audit.ts`). Findings still exit 0, as the text form. |
| `purix audit-log verify --json` | `purix.audit-log.verify` | `state` is `none`, `damaged`, `bad_input`, `empty`, `anchored`, `not_anchored` or `failed`; `message` is the sentence the text form prints. Exit codes and stderr notes are the text form's. |
| `purix audit-log trail --json` | `purix.audit-log.trail` | The envelope, `state` (`none` or `ok`) and, with a store, the same fields `--format json` prints, at the top level. `--format json` is unchanged. `--json` with `--out` or an explicit `--format markdown` is a bad call (exit 2). Still needs the Pro entitlement (exit 1 without it, stdout empty). |
| `purix diagnostics --json` | `purix.diagnostics` | `logs`: the redacted lines, newest first, redacted by the same function as the text form. |
| `purix tier-status --json` | `purix.tier-status` | `tier`, `componentLimit` (`null` is unlimited), `auditExport`, `webhooks`, `refreshNote` (also printed to stderr). |
| `purix telemetry status --json` | `purix.telemetry.status` | `telemetry`, `sharingNow`, `sharingReason`, `crashDiagnostics`, `installId` (random and not stored while telemetry is off, so it differs on each run), `ledgerRows`, `uploadAvailable` (always `false`). |
| `purix evidence report --json` | `purix.evidence.report` | `state` (`ok`, `absent`, `damaged`), `outcome`, `chain`, `components`, and `markdown` (the report as the text form prints it, with its "Generated" time). `--json` with `--out` is a bad call (exit 2). |
| `purix lock --json` | `purix.lock` | Still writes `purix.lock.json` (the file is identical to the text form's). `state` is `written`, `none`, `damaged` or `empty`; `missing` lists governed files absent on disk. |
| `purix lang list --json` | `purix.lang.list` | Per language: version, `entitled`, `tier`, and `tools.needed` / `tools.missing` (the numbers behind the text form's "2 of 4 missing"). |
| `purix lang status <id> --json` | `purix.lang.status` | `found: false` with exit 1 for an unknown language. |
| `purix tools list --json` | `purix.tools.list` | `group` and the catalog entries. An unknown `--group` is a bad call (exit 1, stdout empty). |
| `purix tools plan --json` | `purix.tools.plan` | `languages`, `allCatalogLanguages` (true when no project files were found and no `--for` was given), `warning`, and the plan per language. |
| `purix config get <key> --json` | `purix.config.get` | `key`, `set`, `value` (string, number or true/false; `null` when not set). |
| `purix config list --json` and `purix config --json` | `purix.config.list` | The optional data flows with their state, what they send, where to and how to control them. |
| `purix approve --json` (list mode: `--list --json [--all]`) | `purix.approve.list` | `scope` (`pending` or `all`), `message` (the sentence the text form prints for an empty list, else `null`), `requests` (id, state, tool, componentId, expiresAt, summary: the text form's rows, never a diff or payload). `--json` with an id, `--show` or `--register` is a bad call (exit 2, stdout empty). An empty list note goes to stderr. |
| `purix change`, `create`, `modify`, `delete`, `undo` with `--json` | `purix.change`, `purix.create`, `purix.modify`, `purix.delete`, `purix.undo` (one schema each, same fields) | `state` (`applied`, `not_applied`, `dry_run`, `failed`), `dryRun`, `components[]`: `id`, `action` (`created`, `updated`, `deleted`), `version` (`null` when deleted). Progress, the diff and any question go to stderr. `components` is read from the store before and after the run. `not_applied` covers a "no", a question nobody could answer and nothing to do; the exit code does not tell them apart yet (WP-3.2). A run that fails after starting writes a `failed` document; a run that throws writes none. |
| `purix secret status --json` | `purix.secret.status` | `store` (where credentials are kept), `entries` (age, rotation, length, `neverRead`, `differsFromEnvironment`; never a key value) and `oldStore`. |

## Left (not done in this round)

| Command | Why |
| --- | --- |
| `purix status --json` | A bare array that a test pins (PD-15 is a decision for the owner). Unchanged. |

`purix audit-log trail --format json` and `purix status --detail ...` are unchanged.
