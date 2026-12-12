// packages/cli/src/cli/commands/undo.ts
//
// `purix undo <component>`: put back the files the LAST landed change to a component replaced (master plan S2.12).
// Planning is in @purix/core/entrypoints/undo; this file shows the diff, asks, and commits through the same writer
// every modify uses, so the undo is itself a recorded, versioned change (and can be undone in turn).
//
// What it does NOT do: it does not re-run the tests. The files it restores are the ones that were in place before the change,
// and the component gets back the verification status it had then, not a new "pass". It says so.
import { addJsonResult } from "../json_result.js";
import type { Command } from "commander";

export interface UndoOptions {
  /** Show what would be restored and stop. */
  dryRun?: boolean;
}

export async function runUndo(componentId: string, options: UndoOptions = {}): Promise<void> {
  const [{ readManifest }, { planUndo, buildUndoCommit }, { readComponentFiles }, { commitVersionedChange, reVerifyCascadeDependents }, { formatChangeSetDiff }, { confirmGated }, { assertAuthorizedToApprove }, { warnRecordProblems }] =
    await Promise.all([
      import("@purix/core/manifest/store"),
      import("@purix/core/entrypoints/undo"),
      import("@purix/core/entrypoints/modify"),
      import("@purix/core/manifest/commit_and_cascade"),
      import("@purix/core/cli-io/diff_format"),
      import("@purix/core/cli-io/gated-confirm"),
      import("@purix/core/security/auth"),
      import("./landed.js"),
    ]);

  const entry = readManifest(componentId);
  if (!entry && (await runUndoChangeSet(componentId, options))) return;
  if (!entry) {
    console.error(`\n🛑 No component named "${componentId}". Run \`purix status\` to see the components.`);
    process.exitCode = 1;
    return;
  }
  const plan = planUndo(entry, process.cwd());
  if (!plan.ok) {
    console.error(`\n🛑 ${plan.reason}`);
    process.exitCode = 1;
    return;
  }

  console.log(`\n  Undo v${plan.record.version} of "${componentId}" (${plan.record.operation}): back to v${plan.record.version - 1}'s files.`);
  console.log(`\n  Diff (current → restored):`);
  console.log(formatChangeSetDiff(plan.files.map((f) => ({ path: f.path, before: f.current, after: f.restore }))));
  console.log(`\n  Not run: tests. The restored files are the ones that were in place before the change, and the component gets back its earlier status (${plan.record.verification_status_before}).`);

  if (options.dryRun) {
    console.log(`\nDry run: nothing written.`);
    return;
  }

  try {
    await assertAuthorizedToApprove();
  } catch (err) {
    console.error(`\n🛑 ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
    return;
  }
  const proceed = await confirmGated(`\nRestore these files now?`, "undo", componentId);
  if (!proceed) {
    console.log("Cancelled: no files touched.");
    return;
  }

  const componentFiles = await readComponentFiles(entry, process.cwd());
  const commit = buildUndoCommit(plan, componentFiles);
  const result = await commitVersionedChange({
    componentId,
    entry,
    beforeSnapshot: commit.beforeSnapshot,
    finalFiles: commit.finalFiles,
    operation: "undo",
    patchRef: `v${entry.current_version + 1}-undo`,
    contractChanged: plan.record.contract_changed,
    provenance: { source_type: "instruction", source_agent: "purix-undo" },
    targetDir: process.cwd(),
    reRunCommandHint: `"purix undo"`,
    newFilePaths: commit.newFilePaths,
    deletedPaths: commit.deletedPaths,
    verificationStatus: plan.record.verification_status_before,
  });
  if (!result.ok) return;
  console.log(`\n✅ "${componentId}" is back to the earlier files, recorded as v${result.newVersion}.`);
  warnRecordProblems(result.recordProblems);
  if (plan.record.contract_changed) reVerifyCascadeDependents(entry, process.cwd());
}

/**
 * S5.7: `purix undo <change set id>` backs out every step of a change set, all or none. A component of that name wins; the id is only
 * tried when there is no such component. Returns true when it handled the argument (done, refused or cancelled).
 */
async function runUndoChangeSet(id: string, options: UndoOptions): Promise<boolean> {
  const [{ planUndoChangeSet, buildUndoSetInputs }, { landChangeSet }, { formatChangeSetDiff }, { confirmGated }, { assertAuthorizedToApprove }, { warnRecordProblems }] = await Promise.all([
    import("@purix/core/entrypoints/undo"),
    import("@purix/core/manifest/commit_change_set"),
    import("@purix/core/cli-io/diff_format"),
    import("@purix/core/cli-io/gated-confirm"),
    import("@purix/core/security/auth"),
    import("./landed.js"),
  ]);
  const plan = planUndoChangeSet(id, process.cwd());
  if (!plan.ok) {
    // Not a change set either: let the caller say "no component named".
    if (/^No change set /.test(plan.reason)) return false;
    console.error(`\n🛑 ${plan.reason}`);
    process.exitCode = 1;
    return true;
  }
  console.log(`\n  Undo change set ${id}: ${plan.steps.length + plan.untrack.length} step(s), backed out in reverse order, all together or not at all.`);
  for (const s of plan.steps) {
    console.log(`\n  "${s.entry.component_id}" (v${s.plan.record.version} → v${s.plan.record.version - 1}'s files). Diff (current → restored):`);
    console.log(formatChangeSetDiff(s.plan.files.map((f) => ({ path: f.path, before: f.current, after: f.restore }))));
  }
  // R6-N1b: an adopt is undone by untracking. The file stays exactly as it is; only Purix's record of it goes.
  for (const u of plan.untrack) {
    console.log(`\n  "${u.entry.component_id}" was adopted by this set: it will be untracked (Purix stops governing ${u.entry.files.join(", ")}). No file is touched.`);
  }
  console.log(`\n  Not run: tests. Each restored component gets back the status it had before the set.`);
  if (options.dryRun) {
    console.log(`\nDry run: nothing written.`);
    return true;
  }
  try {
    await assertAuthorizedToApprove();
  } catch (err) {
    console.error(`\n🛑 ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
    return true;
  }
  if (!(await confirmGated(plan.untrack.length > 0 ? `\nRestore these files and untrack the adopted components now?` : `\nRestore all of these files now?`, "undo", id))) {
    console.log("Cancelled: no files touched.");
    return true;
  }
  const result = await landChangeSet(await buildUndoSetInputs(plan, process.cwd()), {
    targetDir: process.cwd(),
    untrack: plan.untrack.map((u) => ({ componentId: u.entry.component_id, expectedVersion: u.expectedVersion })),
  });
  if (!result.ok) {
    console.error(`\n🛑 ${result.reason}`);
    process.exitCode = 1;
    return true;
  }
  const parts = [...result.steps.map((s) => `"${s.componentId}" v${s.newVersion}`), ...(result.untracked ?? []).map((c) => `"${c}" untracked`)];
  console.log(`\n✅ Change set ${id} is undone: ${parts.join(", ")} (recorded as change set ${result.changeSetId}).`);
  warnRecordProblems(result.recordProblems);
  return true;
}

export function registerUndoCommand(program: Command): void {
  program
    .command("undo <component>")
    .description("Put back the files the last change to a component replaced (shows the diff first)")
    .option("--dry-run", "show what would be restored and stop")
    .addHelpText(
      "after",
      `
Give a change set id (from \`purix receipt\`) instead of a component to back out every step of that set, all together or not at all.
A file the set adopted is undone by untracking it: Purix stops governing it and no file is touched. A set that created a component cannot be undone as a whole yet.
Only the newest change to a component can be undone, and only while its files still hold what that change left. A file edited
since is never overwritten. Undo is recorded as a new version, so it can be undone again. It does not re-run the tests.

Examples:
  $ purix undo totals --dry-run
  $ purix undo totals
`
    )
    .action(async (component: string, opts: UndoOptions) => {
      try {
        await runUndo(component, opts);
      } catch (err) {
        console.error(`\n🛑 ${err instanceof Error ? err.message : String(err)}`);
        process.exitCode = 1;
      }
    });
  for (const cmd of program.commands) if (cmd.name() === "undo") addJsonResult(cmd);
}
