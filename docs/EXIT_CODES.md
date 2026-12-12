# Exit codes

This is the one list of the codes the `purix` command ends with. The source is `packages/core/src/cli-io/exit_codes.ts` (`EXIT` and `EXIT_WORDS`); `packages/cli/src/cli.ts` keeps a mirror of it in `exitCodeForFailure`, and `packages/cli/src/cli.exit_codes.test.ts` pins the two together. A test (`packages/core/src/cli-io/exit_codes_doc.test.ts`) reads `EXIT`, `EXIT_WORDS` and the table below and fails when they differ. The numbers are public: a version has been published to npm, so a code is never renumbered, and a new code is only ever added (`docs/OUTPUT_STABILITY.md`).

| Code | Name in `EXIT` | Word | When | The line of code |
|---|---|---|---|---|
| 0 | `OK` | `ok` | The command did what was asked. | `OK: 0,` |
| 1 | `CHECK_FAILED` | `check_failed` | `purix check` found a problem, or any ordinary failure of any other command. | ``CHECK_FAILED: 1, // `purix check` found a problem; also any ordinary failure`` |
| 2 | `USAGE` | `usage` | Invalid usage: a bad flag, an unknown command, a missing argument. | `USAGE: 2, // invalid usage (bad flag, unknown command)` |
| 3 | `LOGIN_REQUIRED` | `login_required` | The server answered 401, or there is no session. | `LOGIN_REQUIRED: 3, // server said 401, or no session` |
| 4 | `CLIENT_TOO_OLD` | `client_too_old` | The server answered 426. | `CLIENT_TOO_OLD: 4, // server said 426` |
| 5 | `INTEGRITY` | `integrity` | The audit chain or a signature failed. | `INTEGRITY: 5, // audit chain or signature failure` |

The words are the ones `--json` output carries in its `exitWord` field (`docs/CLI_JSON.md`). A code that is not in this table is written as `other`.

## Code 1 covers two things

Code 1 means both "the check found a problem" and "an ordinary failure" (an unknown language, a missing provider, a refused question, a store that cannot be read). A script cannot tell the two apart by the code alone. With `--json` the document tells them apart, by its `schema` and its own fields:

- `purix check --json` carries `"schema": 1` (a number, kept from before the common envelope existed) and `outcome`. In `core/src/entrypoints/check.ts` the code is `const exitCode: 0 | 1 = failing || (strict && outcome === "skipped") ? 1 : 0;`, so exit 1 there with `outcome` of `fail` or `error` is a failed check, and with `--strict` an `outcome` of `skipped` is too.
- Every other `--json` command carries `"schema": "purix.<command>"` and its own state field (`state`, `found`, `outcome`). Exit 1 with `found: false` (`lang status`) or `state: "failed"` (`audit-log verify`) is that command's own result.
- Without `--json`, an ordinary failure prints one line on stderr and nothing on stdout, so the text is the only clue.

No change to this was made: splitting code 1 would move a code that is already public, and that choice is open (PD-7 in the plan).

## Where a code differs from its name

- `purix check` ends with 2 when it could not run at all (`docs/CHECK.md`). That is a crash, not a usage error, and it is the reason a caller that must fail closed treats 2 like 1.
- A question that nobody could answer ends in one of two ways today: some commands stop up front and end 1, and others print "Cancelled" and end 0. `docs/NON_INTERACTIVE.md` lists both groups. Nothing was changed here.
- Commander's own usage errors (unknown option, missing argument, a command group run on its own) end 2, through `exitCodeForCommanderExit` in `cli.ts`. `--help` and `--version` end 0.
- A process that is killed by a signal, or a shell that cannot find `purix`, ends with the shell's own code (130, 137, 127). Those are not Purix codes.

## What a script may rely on

The numbers and words in the table. See `docs/OUTPUT_STABILITY.md` for the rest of the policy.
