// src/manifest/commit_and_cascade.ts
//
// Extracted from packages/cli/src/cli/commands/lifecycle.ts to close the
// "Residual lifecycle.ts duplication" item CHANGES.md's duplication-finder
// pass explicitly left open ("the commit + migration-cascade block that
// follows the now-extracted verify/heal/escalate step is still duplicated
// between modify and ingest ... Left alone rather than forcing a rushed
// abstraction over logic this safety-critical late in this pass").
//
// Node 5 (Executor + atomic manifest commit, §7.3/§7.4) really is one
// algorithm in both callers — same createPendingOperation ->
// applyModificationFiles -> mutate entry -> version_history.push ->
// commitManifestWithRetry -> rollback-on-conflict -> completeModification
// sequence, byte-for-byte, differing only in which strings/objects get
// plugged in (operation label, patch_ref shape, provenance, which CLI
// command name shows up in the conflict message). That's parameters, not
// a different algorithm, so it moves here as commitVersionedChange().
//
// The dependent re-verification loop that follows it is *also* identical
// in both callers (same "Re-verifying N dependent(s)" message, same
// pass/fail per-dependent formatting) — that moves here too, as
// reVerifyCascadeDependents().
//
// What does NOT move here: migration staging (buildMigrationPlan +
// stageMigration). `modify` calls both on every contract-changing commit;
// `ingest` — both before and after the duplication-finder pass — never
// has, even though it destructured buildMigrationPlan/stageMigration out
// of loadLifecycleRuntime() in the original code without ever calling
// them (dead code the duplication-finder pass correctly removed when it
// split ingest onto its own lightweight loadIngestRuntime()). Whether
// that's an intentional scope decision (a migration record only makes
// sense for classifier-authored operations, not externally-authored
// diffs) or a real gap (a contract-changing diff should get a migration
// record exactly like a contract-changing instruction-modify does) is a
// product call this extraction does not make unilaterally — folding
// migration staging in here would either silently add a new side effect
// to `ingest` or silently drop one from `modify`, and per the same
// principle the earlier resolveVerification() extraction's own comment
// cites (forcing two genuinely different things into one abstraction
// costs more than the duplication it removes), that decision stays with
// whoever owns the product behavior, made explicitly, not smuggled into a
// dedup pass. Both commands still call buildMigrationPlan/stageMigration
// (modify) or skip it (ingest) exactly as before, immediately after
// calling reVerifyCascadeDependents() below.
import { notTestedMessage } from "../verify/outcome.js";
import { createPendingOperation, completeModification, commitManifestWithRetry, deletePendingOperation, listManifest, writeManifest } from "./store.js";
import { planRefreshEdges } from "./edges.js";
import { applyModificationFiles, rollbackModification } from "../entrypoints/modify.js";
import { assertRepoLockHeld } from "../state/repo_lock.js";
import { computeSyncHash } from "../state/hash.js";
import { baselineFromBefore, getDependents, reVerifyDependents } from "../verify/impact.js";
import { recordLandedChange } from "../state/landed_change.js";
import { recordEvent } from "./events.js";
import { buildUndoFiles, saveUndoRecord } from "../state/undo_store.js";
import type { ManifestEntry, Provenance, VerificationStatus } from "./schema.js";

// S1.6 (R9-X2): one print point per stream. The text and the stream of every call are unchanged (errors on stderr, progress on stdout).
function logLine(message: string): void {
  console.log(message);
}
function errorLine(message: string): void {
  console.error(message);
}

export interface CommitVersionedChangeParams {
  componentId: string;
  entry: ManifestEntry;
  beforeSnapshot: { path: string; content: string }[];
  finalFiles: { path: string; new_content: string }[];
  operation: string;
  patchRef: string;
  contractChanged: boolean;
  provenance: Provenance;
  targetDir: string;
  /** e.g. `"purix modify"` / `"purix ingest"` — only used in the conflict message. */
  reRunCommandHint: string;
  /** ingest-only: new file paths a diff added, merged into entry.files before commit. Omit for modify. */
  newFilePaths?: string[];
  /**
   * ingest-only: files the diff deletes. `finalFiles` holds only the files that REMAIN; `beforeSnapshot` still holds the deleted
   * ones (it is what the change was verified against). They are removed from disk, from `entry.files`, and recorded in the
   * journal's after snapshot as `deleted` so a crash between two writes can be told apart and recovered.
   */
  deletedPaths?: string[];
  /**
   * The verification status the component gets after this commit. Absent: "pass", because modify and ingest only commit a
   * change that was verified. `purix undo` passes the status the component had before the change it reverts, since putting old
   * files back is not a new verification and must not claim one.
   */
  verificationStatus?: VerificationStatus;
  /** C1: how the change was made, written to the audit record and the receipt. Absent for undo: putting old files back was made by neither. */
  editPath?: "agent_edit" | "purix_model";
}

/**
 * R5-N1 / S5.10: what each component's files held BEFORE its latest landed change, in this process. The dependents are re-checked after the
 * change landed, so a baseline built from the project as it is now holds the changed code and would forgive every deterministic breakage
 * (verify/impact_baseline.test.ts shows it). `baselineFromBefore` builds the right one from these contents. Keyed by component and the version
 * the change made, so a later change by a path that does not remember (or a different version) never uses a stale copy: it falls back to the
 * older rule. `content: null` marks a file the change added.
 */
const beforeLanding = new Map<string, { version: number; before: { path: string; content: string | null }[] }>();

export function rememberBeforeForCascade(componentId: string, version: number, before: { path: string; content: string | null }[]): void {
  beforeLanding.set(componentId, { version, before });
}

export type CommitVersionedChangeResult =
  | { ok: true; newVersion: number; recordProblems: string[] }
  | { ok: false }; // caller has nothing further to do — this already printed the error and set process.exitCode

/**
 * Node 5: Executor + atomic manifest commit. Writes files, mutates and
 * commits the manifest entry, rolling back file writes if the commit hits
 * a version conflict. Prints its own error message and sets
 * process.exitCode on failure; callers just check `.ok` and return.
 */
export async function commitVersionedChange(params: CommitVersionedChangeParams): Promise<CommitVersionedChangeResult> {
  const { componentId, entry, beforeSnapshot, finalFiles, operation, patchRef, contractChanged, provenance, targetDir, reRunCommandHint, newFilePaths } = params;
  const deletedPaths = params.deletedPaths ?? [];
  const newVersion = entry.current_version + 1;
  // Captured before the entry is mutated below: the undo copy (S1.4) must say what the component was, not what it becomes.
  const statusBefore = entry.verification_status;

  const pendingId = createPendingOperation({
    component_id: componentId,
    before_snapshot: beforeSnapshot,
    after_snapshot: [
      ...finalFiles.map((f) => ({ path: f.path, content: f.new_content })),
      ...deletedPaths.map((path) => ({ path, content: "", deleted: true })),
    ],
    new_version: newVersion,
    operation,
    contract_changed: contractChanged,
    provenance,
  });

  let backups;
  try {
    // beforeSnapshot is what the files held when this change was verified: a file that holds something else now was edited
    // since (by a person, or another tool) and is never overwritten. The lock check stops a process whose lock expired.
    backups = await applyModificationFiles([...finalFiles, ...deletedPaths.map((path) => ({ path, new_content: "", delete: true }))], targetDir, undefined, {
      expectedBefore: beforeSnapshot,
      lockCheck: () => assertRepoLockHeld(targetDir),
    });
  } catch (err) {
    errorLine(`\n🛑 File write failed, rolled back: ${err instanceof Error ? err.message : String(err)}`);
    // Kept so a change that was started and undone can be counted: the audit chain records only changes that landed.
    recordEvent("apply_rolled_back", { component_id: componentId, operation, detail: { reason: "file_write_failed", rollback_failed: Boolean((err as { rollbackFailures?: unknown }).rollbackFailures) } });
    // Everything was undone (a failed undo carries rollbackFailures and keeps its row for reconcile to find): the row describes
    // a change that never happened, so it must not wait for the next command to be reconciled.
    if (!(err as { rollbackFailures?: unknown }).rollbackFailures) deletePendingOperation(pendingId);
    process.exitCode = 1;
    return { ok: false };
  }

  if (newFilePaths && newFilePaths.length > 0) {
    entry.files = Array.from(new Set([...entry.files, ...newFilePaths]));
  }
  if (deletedPaths.length > 0) {
    const gone = new Set(deletedPaths);
    entry.files = entry.files.filter((f) => !gone.has(f));
  }
  entry.current_version = newVersion;
  entry.verification_status = params.verificationStatus ?? "pass";
  entry.last_synced_hash = computeSyncHash(finalFiles.map((f) => ({ path: f.path, content: f.new_content })));
  entry.version_history.push({
    version: newVersion,
    operation,
    patch_ref: patchRef,
    contract_changed: contractChanged,
    timestamp: new Date().toISOString(),
    provenance,
  });

  // S3.1: the files are on disk now, so read the component's imports and refresh its dependency edges in the same commit. A failure
  // here only leaves the old edges in place; it never stops a change that is otherwise ready to land.
  let edgeNeighbours: ManifestEntry[] = [];
  const edgeProblems: string[] = [];
  try {
    const refreshed = planRefreshEdges(entry, listManifest(), targetDir);
    entry.depends_on = refreshed.entry.depends_on;
    edgeNeighbours = refreshed.neighbours;
  } catch (err) {
    edgeProblems.push(`could not refresh the dependency edges: ${err instanceof Error ? err.message : String(err)}`);
  }

  const committed = await commitManifestWithRetry(entry, newVersion - 1);
  if (!committed) {
    // Real conflict: another process committed a newer version between our
    // State Resolver read and now. Roll back the files we just wrote and
    // hand back to the human rather than clobbering the other write.
    await rollbackModification(backups);
    deletePendingOperation(pendingId);
    recordEvent("apply_rolled_back", { component_id: componentId, operation, detail: { reason: "manifest_conflict", rollback_failed: false } });
    errorLine(
      `\n🛑 Manifest write conflict — "${componentId}" changed underneath this run. Rolled back file writes. Re-run ${reRunCommandHint} against current state.`
    );
    process.exitCode = 1;
    return { ok: false };
  }
  completeModification(entry, pendingId, newVersion);
  for (const n of edgeNeighbours) {
    try {
      writeManifest(n);
    } catch (err) {
      edgeProblems.push(`could not save the dependency edge of "${n.component_id}": ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  // S5.10: what the files held before, for the dependents re-check that the caller runs next.
  rememberBeforeForCascade(componentId, newVersion, [
    ...beforeSnapshot.map((f) => ({ path: f.path, content: f.content as string | null })),
    ...finalFiles.filter((f) => !beforeSnapshot.some((b) => b.path === f.path)).map((f) => ({ path: f.path, content: null as string | null })),
  ]);
  // S1.4: keep what the files held before this change, so `purix undo` can put them back. A failure here never undoes the
  // landed change: it is reported with the other record problems, and undo is simply not offered for this version.
  const undoProblems: string[] = [];
  try {
    const before = new Map(beforeSnapshot.map((f) => [f.path, f.content]));
    const gone = new Set(deletedPaths);
    const changes = [
      ...finalFiles.map((f) => ({ path: f.path, before: before.get(f.path) ?? null, after: f.new_content as string | null })),
      ...deletedPaths.map((path) => ({ path, before: before.get(path) ?? null, after: null as string | null })),
    ].filter((c) => !(c.after !== null && gone.has(c.path)));
    const { files, complete } = buildUndoFiles(changes);
    if (files.length > 0) {
      saveUndoRecord(
        { component_id: componentId, version: newVersion, operation, verification_status_before: statusBefore, contract_changed: contractChanged, complete, files },
        targetDir
      );
    }
  } catch (err) {
    undoProblems.push(`could not keep the previous files for "purix undo": ${err instanceof Error ? err.message : String(err)}`);
  }
  // The change has landed. Put it in the hash-chained audit trail and refresh purix.lock.json if the project keeps one.
  const recorded = recordLandedChange(
    {
      kind: operation === "diff_ingest" ? "ingest" : "modify",
      component_id: componentId,
      version: newVersion,
      sync_hash: entry.last_synced_hash,
      operation,
      source: provenance.source_agent ?? provenance.source_type,
      ...(params.editPath ? { edit_path: params.editPath } : {}),
    },
    targetDir
  );
  return { ok: true, newVersion, recordProblems: [...recorded.problems, ...undoProblems, ...edgeProblems] };
}

/**
 * §6.5: on a contract-changing commit, re-verify every dependent and print
 * a pass/fail line per dependent. Identical logic in both callers; the
 * lead-in message differs slightly (ingest names diff-classify as the
 * reason it's re-verifying), so that part is a parameter rather than
 * hardcoded, to keep both callers' existing output byte-for-byte.
 */
export function reVerifyCascadeDependents(
  entry: ManifestEntry,
  targetDir: string,
  leadInSuffix: string = "...",
  /** What the changed files held before the change (`content: null`: the change added the file). Default: what commitVersionedChange remembered for this version. */
  before?: { path: string; content: string | null }[]
): void {
  const dependents = getDependents(entry);
  if (dependents.length === 0) return;
  logLine(`  Re-verifying ${dependents.length} dependent(s)${leadInSuffix}`);
  const known = before ?? (() => { const r = beforeLanding.get(entry.component_id); return r && r.version === entry.current_version ? r.before : undefined; })();
  // Without the contents from before the change, the older rule stays: it is the only one that is safe then.
  const cascade = reVerifyDependents(dependents, targetDir, known ? { baseline: baselineFromBefore(targetDir, known) } : {});
  for (const c of cascade) {
    // One log call: the note about tests that already failed before the change rides on the dependent's own line (single-point rule R1).
    const forgiven = c.status === "pass" && c.preExistingFailures && c.preExistingFailures.length > 0 ? `\n       already failing before this change, so not counted against it: ${c.preExistingFailures.join(", ")}` : "";
    logLine((c.status === "pass" ? `    ${c.notTested ? "⚠️ " : "✅"} ${c.component_id}${c.notTested ? `  ${notTestedMessage(c.notTested, { searchCut: c.testSearchCut === true })}` : ""}` : c.infrastructure ? `    ⚠️  ${c.component_id}: could not be re-verified (not a failure of the dependent): ${c.reason}` : `    ❌ ${c.component_id}: ${c.reason}`) + forgiven);
  }
}
