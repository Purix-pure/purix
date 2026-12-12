// src/manifest/commit_change_set.ts
//
// S5.4 of the master plan: land a whole change set, or none of it.
//
// INPUT is a list of the per-component landing input that commitVersionedChange takes today (CommitVersionedChangeParams), one per
// component. That type is the contract with the session that builds the front half (plan, validate, apply, verify). It is read
// here and not changed.
//
// THE ORDER, and why (it follows SQLite's atomic commit across several files, sqlite.org/atomiccommit.html):
//   1. refuse what cannot land safely, before anything is written: a stale component version, two steps for one component, two
//      steps that touch one file, a path that leaves the project, a repository lock that is not held;
//   2. write the journal (full copies of the original files, hashes of the new ones) and flush it;
//   3. write every file (applyModificationFiles: each file replaced atomically, a file edited since verification is never
//      overwritten, a failed write is undone in full);
//   4. ONE database transaction moves every component to its new version, refreshes the dependency edges and commits. This is the
//      commit point. If any component moved underneath us, the whole transaction rolls back and the files are put back;
//   5. bookkeeping that cannot undo the landing: the undo copies, the audit records (one per step and one closing record, all
//      carrying the change set id) and the lock file; then the journal is deleted.
// A crash before step 4 leaves every component at its old version and a journal: `purix check` reports it and `purix reconcile`
// puts the files back. A crash after step 4 leaves every component at its new version: reconcile finishes step 5.
//
// This function never prints and never sets process.exitCode: it returns what happened and the caller says it.
import type { writeFile } from "node:fs/promises";
import { applyModificationFiles, rollbackModification, type FileBackup } from "../entrypoints/modify.js";
import { resolveSafePath } from "../gates/path_guard.js";
import { withImmediateTx } from "../platform/sqlite_tx.js";
import { newChangeId, currentChangeId } from "../observe/change_context.js";
import { assertRepoLockHeld } from "../state/repo_lock.js";
import { computeSyncHash } from "../state/hash.js";
import { deleteChangeSetJournal, isSafeChangeSetId, sha256Text, writeChangeSetJournal, type ChangeSetJournal, type ChangeSetJournalStep } from "../state/change_set_journal.js";
import { finishChangeSet } from "../state/change_set_finish.js";
import { recordEvent } from "./events.js";
import { planRefreshEdges } from "./edges.js";
import { commitManifestVersioned, deleteManifestEntry, getDb, listManifest, readManifest, removeDependencyReference, removeDependent, writeManifest } from "./store.js";
import type { CommitVersionedChangeParams } from "./commit_and_cascade.js";
import type { ManifestEntry } from "./schema.js";

export type LandChangeSetResult =
  | {
      ok: true;
      changeSetId: string;
      steps: { componentId: string; newVersion: number }[];
      /** R6-N1b: components taken out of governance by this landing (see `LandChangeSetOptions.untrack`). Absent when there were none. */
      untracked?: string[];
      recordProblems: string[];
    }
  | {
      ok: false;
      changeSetId: string;
      reason: string;
      /**
       * nothing_changed: refused before any file was written. rolled_back: files were written and then put back in full.
       * needs_reconcile: something could not be put back; the journal is kept, and `purix check` and `purix reconcile` finish it.
       */
      state: "nothing_changed" | "rolled_back" | "needs_reconcile";
    };

/**
 * R6-N1b: a component the landing takes out of governance, in the same all-or-nothing landing as the restored files. It is how the undo of
 * an adopt step works: the adopt wrote a manifest row and no file, so undoing it deletes the row and touches no file. `expectedVersion`
 * is the version the row had when the set landed (1); a row at any other version has a history of its own and is never dropped.
 */
export interface UntrackItem {
  componentId: string;
  expectedVersion: number;
}

export interface LandChangeSetOptions {
  /** Default: the id of the change this code runs in, or a fresh one. Must be safe as a file name. */
  changeSetId?: string;
  /** R6-N1b: rows to remove in the same transaction that moves the other components. With these, `inputs` may be empty. */
  untrack?: UntrackItem[];
  targetDir?: string;
  /** Test seams. A production caller passes none of these. */
  testHooks?: {
    /** Replaces the file writer (a test uses it to kill the process, or to fail, after N files). */
    writeFile?: typeof writeFile;
    afterJournal?: () => void;
    /** Runs after every file is written and before the database transaction. */
    beforeCommit?: () => void;
    /** Runs inside the transaction, after every component is updated and before it commits. */
    insideCommit?: () => void;
    /** Runs after the transaction committed, before any bookkeeping. */
    afterCommit?: () => void;
  };
}

class SetConflict extends Error {
  constructor(public componentId: string) {
    super(`"${componentId}" changed underneath this run`);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** The entry as it will be after the commit. Mirrors commitVersionedChange, applied to a copy so a failure leaves the caller's entry alone. */
export function nextEntry(p: CommitVersionedChangeParams): ManifestEntry {
  const next = structuredClone(p.entry);
  const deleted = p.deletedPaths ?? [];
  if (p.newFilePaths && p.newFilePaths.length > 0) next.files = Array.from(new Set([...next.files, ...p.newFilePaths]));
  if (deleted.length > 0) {
    const gone = new Set(deleted);
    next.files = next.files.filter((f) => !gone.has(f));
  }
  const newVersion = p.entry.current_version + 1;
  next.current_version = newVersion;
  next.verification_status = p.verificationStatus ?? "pass";
  next.last_synced_hash = computeSyncHash(p.finalFiles.map((f) => ({ path: f.path, content: f.new_content })));
  next.version_history.push({ version: newVersion, operation: p.operation, patch_ref: p.patchRef, contract_changed: p.contractChanged, timestamp: new Date().toISOString(), provenance: p.provenance });
  return next;
}

export function journalStep(p: CommitVersionedChangeParams): ChangeSetJournalStep {
  const before = new Map(p.beforeSnapshot.map((f) => [f.path, f.content]));
  const deleted = p.deletedPaths ?? [];
  const gone = new Set(deleted);
  const touched: { path: string; before: string | null; after: string | null }[] = [
    ...p.finalFiles.filter((f) => !gone.has(f.path)).map((f) => ({ path: f.path, before: before.get(f.path) ?? null, after: f.new_content as string | null })),
    ...deleted.map((path) => ({ path, before: before.get(path) ?? null, after: null as string | null })),
  ];
  return {
    component_id: p.componentId,
    operation: p.operation,
    kind: p.operation === "diff_ingest" ? "ingest" : "modify",
    from_version: p.entry.current_version,
    new_version: p.entry.current_version + 1,
    contract_changed: p.contractChanged,
    verification_status_before: p.entry.verification_status,
    source: p.provenance.source_agent ?? p.provenance.source_type,
    files: touched
      .filter((f) => f.before !== f.after)
      .map((f) => ({ path: f.path, before: f.before, before_sha256: f.before === null ? null : sha256Text(f.before), after_sha256: f.after === null ? null : sha256Text(f.after) })),
  };
}

/** The journal step of an untrack: the row is at `expectedVersion` before and gone after; no file is listed because none is touched. */
export function untrackJournalStep(u: UntrackItem, row: ManifestEntry): ChangeSetJournalStep {
  return {
    component_id: u.componentId,
    operation: "undo_adopt",
    kind: "untrack",
    from_version: u.expectedVersion,
    new_version: 0,
    contract_changed: false,
    verification_status_before: row.verification_status,
    source: "purix-undo",
    files: [],
    row_files: [...row.files],
  };
}

/** Why this list cannot be landed, or null when it can. Everything here is decided before the first write. */
function refusalFor(inputs: CommitVersionedChangeParams[], targetDir: string, untrack: UntrackItem[] = []): string | null {
  if (inputs.length === 0 && untrack.length === 0) return "A change set with no steps has nothing to land.";
  const untracked = new Set<string>();
  for (const u of untrack) {
    if (untracked.has(u.componentId)) return `Two steps untrack "${u.componentId}". Nothing was written.`;
    untracked.add(u.componentId);
    if (inputs.some((p) => p.componentId === u.componentId)) return `"${u.componentId}" is both restored and untracked in one set. Nothing was written.`;
    const stored = readManifest(u.componentId);
    if (!stored) return `"${u.componentId}" is not tracked (any more), so there is nothing to untrack. Nothing was written.`;
    if (stored.current_version !== u.expectedVersion) return `"${u.componentId}" is at v${stored.current_version} now, not v${u.expectedVersion} where the set left it, so it has a history of its own and will not be untracked. Nothing was written.`;
  }
  const components = new Set<string>();
  const owner = new Map<string, string>();
  for (const p of inputs) {
    if (components.has(p.componentId)) return `Two steps change "${p.componentId}". A change set lands one change per component; merge them into one step.`;
    components.add(p.componentId);
    const paths = [...p.finalFiles.map((f) => f.path), ...(p.deletedPaths ?? [])];
    for (const path of paths) {
      const safe = resolveSafePath(targetDir, path);
      if (!safe.ok) return `${path}: ${safe.reason}. Nothing was written.`;
      const other = owner.get(path);
      if (other !== undefined && other !== p.componentId) return `"${other}" and "${p.componentId}" both change ${path}. A file belongs to one component, so this set cannot land as it is.`;
      owner.set(path, p.componentId);
    }
  }
  for (const p of inputs) {
    const stored = readManifest(p.componentId);
    if (!stored) return `"${p.componentId}" is not tracked (any more). Nothing was written.`;
    if (stored.current_version !== p.entry.current_version) {
      return `"${p.componentId}" is at v${stored.current_version} now, but this set was prepared against v${p.entry.current_version}. Prepare the change again against the current files. Nothing was written.`;
    }
  }
  return null;
}

export async function landChangeSet(inputs: CommitVersionedChangeParams[], options: LandChangeSetOptions = {}): Promise<LandChangeSetResult> {
  const targetDir = options.targetDir ?? inputs[0]?.targetDir ?? process.cwd();
  const hooks = options.testHooks ?? {};
  const changeSetId = options.changeSetId ?? currentChangeId() ?? newChangeId();
  const refuse = (reason: string, state: "nothing_changed" | "rolled_back" | "needs_reconcile" = "nothing_changed"): LandChangeSetResult => ({ ok: false, changeSetId, reason, state });

  if (!isSafeChangeSetId(changeSetId)) return refuse(`"${changeSetId}" cannot be used as a change set id (letters, digits, dot, dash and underscore only).`);
  const untrack = options.untrack ?? [];
  const problem = refusalFor(inputs, targetDir, untrack);
  if (problem) return refuse(problem);
  try {
    assertRepoLockHeld(targetDir);
  } catch (err) {
    return refuse(`${err instanceof Error ? err.message : String(err)} Nothing was written.`);
  }

  // Schema 1 unless an untrack is present: a set with only modify steps writes exactly the journal it always did.
  const journal: ChangeSetJournal = {
    schema: untrack.length > 0 ? 3 : 1,
    change_set_id: changeSetId,
    created_at: new Date().toISOString(),
    pid: process.pid,
    phase: "writing",
    steps: [...inputs.map(journalStep), ...untrack.map((u) => untrackJournalStep(u, readManifest(u.componentId)!))],
  };
  try {
    writeChangeSetJournal(journal, targetDir);
  } catch (err) {
    return refuse(`Could not write the change-set journal, so nothing was written: ${err instanceof Error ? err.message : String(err)}`);
  }
  hooks.afterJournal?.();

  // Every file of every step, written in one pass: each is replaced atomically and checked against what it held when it was verified.
  let backups: FileBackup[] = [];
  try {
    if (inputs.length > 0) backups = await applyModificationFiles(
      inputs.flatMap((p) => [...p.finalFiles, ...(p.deletedPaths ?? []).map((path) => ({ path, new_content: "", delete: true }))]),
      targetDir,
      hooks.writeFile,
      { expectedBefore: inputs.flatMap((p) => p.beforeSnapshot), lockCheck: () => assertRepoLockHeld(targetDir) }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if ((err as { rollbackFailures?: unknown }).rollbackFailures) {
      // Something could not be put back. The journal stays: it is exactly what recovery needs.
      return refuse(`${message} The change-set journal was kept; run \`purix check\` and \`purix reconcile\`.`, "needs_reconcile");
    }
    deleteChangeSetJournal(changeSetId, targetDir);
    recordEvent("apply_rolled_back", { detail: { reason: "file_write_failed", change_set_id: changeSetId, steps: inputs.length, rollback_failed: false } });
    return refuse(`File write failed, rolled back: ${message}`, "rolled_back");
  }
  hooks.beforeCommit?.();

  // The commit point: one transaction for every component. Nothing in it is a file write.
  const next = inputs.map(nextEntry);
  const edgeProblems: string[] = [];
  const db = getDb();
  const commit = (): void => {
    withImmediateTx(db, () => {
      for (const entry of next) {
        if (!commitManifestVersioned(entry, entry.current_version - 1)) throw new SetConflict(entry.component_id);
      }
      // R6-N1b: the rows of untracked components go in the same transaction. Both directions of their edges are cleaned, so no component
      // is left listing one that no longer resolves.
      for (const u of untrack) {
        const row = readManifest(u.componentId);
        if (!row || row.current_version !== u.expectedVersion) throw new SetConflict(u.componentId);
        for (const dep of row.depends_on) removeDependent(dep, u.componentId);
        for (const dependent of row.depended_on_by) removeDependencyReference(dependent, u.componentId);
        deleteManifestEntry(u.componentId);
      }
      // Edges after every row is at its new version, each read fresh, so no step overwrites another step's row. A failure to read a
      // component's imports only leaves its old edges in place; it never stops a change that is otherwise ready.
      for (const entry of next) {
        try {
          withImmediateTx(db, () => {
            const fresh = readManifest(entry.component_id) ?? entry;
            const plan = planRefreshEdges(fresh, listManifest(), targetDir);
            writeManifest(plan.entry);
            for (const n of plan.neighbours) writeManifest(n);
          });
        } catch (err) {
          edgeProblems.push(`could not refresh the dependency edges of "${entry.component_id}": ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      hooks.insideCommit?.();
    });
  };
  let attempt = 0;
  for (;;) {
    attempt++;
    try {
      commit();
      break;
    } catch (err) {
      const busy = /SQLITE_BUSY|database is locked/i.test(String((err as Error)?.message ?? ""));
      if (busy && attempt < 5) {
        await sleep(50 * 2 ** (attempt - 1));
        continue;
      }
      // Not committed, so every component is still at its old version: put the files back.
      try {
        await rollbackModification(backups);
      } catch (rollbackErr) {
        return refuse(`The manifest could not be updated (${err instanceof Error ? err.message : String(err)}) and the files could not all be put back (${rollbackErr instanceof Error ? rollbackErr.message : String(rollbackErr)}). The change-set journal was kept; run \`purix check\` and \`purix reconcile\`.`, "needs_reconcile");
      }
      deleteChangeSetJournal(changeSetId, targetDir);
      const why = err instanceof SetConflict ? `${err.message}. Re-run against the current state.` : `The manifest could not be updated: ${err instanceof Error ? err.message : String(err)}`;
      recordEvent("apply_rolled_back", { detail: { reason: err instanceof SetConflict ? "manifest_conflict" : "manifest_write_failed", change_set_id: changeSetId, steps: inputs.length, rollback_failed: false } });
      return refuse(`Nothing landed. ${why}`, "rolled_back");
    }
  }

  // Landed. From here nothing may undo it.
  hooks.afterCommit?.();
  // The caller's entries now show the new state, as they do after commitVersionedChange.
  inputs.forEach((p, i) => Object.assign(p.entry, next[i]));
  const problems = [...edgeProblems];
  const committed: ChangeSetJournal = { ...journal, phase: "committed" };
  try {
    writeChangeSetJournal(committed, targetDir);
  } catch (err) {
    problems.push(`could not mark the journal as committed: ${err instanceof Error ? err.message : String(err)}`);
  }
  problems.push(...finishChangeSet(committed, targetDir, { skipExisting: false }).problems);
  try {
    deleteChangeSetJournal(changeSetId, targetDir);
  } catch (err) {
    problems.push(`could not remove the change-set journal: ${err instanceof Error ? err.message : String(err)}`);
  }
  return {
    ok: true,
    changeSetId,
    steps: next.map((e) => ({ componentId: e.component_id, newVersion: e.current_version })),
    ...(untrack.length > 0 ? { untracked: untrack.map((u) => u.componentId) } : {}),
    recordProblems: problems,
  };
}
