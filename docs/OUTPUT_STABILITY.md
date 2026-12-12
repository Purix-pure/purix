# Output stability: what a script may depend on

A version of the packages has been published to npm, so the names, codes and fields below are public. Within one version they are only ever added to. This page says what is covered, what is not, and which test guards it. It applies to the CLI. The MCP tool surface has its own policy, in [docs/MCP_SURFACE.md](./MCP_SURFACE.md), and is out of scope here.

## What a script may depend on

1. **Exit codes.** The numbers and words in [docs/EXIT_CODES.md](./EXIT_CODES.md), which come from `EXIT` and `EXIT_WORDS`. A code is never renumbered or reused. A new code may be added, so a script should treat a code it does not know as a failure and not as a crash. Code 1 covers a failed check and an ordinary failure; the code alone does not tell them apart, `--json` output does.
2. **One document on stdout in `--json` mode.** Stdout holds one JSON document and a newline, and nothing else. Notes, progress and warnings go to stderr (`docs/CLI_JSON.md`).
3. **The envelope of that document.** `schema` (the name, `purix.<command>`; `purix check` keeps its older number `1`), `version`, `exitCode` and `exitWord`. `exitCode` is the exit status of the process and `exitWord` is `EXIT_WORDS[exitCode]`. A test runs a real process for each family of commands and checks this.
4. **The fields of each document that has a schema.** The fields, their types, and the fixed values (`schema`, `version`) recorded in `packages/cli/src/cli/json_schemas.snapshot.json`. That file is the JSON Schema of every document in `packages/cli/src/cli/json_schemas.ts`, derived from the Zod schemas the commands check their output against.

## What may change inside a version

- **A new field** in a document, at any depth, in any position. Read fields by name, never by position, and ignore a name you do not know.
- **A new value** of an enumerated field (a new `state`). A script that switches on one should have a default branch.
- **A new document**, for a command that had none, and a new command.
- **A field that was always present may not become optional** (the test counts that as a removal), but a field that was optional may become always present.

## What needs a new version

A removal, a type change (a number that becomes a string, a field that can now be `null`, a type added to a union), a changed fixed value, or a field that changes meaning. The rule:

- `version` is raised, and the old shape stays for one release in which both exist, so a script has one release to move.
- The change is written in the changelog in that release.
- Until a command offers a way to ask for the old version, there is no mechanism for "both exist"; the first case has to add one (a flag or a second `schema` name) and say so here.

The test below fails on a removal or a type change, so it cannot happen by accident.

## The test

`packages/cli/src/cli/json_schemas.snapshot.test.ts` compares the JSON Schema derived from the code with `json_schemas.snapshot.json`. It fails when:

- a recorded field is removed, at any depth, including the fields of array items;
- a recorded field's type changes, a type is added to or taken from a union, or a field that was always present becomes optional;
- a fixed value changes (`schema`, `version`) or an enum value that was allowed is no longer allowed;
- a schema recorded in the snapshot is no longer in code.

It does not fail when a field, an enum value or a whole new schema is added. It finds the schemas by looking at the exports of `json_schemas.ts`, so a new one is picked up without editing the test. After an intended addition, rewrite the snapshot so the new field is protected from then on:

```
node --import tsx packages/cli/src/cli/json_schemas_snapshot.ts write
```

An intended break (a removal with a new `version`) is written the same way, in the commit that raises the version and updates this page and the changelog. A reviewer sees the removal as a diff of the snapshot file.

**Commands with no recorded schema.** The snapshot covers the documents that have a Zod schema in `json_schemas.ts`. These `--json` commands have none there, so no field of theirs is guarded by this test, though their fields are listed in `docs/CLI_JSON.md` and treated the same way:

- `purix check`, `purix doctor`, `purix digest`, `purix provider list` and `purix provider status`: their schemas live only in `json_output.process.test.ts`.
- `purix status --json`: it prints a bare array of manifest entries, with no envelope and no schema.

Objects that core owns inside a document (the observability report, the call report, the audit trail) are loose: only the fields the schema names are promised, and core may add others.

## What is not stable

- **Human text.** Every line printed without `--json`: wording, spacing, order, symbols, colours, tables.
- **Help and error text.** `--help` output, the sentence of an error, the note on stderr. A script reads the exit code and, where it needs the reason, the `--json` document.
- **Progress lines** and anything else written to stderr.
- **Free-text fields** inside a document (`message`, `summary`, `markdown`, `usageLines`). Their presence and type are stable; their wording is not.
- **Order**: of keys inside an object, and of prose. The order of an array is not promised unless `docs/CLI_JSON.md` says so for that field.
- **Timing and counts of the machine**: durations, generated-at times, paths on disk.
- **Files Purix keeps for itself**, such as the contents of `.purix/`. Read them through a command.
- **Anything this page does not list.**
