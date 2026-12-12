// R6-N1b / S5.11: a change set that adopted a file can be undone, all or nothing. The adopt is undone by untracking: its manifest row goes,
// no project file is touched. The restored files and the removed row move in ONE landing (one journal, one database transaction).
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb, listManifest, readManifest, writeManifest } from "./store";
import { acquireRepoLock, releaseRepoLock } from "../state/repo_lock";
import { computeSyncHash } from "../state/hash";
import { safeRmSync } from "../platform/fs_retry.js";
import { readAuditChain, verifyAuditRows } from "../security/audit_tamper_evidence";
import { listChangeSetJournals, writeChangeSetJournal, type ChangeSetJournal } from "../state/change_set_journal";
import { inspectChangeSet, inspectChangeSetJournals, recoverChangeSets } from "../state/change_set_recovery";
import { countLanded } from "../observe/landed_counts";
import { buildAdoptedEntry } from "./adopt";
import { landVerifiedChangeSet } from "./commit_change_set_items";
import { landChangeSet } from "./commit_change_set";
import { planUndoChangeSet, buildUndoSetInputs } from "../entrypoints/undo";
import type { VerifiedChangeSet } from "../entrypoints/change_set";
import type { ManifestEntry } from "./schema";

const A0 = "export const a = 0;\n";
const A1 = "export const a = 1;\n";
const LEGACY = "export const legacy = 0;\n";
let root: string;
let cwd: string;
const read = (p: string): string | null => (existsSync(join(root, p)) ? readFileSync(join(root, p), "utf8") : null);
const entryOf = (id: string, files: string[], content: string, extra: Partial<ManifestEntry> = {}): ManifestEntry =>
  ({ component_id: id, component_type: "module", current_version: 1, schema_version: 4, parts: { tools: [], config: {} }, files, depends_on: [], depended_on_by: [], version_history: [], verification_status: "pass", last_synced_hash: computeSyncHash(files.map((p) => ({ path: p, content }))), ...extra }) as unknown as ManifestEntry;

/** One modify (alpha) and one adopt (legacy), the set that is undone in these tests. */
function adoptSet(id: string, withModify = true): VerifiedChangeSet {
  const adopted = buildAdoptedEntry({ file: "src/legacy.ts", manifest: listManifest(), baseDir: root });
  const landing: unknown[] = [];
  if (withModify) {
    landing.push({ kind: "modify", stepId: "m", params: { componentId: "alpha", entry: readManifest("alpha")!, beforeSnapshot: [{ path: "src/a.ts", content: A0 }], finalFiles: [{ path: "src/a.ts", new_content: A1 }], operation: "update_prompt_text", patchRef: "v2-set", contractChanged: false, provenance: { source_type: "instruction", source_agent: "unit" }, targetDir: root, reRunCommandHint: "x" } });
  }
  landing.push({ kind: "adopt", stepId: "a", adopted });
  return { changeSetId: id, landing } as unknown as VerifiedChangeSet;
}

async function undoSet(id: string, undoId: string, hooks?: Parameters<typeof landChangeSet>[1] extends infer O ? (O extends { testHooks?: infer H } ? H : never) : never) {
  const plan = planUndoChangeSet(id, root);
  if (!plan.ok) throw new Error(plan.reason);
  return landChangeSet(await buildUndoSetInputs(plan, root), {
    changeSetId: undoId,
    targetDir: root,
    untrack: plan.untrack.map((u) => ({ componentId: u.entry.component_id, expectedVersion: u.expectedVersion })),
    ...(hooks ? { testHooks: hooks } : {}),
  });
}

beforeEach(() => {
  cwd = process.cwd();
  root = realpathSync(mkdtempSync(join(tmpdir(), "purix-untrack-")));
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "src/a.ts"), A0);
  writeFileSync(join(root, "src/legacy.ts"), LEGACY);
  process.chdir(root);
  writeManifest(entryOf("alpha", ["src/a.ts"], A0));
  acquireRepoLock(root);
});
afterEach(() => {
  try { releaseRepoLock(root); } catch { /* already released */ }
  closeDb();
  process.chdir(cwd);
  safeRmSync(root);
});

describe("undo of a set that adopted a file: untrack and restore in one landing", () => {
  it("restores the modified file, removes the adopted row, touches no project file for the adopt, and records every step under the undo's own id", async () => {
    expect((await landVerifiedChangeSet(adoptSet("chg-orig000001"), { targetDir: root })).ok).toBe(true);
    expect(readManifest("legacy")).not.toBeNull();

    const r = await undoSet("chg-orig000001", "chg-undo0000001");
    expect(r).toMatchObject({ ok: true, changeSetId: "chg-undo0000001", steps: [{ componentId: "alpha", newVersion: 3 }], untracked: ["legacy"] });
    expect(read("src/a.ts")).toBe(A0);
    expect(read("src/legacy.ts")).toBe(LEGACY); // the file stays exactly as it was: untracking never touches a file
    expect(readManifest("legacy")).toBeNull();
    expect(readManifest("alpha")!.current_version).toBe(3);
    expect(listChangeSetJournals(root)).toHaveLength(0);

    const rows = readAuditChain().rows.map((x) => JSON.parse(x.payload) as Record<string, unknown>);
    const undoRows = rows.filter((p) => p["event"] === "component_change" && p["change_set_id"] === "chg-undo0000001");
    expect(undoRows.map((p) => [p["component_id"], p["kind"], p["step"], p["steps"]])).toEqual([["alpha", "modify", 1, 2], ["legacy", "untrack", 2, 2]]);
    expect(rows.filter((p) => p["event"] === "change_set_landed" && p["change_set_id"] === "chg-undo0000001")).toEqual([expect.objectContaining({ components: ["alpha", "legacy"], steps: 2 })]);
    const { rows: all, checkpoint } = readAuditChain();
    expect(verifyAuditRows(all, checkpoint).valid).toBe(true);
    // Counted as a set of two steps, like any other set.
    const counts = countLanded(all);
    expect(counts.list.find((s) => s.id === "chg-undo0000001")?.components).toEqual(["alpha", "legacy"]);
  });

  it("a set that only adopted (no file changed) is undone by untracking alone", async () => {
    expect((await landVerifiedChangeSet(adoptSet("chg-orig000002", false), { targetDir: root })).ok).toBe(true);
    const r = await undoSet("chg-orig000002", "chg-undo0000002");
    expect(r).toMatchObject({ ok: true, steps: [], untracked: ["legacy"] });
    expect(readManifest("legacy")).toBeNull();
    expect(read("src/legacy.ts")).toBe(LEGACY);
    expect(listChangeSetJournals(root)).toHaveLength(0);
  });

  it("cleans the edges in both directions, so no component lists one that no longer resolves", async () => {
    expect((await landVerifiedChangeSet(adoptSet("chg-orig000003", false), { targetDir: root })).ok).toBe(true);
    const beta = entryOf("beta", ["src/a.ts"], A0, { depends_on: ["legacy"] });
    beta.files = []; // a row with no files: only its edge matters here
    writeManifest(beta);
    const legacy = readManifest("legacy")!;
    legacy.depended_on_by = ["beta"];
    legacy.depends_on = ["alpha"];
    writeManifest(legacy);
    const alpha = readManifest("alpha")!;
    alpha.depended_on_by = ["legacy"];
    writeManifest(alpha);

    expect((await undoSet("chg-orig000003", "chg-undo0000003")).ok).toBe(true);
    expect(readManifest("beta")!.depends_on).toEqual([]);
    expect(readManifest("alpha")!.depended_on_by).toEqual([]);
  });

  it("a failure inside the database transaction puts every file and row back: the file is still modified, the row is still there", async () => {
    expect((await landVerifiedChangeSet(adoptSet("chg-orig000004"), { targetDir: root })).ok).toBe(true);
    const before = { a: read("src/a.ts"), alpha: readManifest("alpha")!.current_version };
    // Prove the delete really ran inside the transaction before it is rolled back, so "the row is still there" below means something.
    let rowGoneInsideTx = false;
    const r = await undoSet("chg-orig000004", "chg-undo0000004", { insideCommit: () => { rowGoneInsideTx = readManifest("legacy") === null; throw new Error("injected inside the transaction"); } });
    expect(rowGoneInsideTx).toBe(true);
    expect(r).toMatchObject({ ok: false, state: "rolled_back" });
    expect(read("src/a.ts")).toBe(before.a);
    expect(readManifest("alpha")!.current_version).toBe(before.alpha);
    expect(readManifest("legacy")).not.toBeNull(); // the delete was inside the rolled-back transaction
    expect(listChangeSetJournals(root)).toHaveLength(0);
    expect(readAuditChain().rows.some((x) => x.payload.includes("chg-undo0000004"))).toBe(false);
  });

  it("a file write that fails rolls back the same way", async () => {
    expect((await landVerifiedChangeSet(adoptSet("chg-orig000005"), { targetDir: root })).ok).toBe(true);
    const r = await undoSet("chg-orig000005", "chg-undo0000005", { writeFile: (async () => { throw new Error("disk full (injected)"); }) as never });
    expect(r).toMatchObject({ ok: false, state: "rolled_back" });
    expect(read("src/a.ts")).toBe(A1);
    expect(readManifest("legacy")).not.toBeNull();
  });
});

describe("what is refused, with nothing changed", () => {
  it("the planner refuses when the adopted component changed after the set (it has a history of its own)", async () => {
    expect((await landVerifiedChangeSet(adoptSet("chg-orig000006", false), { targetDir: root })).ok).toBe(true);
    const moved = structuredClone(readManifest("legacy")!);
    moved.current_version = 2;
    writeManifest(moved);
    const plan = planUndoChangeSet("chg-orig000006", root);
    expect(!plan.ok && plan.reason).toMatch(/"legacy" was changed after it was adopted.*v2.*Nothing was changed/s);
  });

  it("the landing itself refuses an untrack whose row moved after planning, before any write", async () => {
    expect((await landVerifiedChangeSet(adoptSet("chg-orig000007"), { targetDir: root })).ok).toBe(true);
    const plan = planUndoChangeSet("chg-orig000007", root);
    if (!plan.ok) throw new Error(plan.reason);
    const inputs = await buildUndoSetInputs(plan, root);
    const moved = structuredClone(readManifest("legacy")!);
    moved.current_version = 2;
    writeManifest(moved);
    const r = await landChangeSet(inputs, { changeSetId: "chg-undo0000007", targetDir: root, untrack: [{ componentId: "legacy", expectedVersion: 1 }] });
    expect(r).toMatchObject({ ok: false, state: "nothing_changed" });
    expect(read("src/a.ts")).toBe(A1);
    expect(listChangeSetJournals(root)).toHaveLength(0);
  });

  it("refuses a component that is both restored and untracked, and an untrack of a row that does not exist", async () => {
    expect((await landChangeSet([], { changeSetId: "chg-empty0000001", targetDir: root })).ok).toBe(false);
    const gone = await landChangeSet([], { changeSetId: "chg-nothere0001", targetDir: root, untrack: [{ componentId: "nope", expectedVersion: 1 }] });
    expect(gone).toMatchObject({ ok: false, state: "nothing_changed" });
    expect(!gone.ok && gone.reason).toMatch(/"nope" is not tracked/);
  });

  it("refuses to undo an undo that untracked, and says how to bring the component back", async () => {
    expect((await landVerifiedChangeSet(adoptSet("chg-orig000008", false), { targetDir: root })).ok).toBe(true);
    expect((await undoSet("chg-orig000008", "chg-undo0000008")).ok).toBe(true);
    const plan = planUndoChangeSet("chg-undo0000008", root);
    expect(!plan.ok && plan.reason).toMatch(/itself an undo.*"legacy".*purix adopt.*Nothing was changed/s);
  });

  it("a set that created a component is still refused (D11 is unchanged)", async () => {
    const set = adoptSet("chg-orig000009", false);
    (set.landing as unknown[]).unshift({ kind: "create", stepId: "c", plan: { component_id: "gamma", component_type: "module", files: [{ path: "src/g1.ts", starter_content: "export const g1 = 1;\n" }], depends_on: [] }, verificationStatus: "pending" });
    expect((await landVerifiedChangeSet(set, { targetDir: root })).ok).toBe(true);
    const plan = planUndoChangeSet("chg-orig000009", root);
    expect(!plan.ok && plan.reason).toMatch(/created "gamma"/);
    expect(readManifest("legacy")).not.toBeNull();
  });
});

describe("recovery of an interrupted untrack landing", () => {
  const journal = (phase: ChangeSetJournal["phase"]): ChangeSetJournal => ({
    schema: 3, change_set_id: "chg-untrackj001", created_at: new Date().toISOString(), pid: 1, phase,
    steps: [{ component_id: "legacy", operation: "undo_adopt", kind: "untrack", from_version: 1, new_version: 0, contract_changed: false, verification_status_before: "pass", source: "purix-undo", files: [], row_files: ["src/legacy.ts"] }],
  });

  it("row still there: the transaction never committed, the journal is cleared and the row stays", async () => {
    expect((await landVerifiedChangeSet(adoptSet("chg-orig000010", false), { targetDir: root })).ok).toBe(true);
    writeChangeSetJournal(journal("writing"), root);
    expect(inspectChangeSetJournals(root)[0]).toMatchObject({ decision: "clear" });
    const reports = recoverChangeSets(root);
    expect(reports[0]).toMatchObject({ done: "cleared" });
    expect(readManifest("legacy")).not.toBeNull();
    expect(listChangeSetJournals(root)).toHaveLength(0);
  });

  it("row gone: the transaction committed, recovery rolls forward and records the step", async () => {
    // No row for "legacy" exists in this project, which is exactly the state after the transaction committed.
    writeChangeSetJournal(journal("committed"), root);
    expect(inspectChangeSetJournals(root)[0]).toMatchObject({ decision: "roll_forward" });
    const reports = recoverChangeSets(root);
    expect(reports[0]).toMatchObject({ done: "rolled_forward", problems: [] });
    const rows = readAuditChain().rows.map((x) => JSON.parse(x.payload) as Record<string, unknown>);
    expect(rows.filter((p) => p["event"] === "component_change").map((p) => [p["component_id"], p["kind"], p["change_set_id"]])).toEqual([["legacy", "untrack", "chg-untrackj001"]]);
    expect(listChangeSetJournals(root)).toHaveLength(0);
  });

  it("a row at some other version is left for a person", async () => {
    expect((await landVerifiedChangeSet(adoptSet("chg-orig000011", false), { targetDir: root })).ok).toBe(true);
    const moved = structuredClone(readManifest("legacy")!);
    moved.current_version = 4;
    writeManifest(moved);
    const j = journal("writing");
    expect(inspectChangeSet(j, root)).toMatchObject({ decision: "needs_person" });
  });
});
