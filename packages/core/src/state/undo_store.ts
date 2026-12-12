// src/state/undo_store.ts
//
// S1.4 of the master plan: keep the pre-change copy of every file a landed change touched, so a single change can be undone (S2.12).
//
// WHERE: <project>/.purix/undo/<component>/<version>.json, one small file per landed change. Not in the SQLite store: the journal
// row (`pending_operations`) holds the same snapshots but is deleted the moment a change completes, so nothing survives to undo from.
//
// WHAT IS KEPT: only the files the change actually changed, each as { path, before, after_sha256 }. `before` is the full previous
// text (null when the change created the file). `after_sha256` is a hash of what the change wrote (null when it deleted the file),
// so undo can tell "still exactly what the change left" from "someone edited it since" without storing the new text twice.
//
// PRIVACY: a pre-image is a copy of project source, and source can contain a secret the change was about to remove. The folder is
// therefore self-ignoring (`*` in its own .gitignore, the pattern platform/layout.ts uses for .purix/tmp) so it is never committed by
// accident, and it is never sent anywhere. It is local, like the manifest store.
//
// LIMITS (my choices, not measurements; change the constants):
//  - the last UNDO_KEEP_PER_COMPONENT records per component are kept; older ones are removed when a new one is written.
//  - a file whose previous text is larger than UNDO_MAX_FILE_BYTES is not copied; the record is then marked complete:false and
//    undo refuses it ("not all files could be kept"), instead of restoring a partial change.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { atomicWriteFile, createFileExclusive } from "../platform/atomic_write.js";
import { purixDir } from "../platform/layout.js";

export const UNDO_KEEP_PER_COMPONENT = 20;
export const UNDO_MAX_FILE_BYTES = 5 * 1024 * 1024;

export interface UndoFile {
  path: string;
  /** The text before the change; null when the change created this file. Empty string when the text was too large to keep (see complete). */
  before: string | null;
  /** sha256 of the text the change wrote; null when the change deleted the file. */
  after_sha256: string | null;
}

export interface UndoRecord {
  schema: 1;
  component_id: string;
  /** The version the change created. Undo is only offered while this is still the component's current version. */
  version: number;
  operation: string;
  /** The component's verification status before the change, put back by undo instead of claiming a new pass. */
  verification_status_before: "pass" | "fail" | "pending";
  contract_changed: boolean;
  created_at: string;
  /** false when a file was too large to keep, so undo would restore only part of the change and must refuse. */
  complete: boolean;
  files: UndoFile[];
  /** S5.7: the change set this change landed in. Absent for a change that landed on its own and for records made before change sets. */
  change_set_id?: string;
}

export function sha256Text(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** A folder name for a component id: readable, safe on every OS, and unique (the id's own hash is part of it). */
export function undoFolderName(componentId: string): string {
  const readable = componentId.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 48) || "component";
  return `${readable}-${createHash("sha1").update(componentId, "utf8").digest("hex").slice(0, 8)}`;
}

export function undoRoot(baseDir: string): string {
  return join(purixDir(baseDir), "undo");
}

function componentDir(baseDir: string, componentId: string): string {
  return join(undoRoot(baseDir), undoFolderName(componentId));
}

function recordName(version: number): string {
  return `${String(version).padStart(8, "0")}.json`;
}

export interface ChangedFileInput {
  path: string;
  before: string | null;
  after: string | null;
}

/** Builds the record's file list from before/after texts. Files that did not change are left out. */
export function buildUndoFiles(changes: ChangedFileInput[]): { files: UndoFile[]; complete: boolean } {
  const files: UndoFile[] = [];
  let complete = true;
  for (const c of changes) {
    if (c.before === c.after) continue;
    let before = c.before;
    if (before !== null && Buffer.byteLength(before, "utf8") > UNDO_MAX_FILE_BYTES) {
      before = "";
      complete = false;
    }
    files.push({ path: c.path, before, after_sha256: c.after === null ? null : sha256Text(c.after) });
  }
  return { files, complete };
}

export function saveUndoRecord(record: Omit<UndoRecord, "schema" | "created_at">, baseDir: string = process.cwd()): void {
  const dir = componentDir(baseDir, record.component_id);
  mkdirSync(dir, { recursive: true });
  try {
    createFileExclusive(join(undoRoot(baseDir), ".gitignore"), "# Purix undo copies of your source files: local only, never commit.\n*\n");
  } catch {
    // Already there, or a read-only checkout: the record is still written.
  }
  const full: UndoRecord = { schema: 1, created_at: new Date().toISOString(), ...record };
  atomicWriteFile(join(dir, recordName(record.version)), JSON.stringify(full));
  pruneUndoRecords(record.component_id, baseDir);
}

function listRecordFiles(baseDir: string, componentId: string): string[] {
  const dir = componentDir(baseDir, componentId);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((n) => /^\d{8}\.json$/.test(n)).sort();
}

function pruneUndoRecords(componentId: string, baseDir: string): void {
  const names = listRecordFiles(baseDir, componentId);
  const extra = names.length - UNDO_KEEP_PER_COMPONENT;
  for (const n of names.slice(0, Math.max(0, extra))) {
    try {
      rmSync(join(componentDir(baseDir, componentId), n), { force: true });
    } catch {
      // A record that cannot be removed now is removed by the next write.
    }
  }
}

/** The record for one exact version, or null when there is none or it cannot be read as a record. */
export function readUndoRecord(componentId: string, version: number, baseDir: string = process.cwd()): UndoRecord | null {
  try {
    const parsed = JSON.parse(readFileSync(join(componentDir(baseDir, componentId), recordName(version)), "utf8")) as Partial<UndoRecord>;
    if (parsed.schema !== 1 || parsed.component_id !== componentId || typeof parsed.version !== "number" || !Array.isArray(parsed.files)) return null;
    return parsed as UndoRecord;
  } catch {
    return null;
  }
}

/** The record with the highest version, or null. */
export function readLatestUndoRecord(componentId: string, baseDir: string = process.cwd()): UndoRecord | null {
  const names = listRecordFiles(baseDir, componentId);
  for (let i = names.length - 1; i >= 0; i--) {
    const v = Number.parseInt((names[i] ?? "").replace(".json", ""), 10);
    const rec = readUndoRecord(componentId, v, baseDir);
    if (rec) return rec;
  }
  return null;
}

export function deleteUndoRecord(componentId: string, version: number, baseDir: string = process.cwd()): void {
  rmSync(join(componentDir(baseDir, componentId), recordName(version)), { force: true });
}

/**
 * S5.7: every undo record that belongs to one change set, across components. A record counts only when its component's folder holds
 * it under the version it names, which is how they are always written. Records that cannot be read are skipped here and reported
 * by the caller as missing (undo then refuses the whole set).
 */
export function listUndoRecordsForChangeSet(changeSetId: string, baseDir: string = process.cwd()): UndoRecord[] {
  const root = undoRoot(baseDir);
  if (!existsSync(root)) return [];
  const found: UndoRecord[] = [];
  for (const folder of readdirSync(root, { withFileTypes: true })) {
    if (!folder.isDirectory()) continue;
    for (const name of readdirSync(join(root, folder.name))) {
      if (!/^\d{8}\.json$/.test(name)) continue;
      try {
        const rec = JSON.parse(readFileSync(join(root, folder.name, name), "utf8")) as Partial<UndoRecord>;
        if (rec.schema === 1 && rec.change_set_id === changeSetId && typeof rec.component_id === "string" && typeof rec.version === "number" && Array.isArray(rec.files)) found.push(rec as UndoRecord);
      } catch {
        // An unreadable record is not part of any set we can show.
      }
    }
  }
  return found.sort((a, b) => a.created_at.localeCompare(b.created_at) || a.component_id.localeCompare(b.component_id));
}
