// src/entrypoints/undo.ts
//
// S2.12: put back what the LAST landed change to a component replaced. Pure planning only: this file reads files and the undo
// record and returns what would be written; the command shows the diff, asks, and commits through commitVersionedChange.
//
// WHEN UNDO IS OFFERED (all must hold, otherwise it refuses and says which):
//  1. there is an undo record for the component's current version (older changes are undone one at a time, newest first);
//  2. the record is complete (no file was too large to keep);
//  3. every file the change touched still holds exactly what the change left. A file edited since is never overwritten.
// Delete is deliberately out of scope (a deleted component has no entry to undo against), as the master plan says.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { resolveSafePath } from "../gates/path_guard.js";
import type { ManifestEntry } from "../manifest/schema.js";
import { listUndoRecordsForChangeSet, readLatestUndoRecord, sha256Text, type UndoRecord } from "../state/undo_store.js";
import { readManifest } from "../manifest/store.js";
import { readAuditChain } from "../security/audit_tamper_evidence.js";
import { readComponentFiles } from "./modify.js";
import type { CommitVersionedChangeParams } from "../manifest/commit_and_cascade.js";

export interface UndoFilePlan {
  path: string;
  /** What the file holds now (null: it does not exist now). */
  current: string | null;
  /** What undo puts back (null: undo removes the file, because the change created it). */
  restore: string | null;
}

export type UndoPlan =
  | { ok: true; record: UndoRecord; files: UndoFilePlan[] }
  | { ok: false; reason: string };

function readIfExists(full: string): string | null {
  if (!existsSync(full)) return null;
  return readFileSync(full, "utf8");
}

export function planUndo(entry: ManifestEntry, baseDir: string = process.cwd()): UndoPlan {
  const record = readLatestUndoRecord(entry.component_id, baseDir);
  if (!record) {
    return { ok: false, reason: `There is nothing to undo for "${entry.component_id}": no saved copy of an earlier version exists (changes made before this feature, and components that were only created or adopted, have none).` };
  }
  return planUndoRecord(entry, record, baseDir);
}

/** The checks that every undo shares, for one component and the record of the change being backed out. */
export function planUndoRecord(entry: ManifestEntry, record: UndoRecord, baseDir: string): UndoPlan {
  if (record.version !== entry.current_version) {
    return {
      ok: false,
      reason: `The newest saved copy is for v${record.version}, but "${entry.component_id}" is now at v${entry.current_version}. Only the latest change can be undone, and that one has no saved copy.`,
    };
  }
  if (!record.complete) {
    return { ok: false, reason: `The change that made v${record.version} touched a file too large to keep a copy of, so it can only be partly undone. Nothing was changed.` };
  }
  const files: UndoFilePlan[] = [];
  const moved: string[] = [];
  for (const f of record.files) {
    const safe = resolveSafePath(baseDir, f.path);
    if (!safe.ok) return { ok: false, reason: `${f.path}: ${safe.reason}. Nothing was changed.` };
    const current = readIfExists(join(baseDir, f.path));
    const unchangedSince = f.after_sha256 === null ? current === null : current !== null && sha256Text(current) === f.after_sha256;
    if (!unchangedSince) moved.push(f.path);
    files.push({ path: f.path, current, restore: f.before });
  }
  if (moved.length > 0) {
    return { ok: false, reason: `${moved.join(", ")} ${moved.length === 1 ? "was" : "were"} edited after v${record.version} landed, so undo would overwrite someone's work. Nothing was changed. Restore it by hand, or modify the component again.` };
  }
  return { ok: true, record, files };
}

export interface UndoCommitInput {
  /** Every file of the component after the undo (restored files plus the untouched ones). */
  finalFiles: { path: string; new_content: string }[];
  /** What the component's files hold now: the journal's before snapshot. */
  beforeSnapshot: { path: string; content: string }[];
  /** Files the change created, which undo removes. */
  deletedPaths: string[];
  /** Files the change deleted, which undo brings back (they must be added to the component's file list again). */
  newFilePaths: string[];
}

/** Turns a plan into what commitVersionedChange needs. `componentFiles` is the component's files as they are on disk now. */
export function buildUndoCommit(plan: Extract<UndoPlan, { ok: true }>, componentFiles: { path: string; content: string }[]): UndoCommitInput {
  const byPath = new Map(plan.files.map((f) => [f.path, f]));
  const deletedPaths = plan.files.filter((f) => f.restore === null).map((f) => f.path);
  const newFilePaths = plan.files.filter((f) => f.current === null && f.restore !== null).map((f) => f.path);
  const finalFiles: { path: string; new_content: string }[] = [];
  for (const f of componentFiles) {
    const p = byPath.get(f.path);
    if (p && p.restore === null) continue; // created by the change: removed
    finalFiles.push({ path: f.path, new_content: p && p.restore !== null ? p.restore : f.content });
  }
  for (const path of newFilePaths) {
    if (!finalFiles.some((f) => f.path === path)) finalFiles.push({ path, new_content: byPath.get(path)?.restore ?? "" });
  }
  return { finalFiles, beforeSnapshot: componentFiles.map((f) => ({ path: f.path, content: f.content })), deletedPaths, newFilePaths };
}

// ---- S5.7: undo of a whole change set -------------------------------------------------------------------------------------------
//
// All or nothing, like the landing: every step of the set must be undoable, or nothing is. A step is undoable under the same three
// conditions as a single undo (it is the component's newest change, its copy is complete, no file was edited since). Steps are backed
// out in the reverse of the order they landed in. The steps come from the audit chain's closing record for the set, so a step whose
// undo copy is missing is noticed (and refused) instead of silently skipped.

export interface UndoSetStep {
  entry: ManifestEntry;
  plan: Extract<UndoPlan, { ok: true }>;
}

/** R6-N1b: an adopt step of the set, undone by taking the component out of governance. No project file is touched. */
export interface UndoSetUntrack {
  entry: ManifestEntry;
  /** The version the row had when the set landed (1). The landing refuses if the row has moved. */
  expectedVersion: number;
}

export type UndoSetPlan = { ok: true; changeSetId: string; steps: UndoSetStep[]; untrack: UndoSetUntrack[] } | { ok: false; reason: string };

export function planUndoChangeSet(changeSetId: string, baseDir: string = process.cwd()): UndoSetPlan {
  let components: string[] | null = null;
  // R5-N1 (D11): the kind of each step, from the chain's own per-step records. Old sets have only modify and ingest records.
  const kinds = new Map<string, string>();
  const versions = new Map<string, number>();
  for (const row of readAuditChain().rows) {
    if (!row.payload.includes(changeSetId)) continue;
    try {
      const p = JSON.parse(row.payload) as { event?: string; change_set_id?: string; components?: unknown; component_id?: string; kind?: string; version?: unknown };
      if (p.event === "component_change" && p.change_set_id === changeSetId && typeof p.component_id === "string" && typeof p.kind === "string") {
        kinds.set(p.component_id, p.kind);
        if (typeof p.version === "number") versions.set(p.component_id, p.version);
      }
      if (p.event === "change_set_landed" && p.change_set_id === changeSetId && Array.isArray(p.components)) components = p.components.filter((c): c is string => typeof c === "string");
    } catch {
      // not ours
    }
  }
  if (!components) return { ok: false, reason: `No change set "${changeSetId}" is recorded as landed in this project's audit chain, so there is nothing to undo. Changes that landed on their own are undone with \`purix undo <component>\`.` };
  const created = components.filter((c) => kinds.get(c) === "create");
  if (created.length > 0) {
    return { ok: false, reason: `Change set ${changeSetId} cannot be undone as a whole: it created ${created.map((c) => `"${c}"`).join(", ")}. Whether undoing a set should delete the files a create made is a decision that has not been taken yet, so Purix will not guess, and nothing was changed. The other steps can be undone one component at a time with \`purix undo <component>\`; ${created.length === 1 ? "that component" : "those components"} can be removed with \`purix delete\`.` };
  }
  const untracked = components.filter((c) => kinds.get(c) === "untrack");
  if (untracked.length > 0) {
    return { ok: false, reason: `Change set ${changeSetId} cannot be undone: it was itself an undo that took ${untracked.map((c) => `"${c}"`).join(", ")} out of governance. Bring ${untracked.length === 1 ? "it" : "them"} back with \`purix adopt <file>\`. Nothing was changed.` };
  }
  // R6-N1b: an adopt is undone by untracking. It is allowed only while the component is still exactly as the set left it (version 1, never
  // changed since): a component that has been modified has a history of its own, and dropping it would drop that too.
  const untrack: UndoSetUntrack[] = [];
  for (const id of components.filter((c) => kinds.get(c) === "adopt")) {
    const entry = readManifest(id);
    if (!entry) return { ok: false, reason: `Change set ${changeSetId} cannot be undone as a whole: "${id}" is no longer tracked. Nothing was changed.` };
    const expectedVersion = versions.get(id) ?? 1;
    if (entry.current_version !== expectedVersion) {
      return { ok: false, reason: `Change set ${changeSetId} cannot be undone as a whole: "${id}" was changed after it was adopted (it is at v${entry.current_version}, the set left it at v${expectedVersion}), and untracking it would drop that history. Nothing was changed.` };
    }
    untrack.push({ entry, expectedVersion });
  }
  const records = new Map(listUndoRecordsForChangeSet(changeSetId, baseDir).map((r) => [r.component_id, r]));
  const steps: UndoSetStep[] = [];
  for (const id of [...components].reverse()) {
    if (kinds.get(id) === "adopt") continue; // handled above: untracked, not restored
    const record = records.get(id);
    if (!record) return { ok: false, reason: `Change set ${changeSetId} cannot be undone as a whole: no saved copy exists for "${id}". Nothing was changed.` };
    const entry = readManifest(id);
    if (!entry) return { ok: false, reason: `Change set ${changeSetId} cannot be undone as a whole: "${id}" is no longer tracked. Nothing was changed.` };
    const plan = planUndoRecord(entry, record, baseDir);
    if (!plan.ok) return { ok: false, reason: `Change set ${changeSetId} cannot be undone as a whole, so nothing was changed. "${id}": ${plan.reason}` };
    steps.push({ entry, plan });
  }
  return { ok: true, changeSetId, steps, untrack };
}

/** The per-component landing input for each undo step, in reverse landing order, ready for landChangeSet. */
export async function buildUndoSetInputs(plan: Extract<UndoSetPlan, { ok: true }>, targetDir: string = process.cwd()): Promise<CommitVersionedChangeParams[]> {
  const inputs: CommitVersionedChangeParams[] = [];
  for (const { entry, plan: p } of plan.steps) {
    const c = buildUndoCommit(p, await readComponentFiles(entry, targetDir));
    inputs.push({
      componentId: entry.component_id, entry, beforeSnapshot: c.beforeSnapshot, finalFiles: c.finalFiles, operation: "undo",
      patchRef: `v${entry.current_version + 1}-undo`, contractChanged: p.record.contract_changed,
      provenance: { source_type: "instruction", source_agent: "purix-undo" }, targetDir, reRunCommandHint: `"purix undo"`,
      newFilePaths: c.newFilePaths, deletedPaths: c.deletedPaths, verificationStatus: p.record.verification_status_before,
    });
  }
  return inputs;
}
