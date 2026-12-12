// src/state/change_set_journal.ts
//
// S5.4 of the master plan: the journal of a change set that is being landed.
//
// WHY A FILE AND NOT A pending_operations ROW: `reconcile` treats every pending_operations row on its own (roll one component
// forward or back). A change set must be judged as one unit, so its journal is a separate file that only the change-set
// recovery reads. The design follows SQLite's atomic commit across several files (sqlite.org/atomiccommit.html): the journal
// holding the original content is written and flushed BEFORE the first real file changes; a journal still on disk after a
// crash is "hot" and is used to put things back; deleting the journal is the end of the operation.
//
// WHAT DECIDES "LANDED": the one database transaction that moves every component to its new version (see manifest/commit_change_set.ts).
// Before that transaction every component is at its old version, so recovery rolls the files back. After it every component is at
// its new version, so recovery only finishes the bookkeeping. There is no state in between, because the transaction is atomic.
//
// WHERE: <project>/.purix/changesets/<id>.json. It holds full copies of source files (the pre-images), so the folder ignores
// itself (`*` in its own .gitignore, as .purix/undo does) and nothing in it is ever sent anywhere.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { atomicWriteFile, createFileExclusive } from "../platform/atomic_write.js";
import { purixDir } from "../platform/layout.js";

export type ChangeSetPhase = "writing" | "committed" | "recorded";

export interface ChangeSetJournalFile {
  path: string;
  /** The full text before the change; null when the change creates the file. Kept in full: recovery must be able to put it back. */
  before: string | null;
  /** sha256 of `before` (null when the file is created), so recovery can tell "still the original" without comparing whole texts. */
  before_sha256: string | null;
  /** sha256 of what the change writes; null when the change deletes the file. */
  after_sha256: string | null;
}

export interface ChangeSetJournalStep {
  component_id: string;
  operation: string;
  /**
   * The kind the audit record gets. "create" and "adopt" exist from schema 2 (R5-N1): both start at from_version 0 (no manifest row yet) and
   * land at new_version 1. A create lists the files it made (before null); an adopt lists none (it writes a manifest row and no project file).
   * "untrack" exists from schema 3 (R6-N1b, undo of an adopt): the row is at from_version before and gone after (new_version 0), and no
   * project file is touched.
   */
  kind: "ingest" | "modify" | "create" | "adopt" | "untrack";
  from_version: number;
  new_version: number;
  contract_changed: boolean;
  verification_status_before: "pass" | "fail" | "pending";
  source: string | null;
  /** Only the files whose content actually changes. */
  files: ChangeSetJournalFile[];
  /** Adopt only (schema 2), and untrack (schema 3): the files the manifest row owns. Recorded so a person reading the journal can see what the row was. */
  row_files?: string[];
}

export interface ChangeSetJournal {
  /** 1: modify and ingest steps only (R4-M). 2: adds create and adopt steps (R5-N1). 3: adds untrack steps (R6-N1b). All are read and recovered. */
  schema: 1 | 2 | 3;
  change_set_id: string;
  created_at: string;
  pid: number;
  phase: ChangeSetPhase;
  steps: ChangeSetJournalStep[];
}

export function sha256Text(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function changeSetsRoot(baseDir: string): string {
  return join(purixDir(baseDir), "changesets");
}

/** A change set id as a file name: only characters that are safe on every OS. An id that has others is refused, never rewritten. */
export function isSafeChangeSetId(id: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(id) && !id.includes("..");
}

export function journalPath(baseDir: string, changeSetId: string): string {
  if (!isSafeChangeSetId(changeSetId)) throw new Error(`"${changeSetId}" cannot be used as a change set id (letters, digits, dot, dash and underscore only).`);
  return join(changeSetsRoot(baseDir), `${changeSetId}.json`);
}

/** Written atomically (temp file, flush, rename). Calling it again with the same id replaces the journal: that is how the phase moves. */
export function writeChangeSetJournal(journal: ChangeSetJournal, baseDir: string): void {
  const path = journalPath(baseDir, journal.change_set_id);
  mkdirSync(changeSetsRoot(baseDir), { recursive: true });
  try {
    createFileExclusive(join(changeSetsRoot(baseDir), ".gitignore"), "# Purix change-set journals hold copies of your source files: local only, never commit.\n*\n");
  } catch {
    // Already there, or a read-only checkout: the journal is still written.
  }
  atomicWriteFile(path, JSON.stringify(journal));
}

export type JournalRead = { kind: "ok"; journal: ChangeSetJournal } | { kind: "corrupt"; id: string; error: string };

function parseJournal(id: string, text: string): JournalRead {
  try {
    const j = JSON.parse(text) as Partial<ChangeSetJournal>;
    if ((j.schema !== 1 && j.schema !== 2 && j.schema !== 3) || j.change_set_id !== id || !Array.isArray(j.steps) || typeof j.phase !== "string") {
      return { kind: "corrupt", id, error: "it is not a change-set journal this version understands" };
    }
    for (const s of j.steps) {
      if (typeof s?.component_id !== "string" || typeof s.from_version !== "number" || typeof s.new_version !== "number" || !Array.isArray(s.files)) {
        return { kind: "corrupt", id, error: "a step in it is incomplete" };
      }
      const allowed = j.schema === 1 ? ["ingest", "modify"] : j.schema === 2 ? ["ingest", "modify", "create", "adopt"] : ["ingest", "modify", "create", "adopt", "untrack"];
      if (!allowed.includes(s.kind as string)) return { kind: "corrupt", id, error: `a step has the kind "${String(s.kind)}", which schema ${j.schema} does not have` };
    }
    return { kind: "ok", journal: j as ChangeSetJournal };
  } catch (err) {
    return { kind: "corrupt", id, error: err instanceof Error ? err.message : String(err) };
  }
}

export function readChangeSetJournal(changeSetId: string, baseDir: string): JournalRead | null {
  const path = journalPath(baseDir, changeSetId);
  if (!existsSync(path)) return null;
  try {
    return parseJournal(changeSetId, readFileSync(path, "utf8"));
  } catch (err) {
    return { kind: "corrupt", id: changeSetId, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Every journal still on disk, oldest name first. A journal that cannot be read is listed as corrupt, never skipped. */
export function listChangeSetJournals(baseDir: string): JournalRead[] {
  const root = changeSetsRoot(baseDir);
  if (!existsSync(root)) return [];
  const out: JournalRead[] = [];
  for (const name of readdirSync(root).sort()) {
    if (!name.endsWith(".json")) continue;
    const id = name.slice(0, -".json".length);
    const read = isSafeChangeSetId(id) ? readChangeSetJournal(id, baseDir) : null;
    if (read) out.push(read);
  }
  return out;
}

export function deleteChangeSetJournal(changeSetId: string, baseDir: string): void {
  rmSync(journalPath(baseDir, changeSetId), { force: true });
}
