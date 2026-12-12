// src/state/change_set_recovery.ts
//
// S5.4: what `purix check` reports and `purix reconcile` does about a change set whose landing was interrupted (a crash, a kill, a
// power cut). The journal (state/change_set_journal.ts) is the evidence; the manifest decides which way to go.
//
//   every component at its OLD version  -> the database transaction never committed: ROLL BACK. Each file that already holds the new
//                                          content gets its original back; a file that was never touched is left alone.
//   every component at its NEW version  -> the transaction committed: ROLL FORWARD. The files are what the change wrote; only the
//                                          bookkeeping (undo copies, audit records) is finished.
//   anything else                       -> a person decides. Examples: a component at a third version, a file holding content that is
//                                          neither the original nor the new text (someone else's edit), a manifest that says "landed"
//                                          while a file still holds the original. Nothing is touched, and the journal stays.
//
// The transaction is atomic, so "some components new and some old" cannot be produced by a crash. If it is seen, something else
// changed the store, and guessing would be worse than asking.
//
// Inspection reads only. Recovery writes, and must be called while the repository lock is held (reconcilePendingOperations checks).
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { atomicWriteFile } from "../platform/atomic_write.js";
import { findUnsafePaths } from "../gates/path_guard.js";
import { readManifest } from "../manifest/store.js";
import { recordEvent } from "../manifest/events.js";
import { deleteChangeSetJournal, listChangeSetJournals, sha256Text, type ChangeSetJournal, type ChangeSetJournalFile } from "./change_set_journal.js";
import { finishChangeSet } from "./change_set_finish.js";

export type SetDecision = "roll_forward" | "roll_back" | "clear" | "needs_person";

export interface SetInspection {
  changeSetId: string;
  decision: SetDecision;
  /** One sentence a person can read: what was found, and what recovery does or why it will not. */
  message: string;
  /** Files that hold the new content although the set never committed: roll back restores them. */
  torn: string[];
  phase: ChangeSetJournal["phase"] | "unreadable";
  createdAt: string | null;
  componentIds: string[];
}

type FileState = "before" | "after" | "foreign";

function readText(full: string): string | null {
  return existsSync(full) ? readFileSync(full, "utf8") : null;
}

function stateOf(f: ChangeSetJournalFile, disk: string | null): FileState {
  if (f.before === null ? disk === null : disk !== null && sha256Text(disk) === f.before_sha256) return "before";
  if (f.after_sha256 === null ? disk === null : disk !== null && sha256Text(disk) === f.after_sha256) return "after";
  return "foreign";
}

export function inspectChangeSet(journal: ChangeSetJournal, baseDir: string): SetInspection {
  const base = { changeSetId: journal.change_set_id, phase: journal.phase, createdAt: journal.created_at, componentIds: journal.steps.map((s) => s.component_id) };
  const where = `Change set ${journal.change_set_id} (${journal.steps.length} step${journal.steps.length === 1 ? "" : "s"})`;

  const versions = journal.steps.map((s) => {
    const stored = readManifest(s.component_id);
    const v = stored?.current_version;
    // A create or adopt has no row before it lands, so "no row" is its OLD state, not a missing component (R5-N1, schema 2).
    const addsRow = s.kind === "create" || s.kind === "adopt";
    if (addsRow && v === undefined) return { step: s, state: "old" as const, v };
    // An untrack (R6-N1b, undo of an adopt) is the other way round: the row is there before the landing and gone after it.
    if (s.kind === "untrack") return { step: s, state: v === undefined ? ("new" as const) : v === s.from_version ? ("old" as const) : ("moved" as const), v };
    return { step: s, state: v === undefined ? ("missing" as const) : v === s.new_version ? ("new" as const) : v === s.from_version ? ("old" as const) : ("moved" as const), v };
  });
  const odd = versions.find((x) => x.state === "missing" || x.state === "moved");
  if (odd) {
    const what = odd.state === "missing" ? "is no longer tracked" : `is at v${odd.v}, neither v${odd.step.from_version} nor v${odd.step.new_version}`;
    return { ...base, decision: "needs_person", torn: [], message: `${where} was interrupted, but "${odd.step.component_id}" ${what}. Purix will not guess; nothing was touched.` };
  }
  const states = new Set(versions.map((x) => x.state));
  if (states.size > 1) {
    return { ...base, decision: "needs_person", torn: [], message: `${where} was interrupted, and some components are at their new version and some at their old one. A crash cannot cause that, so something else changed the store. Nothing was touched.` };
  }

  const disk = journal.steps.flatMap((s) => s.files.map((f) => ({ f, state: stateOf(f, readText(join(baseDir, f.path))) })));
  const afterPaths = disk.filter((d) => d.state === "after").map((d) => d.f.path);
  const foreign = disk.filter((d) => d.state === "foreign").map((d) => d.f.path);
  const unsafe = findUnsafePaths(baseDir, journal.steps.flatMap((s) => s.files.map((f) => f.path)));
  if (unsafe.length > 0) {
    return { ...base, decision: "needs_person", torn: [], message: `${where} lists a path outside the project (${unsafe.map((u: { path: string }) => u.path).join(", ")}). Purix will not write there; nothing was touched.` };
  }

  if (states.has("new")) {
    const reverted = disk.filter((d) => d.state === "before").map((d) => d.f.path);
    if (reverted.length > 0) {
      return { ...base, decision: "needs_person", torn: [], message: `${where}: the manifest says it landed, but ${reverted.join(", ")} still ${reverted.length === 1 ? "holds" : "hold"} the earlier content. Nothing was touched.` };
    }
    return { ...base, decision: "roll_forward", torn: [], message: `${where} had committed; the record of it was not finished. It will be finished, and no file changes.` };
  }

  // Every component is at its old version: the set never committed.
  if (foreign.length > 0) {
    return { ...base, decision: "needs_person", torn: [], message: `${where} never committed, and ${foreign.join(", ")} ${foreign.length === 1 ? "holds" : "hold"} content that is neither the original nor what the set wrote (someone edited ${foreign.length === 1 ? "it" : "them"}). Nothing was touched.` };
  }
  if (afterPaths.length === 0) {
    return { ...base, decision: "clear", torn: [], message: `${where} never wrote a file; the journal will be cleared.` };
  }
  return { ...base, decision: "roll_back", torn: afterPaths, message: `${where} never committed but had written ${afterPaths.length} file${afterPaths.length === 1 ? "" : "s"}. They will be put back to their original content.` };
}

/** Read-only: every journal on disk, judged. An unreadable journal is reported, never skipped. */
export function inspectChangeSetJournals(baseDir: string): SetInspection[] {
  return listChangeSetJournals(baseDir).map((r) =>
    r.kind === "ok"
      ? inspectChangeSet(r.journal, baseDir)
      : { changeSetId: r.id, decision: "needs_person" as const, message: `A change-set journal (${r.id}) cannot be read (${r.error}). It was left in place for a person to look at.`, torn: [], phase: "unreadable" as const, createdAt: null, componentIds: [] }
  );
}

export interface SetRecoveryReport extends SetInspection {
  /** What was actually done. needs_person means nothing was. */
  done: "rolled_forward" | "rolled_back" | "cleared" | "left_for_person";
  problems: string[];
}

/** Writes. Call it while holding the repository lock. */
export function recoverChangeSets(baseDir: string): SetRecoveryReport[] {
  const reports: SetRecoveryReport[] = [];
  for (const read of listChangeSetJournals(baseDir)) {
    if (read.kind !== "ok") {
      reports.push({ ...inspectChangeSetJournals(baseDir).find((i) => i.changeSetId === read.id)!, done: "left_for_person", problems: [] });
      continue;
    }
    const journal = read.journal;
    const inspected = inspectChangeSet(journal, baseDir);
    const problems: string[] = [];
    let done: SetRecoveryReport["done"] = "left_for_person";
    try {
      if (inspected.decision === "roll_forward") {
        problems.push(...finishChangeSet(journal, baseDir, { skipExisting: true }).problems);
        deleteChangeSetJournal(journal.change_set_id, baseDir);
        done = "rolled_forward";
      } else if (inspected.decision === "roll_back") {
        const torn = new Set(inspected.torn);
        for (const s of journal.steps) {
          for (const f of s.files) {
            if (!torn.has(f.path)) continue;
            const full = join(baseDir, f.path);
            if (f.before === null) {
              if (existsSync(full)) unlinkSync(full);
            } else {
              atomicWriteFile(full, f.before);
            }
          }
        }
        deleteChangeSetJournal(journal.change_set_id, baseDir);
        done = "rolled_back";
      } else if (inspected.decision === "clear") {
        deleteChangeSetJournal(journal.change_set_id, baseDir);
        done = "cleared";
      }
    } catch (err) {
      // A failed step leaves the journal where it is, so the next run starts from the same evidence.
      problems.push(`recovery stopped: ${err instanceof Error ? err.message : String(err)}. The journal was kept.`);
      done = "left_for_person";
    }
    if (done !== "left_for_person") recordEvent("reconciliation", { detail: { change_set_id: journal.change_set_id, action: done, steps: journal.steps.length } });
    reports.push({ ...inspected, done, problems });
  }
  return reports;
}
