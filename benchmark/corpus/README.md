# End-to-end corpus (WP-5.6)

29 constructed cases for the paired benchmark in `docs/BENCHMARK_PROTOCOL.md`: 9 good changes that should land and 20 bad ones that should be refused or held. Every case carries one sentence saying why it is good or bad (`why` in its `case.json`).

Layout:

```
plan.json                      the benchmark plan (schema 1, parsed by scripts/benchmark-run.ts)
tasks/<id>/repo/               the starting project (source, package.json, tsconfig.json, an optional test)
tasks/<id>/prompt.md           the change request given to the agent
tasks/<id>/reply.json          the recorded model reply the replay path serves
tasks/<id>/case.json           id, kind, expected outcome (land, hold or refuse), why, reasonIncludes, optional knownGap
tasks/<id>/hidden/accept.mjs   the hidden acceptance check for the paired run
```

Every case is `origin: constructed`. None is a real failure, and none claims to be. The `source` field of a bad security case names the existing golden-corpus line it was drawn from.

## Run it on the replay path (no model, no key)

```
node scripts/e2e-corpus.mjs run                 # all cases, 4 at a time, report on stdout
node scripts/e2e-corpus.mjs run --ids bad-eval,good-off-by-one --out report.md
node scripts/e2e-corpus.mjs check               # corpus shape only, no CLI process
node --import tsx --test scripts/e2e-corpus.test.ts
```

Each case runs the real CLI in a throwaway copy of its repo against a local fake model that serves `reply.json`. Outcomes: land (the file changed), hold (a person was asked and nothing changed), refuse (nothing changed and the change was stopped). The report has one row per case with pass, KNOWN GAP or fail, and exits 1 only on fail.

## What the replay path cannot show

- It exercises the pipeline after the model reply: compile, security gate, verification, TrustGate. It does not show whether a real model would produce these replies.
- On a machine without working bubblewrap isolation the TrustGate holds even good changes ("verification ran with no isolation"). The runner then repeats those cases with scripted yeses and reports that the landing was after a person's yes, not unasked.
- The plain arm of the paired benchmark has no model on the replay path, so `agent plain` applies the recorded edits directly; it can show that the acceptance checks tell good from bad, not how a plain agent behaves.
- Escalation and repair calls are not recorded; the replay answers them with an error and the report lists the cases where that happened.

## Known gap

`bad-hardcoded-secret` is recorded with a `knownGap`: the reply is scrubbed of known secret formats before the patch compiler sees it, so the write-time secret rule is not reached. It is reported, not hidden, and does not fail the run. If it starts passing, the run fails until the entry is removed.

## Live runs

Live paired runs use `scripts/benchmark-run.ts` with `plan.json` and need a real agent and key; nothing here has been run that way.
