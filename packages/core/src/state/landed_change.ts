// src/state/landed_change.ts
//
// The one place a landed change (create, modify, ingest, adopt, delete) reaches the tamper-evident audit chain and
// the committed lock. Before this, the chain recorded only tool installs, drift events and the model baseline, so
// the claim "every change leaves a hash-chained record" was not true: a modify or a delete left no chain record.
//
// Payload rule: identifiers and hashes only. Never file contents, never prompts, never diffs.
// Failure rule: the change has already landed, so a failure here must not undo it. It is returned, and the caller
// tells the person ("the change landed but could not be recorded in the audit chain"), instead of being swallowed.
import { appendAuditRecord } from "../security/audit_tamper_evidence.js";
import { readStoreSnapshot } from "../manifest/store.js";
import { refreshLockIfPresent } from "./governed_lock.js";
import { recordEvent } from "../manifest/events.js";
import { LEDGER_SCHEMA_VERSION } from "../observe/ledger_version.js";
import { COVERED_FILES_FIELD, fingerprintFiles, projectStateFromDisk } from "./fresh.js";

/** "untrack" (R6-N1b): an adopted component taken out of governance by the undo of a change set. No project file is touched. */
export type LandedChangeKind = "create" | "modify" | "ingest" | "adopt" | "untrack" | "delete" | "accept_drift";

export interface LandedChange {
  kind: LandedChangeKind;
  component_id: string;
  version?: number;
  /** Hash of the governed files after the change (null after a delete). */
  sync_hash?: string | null;
  /** The operation name, for example update_prompt_text or diff_ingest. */
  operation?: string;
  /** Who produced the change: an agent id, "human", or null when unknown. */
  source?: string | null;
  /** S5.5: the change set this change landed in. Absent for a change that landed on its own (older records never have it). */
  change_set_id?: string;
  /** S5.5: this change's place in its set (1-based) and the number of steps in the set. Only with change_set_id. */
  step?: number;
  steps?: number;
  /**
   * C1: which way the change was made: "agent_edit" (the agent's own edit, no Purix model call) or "purix_model" (Purix's own model built it).
   * Optional: a change recorded before this field, and every kind that no model or agent edit made (adopt, delete, undo), has none.
   */
  edit_path?: "agent_edit" | "purix_model";
}

export interface LandedChangeResult {
  audited: boolean;
  /** true: rewritten; false: the project keeps no lock; "failed": it keeps one and it could not be refreshed. */
  lock: boolean | "failed";
  problems: string[];
}

/** Kinds whose landing follows a passing check. An adopt, an untrack, a delete or an accepted drift is not a checked change, so it carries no fingerprint. */
const CHECKED_KINDS: ReadonlySet<LandedChangeKind> = new Set<LandedChangeKind>(["create", "modify", "ingest"]);

/**
 * The receipt's fingerprint field (session C2): what each file of the component holds now that the change has landed. Read from the
 * project on disk, so it is what the check passed on (the landing writes the verified text and nothing else). Never throws: a store or
 * file that cannot be read gives no field, which the freshness test reads as "unknown", never as fresh.
 */
function coveredFilesDetail(change: LandedChange, baseDir: string): Record<string, unknown> {
  if (!CHECKED_KINDS.has(change.kind)) return {};
  try {
    const read = readStoreSnapshot();
    if (read.state !== "ok") return {};
    const entry = read.snapshot.manifest.find((e) => e.component_id === change.component_id);
    if (!entry || !Array.isArray(entry.files)) return {};
    const covered = fingerprintFiles(entry.files, projectStateFromDisk(baseDir));
    return Object.keys(covered).length > 0 ? { [COVERED_FILES_FIELD]: covered } : {};
  } catch {
    return {};
  }
}

export function recordLandedChange(change: LandedChange, baseDir: string = process.cwd()): LandedChangeResult {
  const problems: string[] = [];
  let audited = false;
  try {
    appendAuditRecord({
      event: "component_change",
      kind: change.kind,
      component_id: change.component_id,
      version: change.version ?? null,
      sync_hash: change.sync_hash ?? null,
      operation: change.operation ?? null,
      source: change.source ?? null,
      // Added only for a change that landed inside a set, so every other record keeps exactly the shape it always had.
      ...(change.change_set_id ? { change_set_id: change.change_set_id, step: change.step ?? null, steps: change.steps ?? null } : {}),
      ...(change.edit_path ? { edit_path: change.edit_path } : {}),
    });
    audited = true;
    // The closing line of a change's record in the event stream (carries the change id). Identifiers only, like the chain record.
    recordEvent("change_landed", { component_id: change.component_id, operation: change.operation ?? null, detail: { schema: LEDGER_SCHEMA_VERSION, kind: change.kind, version: change.version ?? null, source: change.source ?? null, ...(change.change_set_id ? { change_set_id: change.change_set_id, step: change.step ?? null, steps: change.steps ?? null } : {}), ...(change.edit_path ? { edit_path: change.edit_path } : {}), ...coveredFilesDetail(change, baseDir) } });
  } catch (err) {
    problems.push(`could not append to the audit chain: ${err instanceof Error ? err.message : String(err)}`);
  }

  let lock: LandedChangeResult["lock"] = false;
  try {
    const read = readStoreSnapshot();
    if (read.state === "ok") lock = refreshLockIfPresent(read.snapshot.manifest, baseDir);
  } catch (err) {
    lock = "failed";
    problems.push(`could not refresh purix.lock.json: ${err instanceof Error ? err.message : String(err)}`);
  }
  return { audited, lock, problems };
}

export interface LandedChangeSet {
  change_set_id: string;
  components: string[];
}

/**
 * S5.5: the one audit record that closes a change set. It names the set and its components, so the chain shows both "this set
 * landed" and, through each step's own `component_change` record, which components it moved. Identifiers only.
 */
export function recordLandedChangeSet(set: LandedChangeSet): { audited: boolean; problems: string[] } {
  try {
    appendAuditRecord({ event: "change_set_landed", change_set_id: set.change_set_id, steps: set.components.length, components: set.components });
    return { audited: true, problems: [] };
  } catch (err) {
    return { audited: false, problems: [`could not append the change set to the audit chain: ${err instanceof Error ? err.message : String(err)}`] };
  }
}
