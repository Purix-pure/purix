// src/state/change_set_finish.ts
//
// S5.4 / S5.5 / S5.7: what happens AFTER a change set has committed (every component at its new version): the undo copies, the
// audit records and the lock refresh. One function, used by the landing itself and by recovery after a crash, so a set recovered
// by `purix reconcile` leaves the same trail as one that landed cleanly.
//
// It can be run twice on the same journal without doubling anything: a record that already exists (an undo copy for this set, an
// audit record for this component in this set, the closing audit record) is skipped. Failures never undo the landing: they come
// back as problems, because the files and the manifest are already committed.
import { readAuditChain } from "../security/audit_tamper_evidence.js";
import { readManifest } from "../manifest/store.js";
import { recordLandedChange, recordLandedChangeSet } from "./landed_change.js";
import { UNDO_MAX_FILE_BYTES, readUndoRecord, saveUndoRecord, type UndoFile } from "./undo_store.js";
import { writeChangeSetJournal, type ChangeSetJournal, type ChangeSetJournalStep } from "./change_set_journal.js";

/** The undo record's file list for one journal step: the journal already holds the full "before" text and the "after" hash. */
export function undoFilesOf(step: ChangeSetJournalStep): { files: UndoFile[]; complete: boolean } {
  let complete = true;
  const files: UndoFile[] = [];
  for (const f of step.files) {
    let before = f.before;
    if (before !== null && Buffer.byteLength(before, "utf8") > UNDO_MAX_FILE_BYTES) {
      before = "";
      complete = false;
    }
    files.push({ path: f.path, before, after_sha256: f.after_sha256 });
  }
  return { files, complete };
}

/** What the audit chain already holds for one set: the components with a step record, and whether the closing record is there. */
function recordedInChain(changeSetId: string): { components: Set<string>; closed: boolean } {
  const components = new Set<string>();
  let closed = false;
  for (const row of readAuditChain().rows) {
    if (!row.payload.includes(changeSetId)) continue;
    try {
      const p = JSON.parse(row.payload) as Record<string, unknown>;
      if (p["change_set_id"] !== changeSetId) continue;
      if (p["event"] === "component_change" && typeof p["component_id"] === "string") components.add(p["component_id"]);
      if (p["event"] === "change_set_landed") closed = true;
    } catch {
      // A payload that is not JSON is not ours.
    }
  }
  return { components, closed };
}

export function finishChangeSet(journal: ChangeSetJournal, baseDir: string, opts: { skipExisting: boolean }): { problems: string[] } {
  const problems: string[] = [];
  const id = journal.change_set_id;

  for (const step of journal.steps) {
    // A create or adopt step keeps no undo copy. What undo of a created component should do is the founder's open question (D11), and a
    // copy saved here would make `purix undo <that component>` delete the files it made. So nothing is saved until that is decided.
    // An untrack (R6-N1b) removed a row and touched no file, so it has nothing to keep either.
    if (step.kind === "create" || step.kind === "adopt" || step.kind === "untrack") continue;
    try {
      const existing = opts.skipExisting ? readUndoRecord(step.component_id, step.new_version, baseDir) : null;
      if (existing?.change_set_id === id) continue;
      const { files, complete } = undoFilesOf(step);
      if (files.length > 0) {
        saveUndoRecord(
          { component_id: step.component_id, version: step.new_version, operation: step.operation, verification_status_before: step.verification_status_before, contract_changed: step.contract_changed, complete, files, change_set_id: id },
          baseDir
        );
      }
    } catch (err) {
      problems.push(`could not keep the previous files of "${step.component_id}" for "purix undo": ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (journal.phase === "recorded") return { problems };
  const already = opts.skipExisting ? recordedInChain(id) : { components: new Set<string>(), closed: false };
  journal.steps.forEach((step, i) => {
    if (already.components.has(step.component_id)) return;
    const entry = readManifest(step.component_id);
    const recorded = recordLandedChange(
      {
        kind: step.kind,
        component_id: step.component_id,
        version: step.new_version,
        sync_hash: entry?.last_synced_hash ?? null,
        operation: step.operation,
        source: step.source,
        change_set_id: id,
        step: i + 1,
        steps: journal.steps.length,
      },
      baseDir
    );
    problems.push(...recorded.problems);
  });
  if (!already.closed) problems.push(...recordLandedChangeSet({ change_set_id: id, components: journal.steps.map((s) => s.component_id) }).problems);

  try {
    writeChangeSetJournal({ ...journal, phase: "recorded" }, baseDir);
  } catch (err) {
    problems.push(`could not mark the journal as recorded: ${err instanceof Error ? err.message : String(err)}`);
  }
  return { problems };
}
