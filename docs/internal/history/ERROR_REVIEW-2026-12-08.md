# Error text review (WP-3.4), 2026-12-08

**Superseded by `docs/internal/history/ERROR_REVIEW-2026-12-09.md` (597 rows, all decided). Kept for history; do not use its counts.**

Merge note 2026-12-08: the approve.ts rows were re-pointed at the merged file (one `printErr` and one `--json` list implementation; the second copy written in parallel was dropped). Other line numbers are those of the session's tree and may be off by a few lines.

Status: **Partly**. Covers `packages/cli/src` only (dashboard excluded). Messages built in `packages/core` were not reviewed.
The "has next step" status comes from a keyword match, not from reading each message. No proposed text is written for rows that were not fixed.

| Status | Count |
| --- | --- |
| has next step (pattern match) | 61 |
| not fixed, not reviewed in detail | 35 |
| passes on another message: not reviewed | 79 |
| fixed this session | 14 |

## clig.dev basics (built CLI, Linux)

- `-h` and `--help` print the same text.
- No arguments: exit 0, 75 lines of help. That is long for "concise help"; not changed.
- `purix stauts`: exit 2, suggests `stats, status`, runs nothing.

## Messages

| Where | Call | Status |
| --- | --- | --- |
| `cli.ts:226` | `console.error("\n🛑 Something went wrong. Details saved to ~/.purix/logs/. Run 'purix diagnostics' to review or share them.");` | has next step (pattern match) |
| `cli.ts:231` | `console.error("Failed while handling an uncaught exception:", handlerErr);` | not fixed, not reviewed in detail |
| `cli.ts:239` | `console.error("\n🛑 Something went wrong. Details saved to ~/.purix/logs/. Run 'purix diagnostics' to review or share them.");` | has next step (pattern match) |
| `cli.ts:244` | `console.error("Failed while handling an unhandled rejection:", handlerErr);` | not fixed, not reviewed in detail |
| `cli.ts:471` | `console.error(isExpectedFailure ? '\n🛑 ${message}' : '\n🛑 Unhandled error: ${message}');` | not fixed, not reviewed in detail |
| `cli.ts:608` | `if (!silentRoot && !thisCommand.opts().quiet) console.error('Using project root ${found.root}');` | not fixed, not reviewed in detail |
| `cli.ts:667` | `console.error("Failed while handling SIGINT:", handlerErr);` | not fixed, not reviewed in detail |
| `cli.ts:677` | `console.error("Failed while handling SIGTERM:", handlerErr);` | not fixed, not reviewed in detail |
| `cli/commands/adopt.ts:71` | `console.error("Give a file path or an indexed symbol name, e.g. purix adopt src/api/client.ts");` | has next step (pattern match) |
| `cli/commands/adopt.ts:78` | `console.error('\n🛑 ${result.message}');` | passes on another message: not reviewed |
| `cli/commands/adopt.ts:85` | `console.error('\n🛑 ${err instanceof Error ? err.message : String(err)}');` | passes on another message: not reviewed |
| `cli/commands/approve.ts:172` | `return { baseDir: process.cwd(), interactive: await interactive(), ask: confirm, print: (l) => console.log(l), printErr: (l) => console.error(l) };` | passes on another message: not reviewed |
| `cli/commands/approve.ts:186` | `jsonUsageError("--json works with the list only: use \`purix approve --json\` or \`purix approve --list --json [--all]\`, without an id, --show or --register.", 2);` | has next step (pattern match) |
| `cli/commands/approve.ts:191` | `const res = await runRegister({ interactive: await interactive(), print: (l) => console.log(l), printErr: (l) => console.error(l) }, assertAuthorize` | passes on another message: not reviewed |
| `cli/commands/approve.ts:196` | `const res = await runShow(id, { baseDir: process.cwd(), print: (l) => console.log(l), printErr: (l) => console.error(l) });` | passes on another message: not reviewed |
| `cli/commands/auth.ts:52` | `console.error("'purix login' asks for your email and a code, so it needs a terminal. Run it in an interactive shell. No flag or environment variable a` | has next step (pattern match) |
| `cli/commands/auth.ts:58` | `console.error("That doesn't look like an email address. Run the command again and enter one like name@example.com.");` | fixed this session |
| `cli/commands/auth.ts:69` | `console.error('Couldn't send a login code: ${err instanceof Error ? err.message : String(err)}');` | has next step (pattern match) |
| `cli/commands/auth.ts:83` | `console.error('Login failed: ${err instanceof Error ? err.message : String(err)}');` | passes on another message: not reviewed |
| `cli/commands/backup.ts:29` | `console.error('\n🛑 Failed to write backup: ${err instanceof Error ? err.message : String(err)}');` | passes on another message: not reviewed |
| `cli/commands/backup.ts:48` | `throw new Error('Could not read "${inFile}" as a JSON backup: ${err instanceof Error ? err.message : String(err)}', { cause: err });` | passes on another message: not reviewed |
| `cli/commands/backup.ts:51` | `throw new Error('"${inFile}" is not a Purix backup (it has no "manifest" list). Nothing was restored.');` | not fixed, not reviewed in detail |
| `cli/commands/backup.ts:58` | `console.error('\n🛑 Failed to restore backup: ${err instanceof Error ? err.message : String(err)}');` | passes on another message: not reviewed |
| `cli/commands/backup.ts:83` | `console.error('\n🛑 Reconciliation failed: ${err instanceof Error ? err.message : String(err)}');` | passes on another message: not reviewed |
| `cli/commands/budget.ts:43` | `console.error('Could not reset the budget: ${err instanceof Error ? err.message : String(err)}');` | passes on another message: not reviewed |
| `cli/commands/change.ts:39` | `console.error('\n🛑 ${err instanceof Error ? err.message : String(err)}');` | passes on another message: not reviewed |
| `cli/commands/change.ts:45` | `console.error("--steps takes the changes from the file, so it cannot be combined with a description or --component. Nothing was run.");` | has next step (pattern match) |
| `cli/commands/change.ts:53` | `console.error('\n🛑 ${err instanceof Error ? err.message : String(err)}');` | passes on another message: not reviewed |
| `cli/commands/change.ts:59` | `console.error('Describe the change, e.g. purix change "add retry to the api client".');` | has next step (pattern match) |
| `cli/commands/change.ts:107` | `console.error( answer === null // answer.trim() === "" ? "No choice made — nothing changed. To skip this question, re-run with --component <id>." : '"` | has next step (pattern match) |
| `cli/commands/change.ts:136` | `console.error('\n🛑 ${adopted.message}');` | passes on another message: not reviewed |
| `cli/commands/change.ts:157` | `console.error('\n🛑 ${err instanceof Error ? err.message : String(err)}');` | passes on another message: not reviewed |
| `cli/commands/change_steps.ts:32` | `console.error('\n🛑 ${message}');` | passes on another message: not reviewed |
| `cli/commands/change_steps.ts:128` | `console.error('\n🛑 The steps need fixing. Nothing was run and nothing was changed:');` | has next step (pattern match) |
| `cli/commands/change_steps.ts:129` | `for (const p of result.problems ?? []) console.error('  - ${p.message}');` | passes on another message: not reviewed |
| `cli/commands/change_steps.ts:131` | `console.error('\n🛑 The steps together did not pass their checks. Nothing was changed.');` | not fixed, not reviewed in detail |
| `cli/commands/change_steps.ts:134` | `console.error('  ${result.guilty.stepIds.length === 1 ? 'Step ${names}' : 'Steps ${names}'} caused it. ${result.guilty.explanation}');` | not fixed, not reviewed in detail |
| `cli/commands/change_steps.ts:136` | `console.error('  ${result.reason}');` | passes on another message: not reviewed |
| `cli/commands/change_steps.ts:138` | `console.error('\n🛑 ${result.stepId ? 'Step "${result.stepId}" could not be applied.' : "A step could not be applied."} Nothing was changed.');` | not fixed, not reviewed in detail |
| `cli/commands/change_steps.ts:139` | `console.error('  ${result.reason}');` | passes on another message: not reviewed |
| `cli/commands/change_steps.ts:160` | `console.error('\n🛑 A real run would stop here: ${decision.reason}');` | has next step (pattern match) |
| `cli/commands/change_steps.ts:169` | `console.error('\n🛑 ${decision.reason}');` | passes on another message: not reviewed |
| `cli/commands/change_steps.ts:170` | `console.error('  Nothing was changed. Change the steps and run again.');` | has next step (pattern match) |
| `cli/commands/change_steps.ts:192` | `console.error('\n🛑 The change set was interrupted and some files may not be as they were: ${landed.reason}');` | passes on another message: not reviewed |
| `cli/commands/change_steps.ts:193` | `console.error('  Run "purix check" to see what is left, then "purix reconcile" to finish putting it back.');` | has next step (pattern match) |
| `cli/commands/change_steps.ts:195` | `console.error('\n🛑 The change set could not be applied, and every file was put back as it was: ${landed.reason}');` | passes on another message: not reviewed |
| `cli/commands/change_steps.ts:197` | `console.error('\n🛑 Nothing was changed: ${landed.reason}');` | passes on another message: not reviewed |
| `cli/commands/check.ts:50` | `console.error('🛑 purix check could not run: ${err instanceof Error ? err.message : String(err)}');` | has next step (pattern match) |
| `cli/commands/connect.ts:100` | `console.error('\n🛑 "${agent}" is not an agent Purix knows how to connect to.\n');` | not fixed, not reviewed in detail |
| `cli/commands/connect.ts:101` | `printSupportedAgents(mod, (l) => console.error(l));` | passes on another message: not reviewed |
| `cli/commands/connect.ts:118` | `console.error("No coding agent was found in this folder, and there is no terminal to ask in. Nothing was connected.\n");` | not fixed, not reviewed in detail |
| `cli/commands/connect.ts:119` | `printSupportedAgents(mod, (l) => console.error(l));` | passes on another message: not reviewed |
| `cli/commands/connect.ts:120` | `console.error("\nPick one, for example: purix connect opencode");` | has next step (pattern match) |
| `cli/commands/digest.ts:145` | `console.error("Bad input: --days must be a whole number from 1 to 90.");` | has next step (pattern match) |
| `cli/commands/evidence.ts:16` | `if (r.state === "absent") throw new Error("this folder has no Purix store, so there is no evidence to export. Run a Purix command here first, or cd to` | has next step (pattern match) |
| `cli/commands/evidence.ts:17` | `if (r.state === "damaged") throw new Error('the Purix store is unreadable (${r.detail}). Run \'purix check\' for details.');` | has next step (pattern match) |
| `cli/commands/evidence.ts:24` | `console.error('${label} written to ${out}');` | not fixed, not reviewed in detail |
| `cli/commands/evidence.ts:41` | `console.error('🛑 ${err instanceof Error ? err.message : String(err)}');` | passes on another message: not reviewed |
| `cli/commands/evidence.ts:54` | `if (opts.out !== undefined) { console.error("🛑 --json writes one document to stdout, so it cannot be combined with --out. Run without --json to write ` | has next step (pattern match) |
| `cli/commands/evidence.ts:61` | `console.error('🛑 ${err instanceof Error ? err.message : String(err)}');` | passes on another message: not reviewed |
| `cli/commands/evidence.ts:76` | `console.error('🛑 the audit chain is not intact (${verification.reason}); no trailer written. Run \'purix check\'.');` | has next step (pattern match) |
| `cli/commands/evidence.ts:82` | `if (!existsSync(opts.messageFile)) throw new Error('message file not found: ${opts.messageFile}');` | passes on another message: not reviewed |
| `cli/commands/evidence.ts:86` | `console.error('🛑 ${err instanceof Error ? err.message : String(err)}');` | passes on another message: not reviewed |
| `cli/commands/evidence_sbom.ts:21` | `console.error('${opts.out ? 'Bill of materials written to ${opts.out}: ' : "Bill of materials: "}${r.summary}.');` | not fixed, not reviewed in detail |
| `cli/commands/evidence_sbom.ts:22` | `for (const p of r.problems) console.error('  problem: ${p}');` | not fixed, not reviewed in detail |
| `cli/commands/evidence_sbom.ts:25` | `console.error('🛑 ${err instanceof Error ? err.message : String(err)}');` | passes on another message: not reviewed |
| `cli/commands/githooks.ts:10` | `if (r.problem !== undefined) console.error(r.problem);` | passes on another message: not reviewed |
| `cli/commands/hook.ts:20` | `if (size > MAX_PAYLOAD_BYTES) throw new Error("the hook payload is larger than 8 MB");` | not fixed, not reviewed in detail |
| `cli/commands/hook.ts:33` | `console.error('purix hook: unknown agent or event "${agent} ${event}" (agents: ${HOOK_AGENTS.join(", ")}; events: ${HOOK_EVENTS.join(", ")})');` | has next step (pattern match) |
| `cli/commands/hooks.ts:57` | `console.error(chosen.error);` | passes on another message: not reviewed |
| `cli/commands/hooks.ts:93` | `console.error(chosen.error);` | passes on another message: not reviewed |
| `cli/commands/hooks.ts:147` | `console.error('Unknown agent "${agent}". Supported: ${HOOK_AGENTS.join(", ")}.');` | not fixed, not reviewed in detail |
| `cli/commands/index.ts:71` | `console.error('\n🛑 "${baseDir}" is not an existing directory — nothing was indexed. Pass a folder that exists, or run "purix index" inside the project` | fixed this session |
| `cli/commands/index.ts:79` | `console.error( '\n🛑 Unknown language${unknown.length === 1 ? "" : "s"} for --languages: ${unknown.join(", ") // "(none given)"}. ' + 'Supported: ${IND` | has next step (pattern match) |
| `cli/commands/index.ts:117` | `console.error('\n🛑 Indexing failed: ${err instanceof Error ? err.message : String(err)}');` | passes on another message: not reviewed |
| `cli/commands/lang.ts:85` | `console.error('No language provider found for "${id}". Run "purix lang list" to see the available languages.');` | has next step (pattern match) |
| `cli/commands/lang.ts:128` | `console.error('🛑 No conformance report generated for language "${id}". Run "purix lang list" to check the language id.');` | fixed this session |
| `cli/commands/lang.ts:153` | `console.error('\n🛑 \'purix lang ${name}\' no longer exists. Tools are managed in one place: \'purix tools\'.');` | has next step (pattern match) |
| `cli/commands/lang.ts:154` | `console.error('   See what "${id}" needs: purix tools plan --for ${id}');` | has next step (pattern match) |
| `cli/commands/lang.ts:155` | `console.error(name === "install" ? "   Install one tool: purix tools install <id>" : "   Remove one tool: purix tools remove <id>");` | has next step (pattern match) |
| `cli/commands/lifecycle.ts:63` | `console.error('\n🛑 ${preflight.message}');` | passes on another message: not reviewed |
| `cli/commands/lifecycle.ts:69` | `console.error('Component "${name}" already exists in the manifest. Use "purix modify" instead.');` | has next step (pattern match) |
| `cli/commands/lifecycle.ts:88` | `console.error('The planned component id "${plan.component_id}" already exists in the manifest — nothing written. Use "purix modify" or "purix change -` | has next step (pattern match) |
| `cli/commands/lifecycle.ts:102` | `console.error('\n🛑 ${prerequisites.message}');` | passes on another message: not reviewed |
| `cli/commands/lifecycle.ts:117` | `console.error(formatStopLines({ reason: checked.reason, infrastructure: checked.infrastructure }).join("\n").replace("Change not applied.", "Nothing w` | passes on another message: not reviewed |
| `cli/commands/lifecycle.ts:186` | `console.error('\n🛑 ${err instanceof Error ? err.message : String(err)}');` | passes on another message: not reviewed |
| `cli/commands/lifecycle.ts:198` | `if (!verification) throw new Error("internal: a plan reached the write step without a verification result");` | not fixed, not reviewed in detail |
| `cli/commands/lifecycle.ts:244` | `console.error('\n🛑 ${err instanceof Error ? err.message : String(err)}');` | passes on another message: not reviewed |
| `cli/commands/lifecycle.ts:299` | `console.error( '\n"purix-codebase-index" is Purix's internal listing of every indexed file, not a component you can change. ' + 'To change existing co` | has next step (pattern match) |
| `cli/commands/lifecycle.ts:309` | `console.error('No manifest entry for "${componentId}". Run "purix create" first, or check the id.');` | fixed this session |
| `cli/commands/lifecycle.ts:323` | `console.error( '\n⚠ "${componentId}" has drifted from its last known state (§7.2).\n' + '${why} Run "purix migration accept-drift ${componentId}" firs` | has next step (pattern match) |
| `cli/commands/lifecycle.ts:333` | `console.error('"${componentId}" has no readable files on disk — nothing to modify. Restore the files, then run "purix check".');` | fixed this session |
| `cli/commands/lifecycle.ts:343` | `console.error('\n🛑 ${blocked}');` | passes on another message: not reviewed |
| `cli/commands/lifecycle.ts:407` | `console.error('\n🛑 Aborted after suspicious content was flagged in the instruction. Nothing was changed. Reword the instruction and run again.');` | fixed this session |
| `cli/commands/lifecycle.ts:429` | `console.error('\n🛑 Aborted after suspicious content was flagged in existing file content. Nothing was changed. Review the lines listed above, then run` | fixed this session |
| `cli/commands/lifecycle.ts:532` | `console.error(formatStopLines({ reason: 'Escalation failed: ${piped.failure.reason}', infrastructure: piped.failure.infrastructure }).join("\n"));` | passes on another message: not reviewed |
| `cli/commands/lifecycle.ts:534` | `console.error(formatStopLines(piped.failure).join("\n"));` | passes on another message: not reviewed |
| `cli/commands/lifecycle.ts:580` | `console.error('\n🛑 A real run would stop here: ${decision.reason}');` | has next step (pattern match) |
| `cli/commands/lifecycle.ts:601` | `console.error('\n🛑 ${decision.reason}');` | passes on another message: not reviewed |
| `cli/commands/lifecycle.ts:602` | `console.error('  Rephrase the instruction and re-run "purix modify" — no real files were touched.');` | has next step (pattern match) |
| `cli/commands/lifecycle.ts:612` | `console.error('\n🛑 ${err instanceof Error ? err.message : String(err)}');` | passes on another message: not reviewed |
| `cli/commands/lifecycle.ts:704` | `if (LEGACY_COMMANDS_HIDDEN) console.error(legacyNotice("create"));` | not fixed, not reviewed in detail |
| `cli/commands/lifecycle.ts:720` | `if (LEGACY_COMMANDS_HIDDEN) console.error(legacyNotice("modify"));` | not fixed, not reviewed in detail |
| `cli/commands/lifecycle_delete.ts:20` | `console.error('No manifest entry for "${componentId}". Run "purix status" to see what's tracked.');` | fixed this session |
| `cli/commands/lifecycle_delete.ts:26` | `console.error( '\n🛑 "${componentId}" still has dependent(s): ${entry.depended_on_by.join(", ")}.\n' + '   Re-run with --force to delete anyway (depend` | has next step (pattern match) |
| `cli/commands/lifecycle_delete.ts:43` | `console.error( '\n🛑 "${componentId}" is the whole-codebase index — --files would delete all ${entry.files.length} ' + 'tracked file(s) in this project` | has next step (pattern match) |
| `cli/commands/lifecycle_ingest.ts:39` | `console.error('No manifest entry for "${componentId}". This diff needs a component to land against — run "purix create" first, or link it under the ri` | has next step (pattern match) |
| `cli/commands/lifecycle_ingest.ts:47` | `console.error('\n⚠ "${componentId}" has drifted from its last known state. Run "purix migration accept-drift ${componentId}" first, then retry this in` | has next step (pattern match) |
| `cli/commands/lifecycle_ingest.ts:57` | `console.error('\n🛑 ${blocked}');` | passes on another message: not reviewed |
| `cli/commands/lifecycle_ingest.ts:67` | `console.error('\n🛑 Diff didn't apply: ${ingestReason}');` | not fixed, not reviewed in detail |
| `cli/commands/lifecycle_ingest.ts:81` | `console.error('\n🛑 Refused: ${deletionPlan.reason}');` | passes on another message: not reviewed |
| `cli/commands/lifecycle_ingest.ts:90` | `console.error( '\n🛑 This diff modifies file(s) not tracked by "${componentId}": ${untrackedModified.map((f) => f.path).join(", ")}. ' + 'Refusing to g` | not fixed, not reviewed in detail |
| `cli/commands/lifecycle_ingest.ts:123` | `console.error('\n🛑 Aborted after suspicious content was flagged in the ingested diff. Nothing was changed. Review the diff before ingesting it again.'` | fixed this session |
| `cli/commands/lifecycle_ingest.ts:184` | `console.error(formatStopLines(resolved).join("\n"));` | passes on another message: not reviewed |
| `cli/commands/lifecycle_ingest.ts:301` | `console.error('\n🛑 ${decision.reason}');` | passes on another message: not reviewed |
| `cli/commands/lifecycle_ingest.ts:302` | `console.error('  No real files were touched — the diff was not applied.');` | not fixed, not reviewed in detail |
| `cli/commands/lifecycle_ingest.ts:311` | `console.error('\n🛑 ${err instanceof Error ? err.message : String(err)}');` | passes on another message: not reviewed |
| `cli/commands/lock.ts:19` | `console.error("🛑 No Purix state here, so there is nothing to lock. Run \"purix create\" or \"purix adopt\" first.");` | fixed this session |
| `cli/commands/lock.ts:28` | `console.error('🛑 ${problem[0]!.toUpperCase()}${problem.slice(1)} Nothing was written.');` | not fixed, not reviewed in detail |
| `cli/commands/lock.ts:34` | `console.error('🛑 No components are registered, so there is nothing to lock. Run "purix index", then "purix adopt <file>".');` | fixed this session |
| `cli/commands/lock.ts:52` | `console.error('🛑 purix lock failed: ${err instanceof Error ? err.message : String(err)}');` | has next step (pattern match) |
| `cli/commands/mcp_serve.ts:13` | `console.error('🛑 MCP server error: ${err instanceof Error ? err.message : String(err)}');` | passes on another message: not reviewed |
| `cli/commands/memory.ts:15` | `console.error(res.message);` | passes on another message: not reviewed |
| `cli/commands/migrations.ts:30` | `console.error('No manifest entry for "${componentId}". Run "purix status" to list component ids.');` | fixed this session |
| `cli/commands/migrations.ts:49` | `console.error('\n🛑 Accept-drift failed: ${err instanceof Error ? err.message : String(err)}');` | passes on another message: not reviewed |
| `cli/commands/migrations.ts:68` | `console.error('🛑 No migration found with id "${id}". Run "purix migration list" to list them.');` | has next step (pattern match) |
| `cli/commands/migrations.ts:78` | `console.error('\n🛑 Failed to activate migration: ${err instanceof Error ? err.message : String(err)}');` | passes on another message: not reviewed |
| `cli/commands/migrations.ts:92` | `console.error('🛑 No migration found with id "${id}". Run "purix migration list" to list them.');` | has next step (pattern match) |
| `cli/commands/migrations.ts:102` | `console.error('\n🛑 Failed to rollback migration: ${err instanceof Error ? err.message : String(err)}');` | passes on another message: not reviewed |
| `cli/commands/observability.ts:20` | `console.error('error: --json prints the full list as JSON, so it cannot be combined with --detail concise. Use --detail full or --json alone.');` | has next step (pattern match) |
| `cli/commands/observability.ts:129` | `console.error('\n🛑 Audit failed: ${err instanceof Error ? err.message : String(err)}');` | passes on another message: not reviewed |
| `cli/commands/observability.ts:160` | `console.error('error: --json writes one document to stdout, so it cannot be combined with --out or --format markdown. To write the same report to a fi` | has next step (pattern match) |
| `cli/commands/observability.ts:169` | `throw new Error('Unknown --format "${opts.format}". Use "markdown" or "json".');` | has next step (pattern match) |
| `cli/commands/observability.ts:172` | `throw new Error('--since "${opts.since}" is not a valid ISO timestamp (e.g. 2026-09-01 or 2026-09-01T12:00:00Z).');` | has next step (pattern match) |
| `cli/commands/observability.ts:176` | `if (!hasStore()) throw new Error('No manifest entry for "${opts.component}" (no Purix state here yet).');` | not fixed, not reviewed in detail |
| `cli/commands/observability.ts:177` | `if (!readManifest(opts.component)) throw new Error('No manifest entry for "${opts.component}". Run "purix status" to see what's tracked.');` | has next step (pattern match) |
| `cli/commands/observability.ts:180` | `if (!storeExists()) { if (opts.json) await (await import("./observability_json.js")).auditTrailJson(null, NO_STATE_MESSAGE); else console.error(NO_STA` | passes on another message: not reviewed |
| `cli/commands/observability.ts:192` | `console.error('\n🛑 Failed to export audit-trail: ${err instanceof Error ? err.message : String(err)}');` | passes on another message: not reviewed |
| `cli/commands/observability.ts:213` | `console.error('🛑 Audit chain cannot be verified: ${describeStoreProblem(inspected.detail, storeDirectory())} Nothing was changed or rebuilt.');` | not fixed, not reviewed in detail |
| `cli/commands/observability.ts:223` | `console.error('🛑 --expect-head must be sha256:<64 hex characters> (the Purix-Evidence value from a commit).');` | has next step (pattern match) |
| `cli/commands/observability.ts:235` | `console.error('🛑 Audit chain ${text}');` | not fixed, not reviewed in detail |
| `cli/commands/observe.ts:186` | `console.error("Bad input: --last must be a whole number from 1 to 500 and --interval from 200 to 60000.");` | has next step (pattern match) |
| `cli/commands/observe.ts:212` | `console.error("Bad input: --range must be today, 7d or all.");` | has next step (pattern match) |
| `cli/commands/observe.ts:218` | `console.error("Bad input: use one of --install, --uninstall, --status, and at most one of --shared or --user with it.");` | has next step (pattern match) |
| `cli/commands/observe.ts:251` | `if (a !== "yes" && a !== "no") { console.error('Bad input: the answer must be "yes" or "no".'); process.exitCode = EXIT.USAGE; return; }` | not fixed, not reviewed in detail |
| `cli/commands/observe.ts:253` | `console.error('Bad input: --reason must be one of ${FEEDBACK_REASONS.join(", ")}.'); process.exitCode = EXIT.USAGE; return;` | has next step (pattern match) |
| `cli/commands/observe.ts:264` | `console.error(target ? 'No change "${target}" in this project's record. Run "purix receipt" to see the latest one.' : "No change with an id has been r` | fixed this session |
| `cli/commands/panel.ts:18` | `if (chosen > 1) { console.error("Bad input: choose one of --install, --uninstall, --status."); process.exitCode = 2; return; }` | has next step (pattern match) |
| `cli/commands/panel.ts:36` | `if (!r.ok) { console.error('Not removed: ${r.error}'); process.exitCode = 1; return; }` | not fixed, not reviewed in detail |
| `cli/commands/panel.ts:41` | `if (!r.ok) { console.error('Not installed: ${r.error}.'); process.exitCode = 1; return; }` | not fixed, not reviewed in detail |
| `cli/commands/provider.ts:25` | `console.error( '"custom" needs all of: --base-url --key-env --model-low --model-high\n' + 'Example: purix provider set custom --base-url https://api.e` | has next step (pattern match) |
| `cli/commands/provider.ts:42` | `console.error('"${opts.baseUrl}" is not a valid http(s) URL. Example: --base-url https://api.example.ai/v1');` | has next step (pattern match) |
| `cli/commands/provider.ts:58` | `console.error('Unknown provider "${id}". Run "purix provider list" to see supported ids, or use "custom" for anything else.');` | has next step (pattern match) |
| `cli/commands/receipt.ts:57` | `console.error(changeId ? "Bad input: give a change id or --last, not both." : "Bad input: --last must be a whole number from 1 to 20.");` | has next step (pattern match) |
| `cli/commands/receipt.ts:70` | `if (!ledger) { console.error("The Purix record could not be read. It may not exist yet, or another process may be holding it. Try again in a moment.")` | has next step (pattern match) |
| `cli/commands/receipt.ts:75` | `if (!c) { console.error('No change with id ${changeId} is in this project's record. List recent ones with: purix receipt --last 5'); process.exitCode ` | fixed this session |
| `cli/commands/receipt.ts:83` | `if (picked.length === 0) { console.error("No change with an id is recorded yet, so there is no receipt. Changes made before ids existed have none."); ` | not fixed, not reviewed in detail |
| `cli/commands/receipt.ts:94` | `console.error('Receipt written to ${opts.out}');` | not fixed, not reviewed in detail |
| `cli/commands/secret_input.ts:107` | `if (io.noInput && stdin.isTTY) throw new Error('No value on stdin, and --no-input / PURIX_NO_INPUT=1 is set, so a terminal is not asked. Pipe it in, e` | has next step (pattern match) |
| `cli/commands/secret_input.ts:114` | `throw new Error( stdin.isTTY ? "No value entered; nothing was stored." : 'No value on stdin. Pipe it in, e.g.: printf %s "$KEY" / purix secret set ${n` | has next step (pattern match) |
| `cli/commands/security.ts:30` | `console.error( '⚠ A value typed on the command line is saved in your shell history and visible to other users in \'ps\'. ' + 'Next time run "purix sec` | has next step (pattern match) |
| `cli/commands/security.ts:41` | `console.error(e instanceof SecretInputCancelled ? "Cancelled; nothing was stored." : (e as Error).message);` | passes on another message: not reviewed |
| `cli/commands/security.ts:57` | `if (!early.ok && !/^The value /.test(early.reason)) { console.error('🛑 ${early.reason}'); process.exitCode = 1; return; }` | passes on another message: not reviewed |
| `cli/commands/security.ts:61` | `if (!verdict.ok) { console.error('🛑 ${verdict.reason}'); process.exitCode = 1; return; }` | passes on another message: not reviewed |
| `cli/commands/security.ts:66` | `console.error('🛑 ${(e as Error).message}');` | passes on another message: not reviewed |
| `cli/commands/security.ts:78` | `if (!early.ok && !/^The value /.test(early.reason)) { console.error('🛑 ${early.reason}'); process.exitCode = 1; return; }` | passes on another message: not reviewed |
| `cli/commands/security.ts:82` | `if (!verdict.ok) { console.error('🛑 ${verdict.reason}'); process.exitCode = 1; return; }` | passes on another message: not reviewed |
| `cli/commands/security.ts:87` | `console.error('🛑 ${(e as Error).message}');` | passes on another message: not reviewed |
| `cli/commands/security.ts:99` | `console.error('🛑 ${(e as Error).message}');` | passes on another message: not reviewed |
| `cli/commands/security.ts:125` | `try { statuses = store.list(); } catch (e) { console.error('🛑 ${(e as Error).message}'); process.exitCode = 1; return; }` | passes on another message: not reviewed |
| `cli/commands/security.ts:173` | `console.error("🛑 'purix secret migrate' needs a person at a terminal, because it changes which key Purix sends to your model provider. Nothing was cha` | has next step (pattern match) |
| `cli/commands/security.ts:184` | `console.error('🛑 ${(e as Error).message}');` | passes on another message: not reviewed |
| `cli/commands/security.ts:206` | `for (const f of result.failed) { console.error('🛑 ${f.name}: ${f.reason}'); process.exitCode = 1; }` | passes on another message: not reviewed |
| `cli/commands/start.ts:38` | `err: (l: string) => console.error(l),` | passes on another message: not reviewed |
| `cli/commands/tools.ts:14` | `console.error('\n🛑 ${f.message}');` | passes on another message: not reviewed |
| `cli/commands/tools.ts:15` | `if (f.hint) console.error('   ${f.hint}');` | not fixed, not reviewed in detail |
| `cli/commands/tools.ts:48` | `console.error('\n🛑 Unknown group "${opts.group}". Choose one of: ${GROUPS.join(", ")}.');` | has next step (pattern match) |
| `cli/commands/undo.ts:33` | `console.error('\n🛑 No component named "${componentId}". Run \'purix status\' to see the components.');` | has next step (pattern match) |
| `cli/commands/undo.ts:39` | `console.error('\n🛑 ${plan.reason}');` | passes on another message: not reviewed |
| `cli/commands/undo.ts:57` | `console.error('\n🛑 ${err instanceof Error ? err.message : String(err)}');` | passes on another message: not reviewed |
| `cli/commands/undo.ts:107` | `console.error('\n🛑 ${plan.reason}');` | passes on another message: not reviewed |
| `cli/commands/undo.ts:128` | `console.error('\n🛑 ${err instanceof Error ? err.message : String(err)}');` | passes on another message: not reviewed |
| `cli/commands/undo.ts:141` | `console.error('\n🛑 ${result.reason}');` | passes on another message: not reviewed |
| `cli/commands/undo.ts:173` | `console.error('\n🛑 ${err instanceof Error ? err.message : String(err)}');` | passes on another message: not reviewed |
| `cli/commands/waive.ts:34` | `console.error('\n🛑 ${r.reason}');` | passes on another message: not reviewed |
| `cli/commands/waive.ts:63` | `console.error('\n🛑 ${r.reason}');` | passes on another message: not reviewed |
| `cli/json_emit.ts:22` | `if (!checked.success) throw new Error('internal error: the ${schemaName} document does not match its schema: ${checked.error.issues.map((i) => '${i.pa` | passes on another message: not reviewed |
| `cli/override_flags.ts:33` | `if (opts.override !== undefined) throw new Error(LEGACY_OVERRIDE_MESSAGE);` | not fixed, not reviewed in detail |
| `cli/override_flags.ts:43` | `if (reason.trim() === "") throw new Error('${flag} needs a reason in words; an empty reason is not accepted. Nothing was run.');` | not fixed, not reviewed in detail |
