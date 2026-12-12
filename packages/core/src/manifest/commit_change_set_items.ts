// src/manifest/commit_change_set_items.ts
//
// R5-N1 / S5.8: land a VERIFIED change set of any mix of steps (modify, create, adopt), all together or not at all. This is the one function
// the front door (session N2) calls through a seam: `landVerifiedChangeSet(set, { targetDir, changeSetId? })`.
//
// THE ORDER IS THE ONE IN commit_change_set.ts, and it does not change:
//   1. refuse what cannot land safely, before anything is written: a stale component version, a name that is no longer free, a create that
//      would overwrite an existing file, an adopt whose file changed or now belongs to another component, two steps for one component,
//      two steps for one file, a path that leaves the project, a repository lock that is not held;
//   2. write the journal (schema 2) and flush it;
//   3. write every file of every create and modify step in one pass (applyModificationFiles: a file that exists and was not expected to is
//      never overwritten; a failed write is undone in full, and undoing removes only files this run created);
//   4. ONE database transaction: modify rows move to their new version, create and adopt rows are inserted at version 1, then every
//      dependency edge is refreshed from fresh reads. This is the commit point. If any row conflicts, the whole transaction rolls back and
//      the files are put back;
//   5. bookkeeping that cannot undo the landing (audit records with the change set id, lock file), then the journal is deleted.
// An adopt step writes a manifest row and NO project file. A create step keeps no undo copy until the founder decides D11 (see
// state/change_set_finish.ts).
//
// This function never prints and never sets process.exitCode. It lands nothing the set did not verify: callers pass `set.landing` as built.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { applyModificationFiles, rollbackModification, type FileBackup } from "../entrypoints/modify.js";
import { buildManifestEntry } from "../entrypoints/scaffold.js";
import type { VerifiedChangeSet } from "../entrypoints/change_set.js";
import { resolveSafePath } from "../gates/path_guard.js";
import { withImmediateTx } from "../platform/sqlite_tx.js";
import { newChangeId, currentChangeId } from "../observe/change_context.js";
import { assertRepoLockHeld } from "../state/repo_lock.js";
import { computeSyncHash } from "../state/hash.js";
import { deleteChangeSetJournal, isSafeChangeSetId, sha256Text, writeChangeSetJournal, type ChangeSetJournal, type ChangeSetJournalStep } from "../state/change_set_journal.js";
import { finishChangeSet } from "../state/change_set_finish.js";
import { recordEvent } from "./events.js";
import { planAdoptEdges, planRefreshEdges } from "./edges.js";
import { CODEBASE_INDEX_COMPONENT_ID } from "./adopt.js";
import { checkComponentLimit } from "../licensing/tier.js";
import { rememberBeforeForCascade } from "./commit_and_cascade.js";
import { commitManifestVersioned, getDb, linkComponents, listManifest, readManifest, writeManifest } from "./store.js";
import { journalStep, nextEntry, type LandChangeSetOptions, type LandChangeSetResult } from "./commit_change_set.js";
import type { ManifestEntry } from "./schema.js";

export interface LandVerifiedOptions {
  targetDir: string;
  /** Default: the set's own id, then the current change's, then a fresh one. */
  changeSetId?: string;
  /** Test seams, the same as landChangeSet's. A production caller passes none. */
  testHooks?: LandChangeSetOptions["testHooks"];
}

class SetConflict extends Error {
  constructor(public componentId: string) {
    super(`"${componentId}" changed underneath this run`);
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const posix = (p: string): string => p.replace(/\\/g, "/");

interface Prepared {
  kind: "modify" | "create" | "adopt";
  componentId: string;
  /** Every path this step writes or removes (for the two-steps-one-file rule). Adopt: the files its row owns, which it does not write. */
  claims: string[];
  writes: { path: string; new_content: string; delete?: boolean }[];
  expectedBefore: { path: string; content: string }[];
  journal: ChangeSetJournalStep;
  next: ManifestEntry;
  /** modify only: the caller's input, so its entry shows the new state afterwards. */
  modifyEntry?: ManifestEntry;
  dependsOn?: string[];
}

function prepare(set: VerifiedChangeSet): Prepared[] {
  return set.landing.map((item): Prepared => {
    if (item.kind === "modify") {
      const p = item.params;
      return {
        kind: "modify",
        componentId: p.componentId,
        claims: [...p.finalFiles.map((f) => f.path), ...(p.deletedPaths ?? [])],
        writes: [...p.finalFiles, ...(p.deletedPaths ?? []).map((path) => ({ path, new_content: "", delete: true as const }))],
        expectedBefore: p.beforeSnapshot,
        journal: journalStep(p),
        next: nextEntry(p),
        modifyEntry: p.entry,
      };
    }
    if (item.kind === "create") {
      const entry = buildManifestEntry(item.plan);
      entry.verification_status = item.verificationStatus;
      return {
        kind: "create",
        componentId: item.plan.component_id,
        claims: item.plan.files.map((f) => f.path),
        writes: item.plan.files.map((f) => ({ path: f.path, new_content: f.starter_content })),
        expectedBefore: [],
        journal: {
          component_id: entry.component_id, operation: "create", kind: "create", from_version: 0, new_version: 1, contract_changed: false,
          verification_status_before: "pending", source: null,
          files: item.plan.files.map((f) => ({ path: f.path, before: null, before_sha256: null, after_sha256: sha256Text(f.starter_content) })),
        },
        next: entry,
        dependsOn: item.plan.depends_on,
      };
    }
    const entry = structuredClone(item.adopted.entry);
    return {
      kind: "adopt",
      componentId: entry.component_id,
      claims: entry.files.map(posix),
      writes: [],
      expectedBefore: [],
      journal: {
        component_id: entry.component_id, operation: "adopt", kind: "adopt", from_version: 0, new_version: 1, contract_changed: false,
        verification_status_before: "pending", source: null, files: [], row_files: [...entry.files],
      },
      next: entry,
    };
  });
}

/** Why this set cannot be landed, or null when it can. Everything here is decided before the first write. */
function refusalFor(items: Prepared[], targetDir: string): string | null {
  if (items.length === 0) return "A change set with no steps has nothing to land.";
  const seen = new Set<string>();
  const owner = new Map<string, string>();
  for (const it of items) {
    if (seen.has(it.componentId)) return `Two steps change "${it.componentId}". A change set lands one change per component; merge them into one step.`;
    seen.add(it.componentId);
    for (const raw of it.claims) {
      const path = posix(raw);
      const safe = resolveSafePath(targetDir, raw);
      if (!safe.ok) return `${raw}: ${safe.reason}. Nothing was written.`;
      const other = owner.get(path);
      if (other !== undefined && other !== it.componentId) return `"${other}" and "${it.componentId}" both change ${path}. A file belongs to one component, so this set cannot land as it is.`;
      owner.set(path, it.componentId);
    }
  }
  const stored = listManifest().filter((e) => e.component_id !== CODEBASE_INDEX_COMPONENT_ID);
  for (const it of items) {
    const row = readManifest(it.componentId);
    if (it.kind === "modify") {
      if (!row) return `"${it.componentId}" is not tracked (any more). Nothing was written.`;
      if (row.current_version !== it.journal.from_version) return `"${it.componentId}" is at v${row.current_version} now, but this set was prepared against v${it.journal.from_version}. Prepare the change again against the current files. Nothing was written.`;
      continue;
    }
    if (row) return `The name "${it.componentId}" is taken now (it is tracked at v${row.current_version}), so this ${it.kind} cannot land. Choose another name and prepare the set again. Nothing was written.`;
    if (it.kind === "create") {
      const exists = it.claims.filter((p) => existsSync(join(targetDir, p)));
      if (exists.length > 0) return `${exists.join(", ")} already ${exists.length === 1 ? "exists" : "exist"}. A create never overwrites a file. Nothing was written.`;
    } else {
      const missing = it.claims.filter((p) => !existsSync(join(targetDir, p)));
      if (missing.length > 0) return `${missing.join(", ")} no longer ${missing.length === 1 ? "exists" : "exist"}, so "${it.componentId}" cannot be adopted. Nothing was written.`;
      const taken = stored.find((e) => (e.files ?? []).some((f) => it.claims.includes(posix(f))));
      if (taken) return `A file of "${it.componentId}" already belongs to "${taken.component_id}" now. Nothing was written.`;
      const now = computeSyncHash(it.claims.map((p) => ({ path: p, content: readFileSync(join(targetDir, p), "utf8") })));
      if (now !== it.next.last_synced_hash) return `${it.claims.join(", ")} changed after the adopt was prepared. Prepare the set again against the current files. Nothing was written.`;
    }
  }
  // A create may not claim a file another step's component owns on disk either: the owner check above only sees steps of this set.
  for (const it of items.filter((i) => i.kind === "create")) {
    const taken = stored.find((e) => (e.files ?? []).some((f) => it.claims.includes(posix(f))));
    if (taken) return `A file of "${it.componentId}" already belongs to "${taken.component_id}". Nothing was written.`;
  }
  return null;
}

export async function landVerifiedChangeSet(set: VerifiedChangeSet, options: LandVerifiedOptions): Promise<LandChangeSetResult> {
  const targetDir = options.targetDir;
  const hooks = options.testHooks ?? {};
  const changeSetId = options.changeSetId ?? set.changeSetId ?? currentChangeId() ?? newChangeId();
  const refuse = (reason: string, state: "nothing_changed" | "rolled_back" | "needs_reconcile" = "nothing_changed"): LandChangeSetResult => ({ ok: false, changeSetId, reason, state });

  if (!isSafeChangeSetId(changeSetId)) return refuse(`"${changeSetId}" cannot be used as a change set id (letters, digits, dot, dash and underscore only).`);
  let items: Prepared[];
  try {
    items = prepare(set);
  } catch (err) {
    return refuse(`The set could not be read for landing: ${err instanceof Error ? err.message : String(err)}. Nothing was written.`);
  }
  const problem = refusalFor(items, targetDir);
  if (problem) return refuse(problem);
  try {
    assertRepoLockHeld(targetDir);
  } catch (err) {
    return refuse(`${err instanceof Error ? err.message : String(err)} Nothing was written.`);
  }

  const journal: ChangeSetJournal = { schema: 2, change_set_id: changeSetId, created_at: new Date().toISOString(), pid: process.pid, phase: "writing", steps: items.map((i) => i.journal) };
  try {
    writeChangeSetJournal(journal, targetDir);
  } catch (err) {
    return refuse(`Could not write the change-set journal, so nothing was written: ${err instanceof Error ? err.message : String(err)}`);
  }
  hooks.afterJournal?.();

  let backups: FileBackup[] = [];
  const writes = items.flatMap((i) => i.writes);
  try {
    if (writes.length > 0) {
      backups = await applyModificationFiles(writes, targetDir, hooks.writeFile, { expectedBefore: items.flatMap((i) => i.expectedBefore), lockCheck: () => assertRepoLockHeld(targetDir) });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if ((err as { rollbackFailures?: unknown }).rollbackFailures) return refuse(`${message} The change-set journal was kept; run \`purix check\` and \`purix reconcile\`.`, "needs_reconcile");
    deleteChangeSetJournal(changeSetId, targetDir);
    recordEvent("apply_rolled_back", { detail: { reason: "file_write_failed", change_set_id: changeSetId, steps: items.length, rollback_failed: false } });
    return refuse(`File write failed, rolled back: ${message}`, "rolled_back");
  }
  hooks.beforeCommit?.();

  const edgeProblems: string[] = [];
  const db = getDb();
  const commit = (): void => {
    withImmediateTx(db, () => {
      for (const it of items) {
        if (it.kind === "modify") {
          if (!commitManifestVersioned(it.next, it.next.current_version - 1)) throw new SetConflict(it.componentId);
        } else {
          if (readManifest(it.componentId)) throw new SetConflict(it.componentId);
          // The same limit check writeManifestWithLimitCheck makes, inline: that function opens its own transaction, which cannot nest in this one.
          checkComponentLimit((db.prepare("SELECT COUNT(*) as count FROM manifest").get() as { count: number }).count);
          writeManifest(it.next);
        }
      }
      // Edges only after every row is in place, each read fresh, so no step overwrites another step's row. A failure only leaves the old
      // edges; it never stops a change that is otherwise ready.
      for (const it of items) {
        try {
          withImmediateTx(db, () => {
            if (it.kind === "create") {
              if ((it.dependsOn ?? []).length > 0) linkComponents(it.componentId, it.dependsOn!);
              return;
            }
            const fresh = readManifest(it.componentId) ?? it.next;
            const plan = it.kind === "adopt" ? planAdoptEdges(fresh, listManifest(), targetDir) : planRefreshEdges(fresh, listManifest(), targetDir);
            writeManifest(plan.entry);
            for (const n of plan.neighbours) writeManifest(n);
          });
        } catch (err) {
          edgeProblems.push(`could not refresh the dependency edges of "${it.componentId}": ${err instanceof Error ? err.message : String(err)}`);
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
      try {
        await rollbackModification(backups);
      } catch (rollbackErr) {
        return refuse(`The manifest could not be updated (${err instanceof Error ? err.message : String(err)}) and the files could not all be put back (${rollbackErr instanceof Error ? rollbackErr.message : String(rollbackErr)}). The change-set journal was kept; run \`purix check\` and \`purix reconcile\`.`, "needs_reconcile");
      }
      deleteChangeSetJournal(changeSetId, targetDir);
      const why = err instanceof SetConflict ? `${err.message}. Re-run against the current state.` : `The manifest could not be updated: ${err instanceof Error ? err.message : String(err)}`;
      recordEvent("apply_rolled_back", { detail: { reason: err instanceof SetConflict ? "manifest_conflict" : "manifest_write_failed", change_set_id: changeSetId, steps: items.length, rollback_failed: false } });
      return refuse(`Nothing landed. ${why}`, "rolled_back");
    }
  }

  // Landed. From here nothing may undo it.
  hooks.afterCommit?.();
  for (const it of items) if (it.modifyEntry) Object.assign(it.modifyEntry, it.next);
  // S5.10: what each modified component's files held before, for the dependents re-check that follows a landing.
  for (const it of items) {
    if (it.kind !== "modify") continue;
    rememberBeforeForCascade(it.componentId, it.next.current_version, [
      ...it.expectedBefore.map((f) => ({ path: f.path, content: f.content as string | null })),
      ...it.writes.filter((w) => w.delete !== true && !it.expectedBefore.some((b) => b.path === w.path)).map((w) => ({ path: w.path, content: null as string | null })),
    ]);
  }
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
  return { ok: true, changeSetId, steps: items.map((i) => ({ componentId: i.componentId, newVersion: i.next.current_version })), recordProblems: problems };
}
