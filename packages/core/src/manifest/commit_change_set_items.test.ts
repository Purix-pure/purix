// R5-N1 / S5.8: a mixed set (one modify, one create, one adopt) lands completely, fails completely at every write, refuses what cannot
// land before touching anything, and a journal of the OLD schema still recovers.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb, listManifest, readManifest, writeManifest } from "./store";
import { acquireRepoLock, releaseRepoLock } from "../state/repo_lock";
import { computeSyncHash } from "../state/hash";
import { safeRmSync } from "../platform/fs_retry.js";
import { atomicWriteFile } from "../platform/atomic_write.js";
import { readAuditChain, verifyAuditRows } from "../security/audit_tamper_evidence";
import { listChangeSetJournals, sha256Text, writeChangeSetJournal } from "../state/change_set_journal";
import { recoverChangeSets, inspectChangeSetJournals } from "../state/change_set_recovery";
import { readUndoRecord } from "../state/undo_store";
import { buildAdoptedEntry } from "./adopt";
import { landVerifiedChangeSet } from "./commit_change_set_items";
import type { VerifiedChangeSet } from "../entrypoints/change_set";
import type { ManifestEntry } from "./schema";

let root: string;
let cwd: string;
const read = (p: string): string | null => (existsSync(join(root, p)) ? readFileSync(join(root, p), "utf8") : null);
const entryOf = (id: string, files: string[], content: string): ManifestEntry =>
  ({ component_id: id, component_type: "module", current_version: 1, schema_version: 4, parts: { tools: [], config: {} }, files, depends_on: [], depended_on_by: [], version_history: [], verification_status: "pass", last_synced_hash: computeSyncHash(files.map((p) => ({ path: p, content }))) }) as unknown as ManifestEntry;

function mixedSet(over: { createPath?: string; createName?: string; adoptName?: string } = {}): VerifiedChangeSet {
  const adopted = buildAdoptedEntry({ file: "src/legacy.ts", manifest: listManifest(), baseDir: root });
  if (over.adoptName) adopted.entry.component_id = over.adoptName;
  return {
    changeSetId: "chg-unit000001",
    landing: [
      { kind: "modify", stepId: "m", params: { componentId: "alpha", entry: readManifest("alpha")!, beforeSnapshot: [{ path: "src/a.ts", content: "export const a = 0;\n" }], finalFiles: [{ path: "src/a.ts", new_content: "export const a = 1;\n" }], operation: "update_prompt_text", patchRef: "v2-set", contractChanged: false, provenance: { source_type: "instruction", source_agent: "unit" }, targetDir: root, reRunCommandHint: "x" } },
      { kind: "create", stepId: "c", plan: { component_id: over.createName ?? "gamma", component_type: "module", files: [{ path: over.createPath ?? "src/g1.ts", starter_content: "export const g1 = 1;\n" }, { path: "src/g2.ts", starter_content: "export const g2 = 2;\n" }], depends_on: ["alpha"] }, verificationStatus: "pending" },
      { kind: "adopt", stepId: "a", adopted },
    ],
  } as unknown as VerifiedChangeSet;
}
const versions = (): (number | null)[] => ["alpha", "gamma", "legacy"].map((id) => readManifest(id)?.current_version ?? null);

beforeEach(() => {
  cwd = process.cwd();
  root = realpathSync(mkdtempSync(join(tmpdir(), "purix-mixed-")));
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "src/a.ts"), "export const a = 0;\n");
  writeFileSync(join(root, "src/legacy.ts"), "export const legacy = 0;\n");
  process.chdir(root);
  writeManifest(entryOf("alpha", ["src/a.ts"], "export const a = 0;\n"));
  acquireRepoLock(root);
});
afterEach(() => {
  try { releaseRepoLock(root); } catch { /* already released */ }
  closeDb();
  process.chdir(cwd);
  safeRmSync(root);
});

describe("landVerifiedChangeSet: a mixed set lands completely", () => {
  it("writes the modify and the create, adds both rows, touches no file for the adopt, and records every step under the set id", async () => {
    const r = await landVerifiedChangeSet(mixedSet(), { targetDir: root });
    expect(r).toMatchObject({ ok: true, changeSetId: "chg-unit000001", steps: [{ componentId: "alpha", newVersion: 2 }, { componentId: "gamma", newVersion: 1 }, { componentId: "legacy", newVersion: 1 }] });
    expect(read("src/a.ts")).toBe("export const a = 1;\n");
    expect(read("src/g1.ts")).toBe("export const g1 = 1;\n");
    expect(read("src/legacy.ts")).toBe("export const legacy = 0;\n"); // the adopt wrote no project file
    expect(readManifest("gamma")).toMatchObject({ current_version: 1, verification_status: "pending", depends_on: ["alpha"] });
    expect(readManifest("alpha")!.depended_on_by).toContain("gamma"); // the create's depends_on was linked in the same landing
    expect(readManifest("legacy")).toMatchObject({ current_version: 1, files: ["src/legacy.ts"] });
    expect(listChangeSetJournals(root)).toHaveLength(0);

    const rows = readAuditChain().rows.map((x) => JSON.parse(x.payload) as Record<string, unknown>);
    expect(rows.filter((p) => p["event"] === "component_change").map((p) => [p["component_id"], p["kind"], p["change_set_id"], p["step"], p["steps"]])).toEqual([["alpha", "modify", "chg-unit000001", 1, 3], ["gamma", "create", "chg-unit000001", 2, 3], ["legacy", "adopt", "chg-unit000001", 3, 3]]);
    expect(rows.filter((p) => p["event"] === "change_set_landed")).toEqual([expect.objectContaining({ components: ["alpha", "gamma", "legacy"], steps: 3 })]);
    const { rows: all, checkpoint } = readAuditChain();
    expect(verifyAuditRows(all, checkpoint).valid).toBe(true);
    // Only the modify keeps an undo copy: what undo of a created component should do is the founder's open question (D11).
    expect(readUndoRecord("alpha", 2, root)).not.toBeNull();
    expect(readUndoRecord("gamma", 1, root)).toBeNull();
    expect(readUndoRecord("legacy", 1, root)).toBeNull();
  });
});

describe("landVerifiedChangeSet: fails completely at every write", () => {
  for (const n of [1, 2, 3]) {
    it(`the ${n === 1 ? "1st" : n === 2 ? "2nd" : "3rd"} file write fails: every file and row is as it was, and nothing is recorded`, async () => {
      let writes = 0;
      const writer = (async (path: string, data: string) => {
        writes++;
        if (writes === n) throw new Error("disk full (injected)");
        atomicWriteFile(String(path), String(data));
      }) as never;
      const r = await landVerifiedChangeSet(mixedSet(), { targetDir: root, testHooks: { writeFile: writer } });
      expect(r).toMatchObject({ ok: false, state: "rolled_back" });
      expect(read("src/a.ts")).toBe("export const a = 0;\n");
      expect([read("src/g1.ts"), read("src/g2.ts")]).toEqual([null, null]);
      expect(versions()).toEqual([1, null, null]);
      expect(readAuditChain().rows).toHaveLength(0);
      expect(listChangeSetJournals(root)).toHaveLength(0);
    });
  }
  it("a failure inside the database transaction rolls the rows back and puts every file back", async () => {
    const r = await landVerifiedChangeSet(mixedSet(), { targetDir: root, testHooks: { insideCommit: () => { throw new Error("injected inside the transaction"); } } });
    expect(r).toMatchObject({ ok: false, state: "rolled_back" });
    expect(read("src/a.ts")).toBe("export const a = 0;\n");
    expect([read("src/g1.ts"), read("src/g2.ts")]).toEqual([null, null]);
    expect(versions()).toEqual([1, null, null]); // neither the create's row nor the adopt's row survived the rolled-back transaction
    expect(listChangeSetJournals(root)).toHaveLength(0);
  });
});

describe("landVerifiedChangeSet: refuses before it writes anything", () => {
  const untouched = (): void => {
    expect(read("src/a.ts")).toBe("export const a = 0;\n");
    expect(read("src/g2.ts")).toBeNull();
    expect(versions()).toEqual([1, null, null]);
    expect(listChangeSetJournals(root)).toHaveLength(0);
  };
  it("a create that would overwrite an existing file", async () => {
    writeFileSync(join(root, "src/g1.ts"), "// mine\n");
    const r = await landVerifiedChangeSet(mixedSet(), { targetDir: root });
    expect(r).toMatchObject({ ok: false, state: "nothing_changed" });
    expect(!r.ok && r.reason).toContain("src/g1.ts already exists");
    expect(read("src/g1.ts")).toBe("// mine\n");
    untouched();
  });
  it("a create whose name is no longer free", async () => {
    writeManifest(entryOf("gamma", ["src/other.ts"], ""));
    const r = await landVerifiedChangeSet(mixedSet(), { targetDir: root });
    expect(!r.ok && r.reason).toContain('"gamma" is taken');
    expect(read("src/a.ts")).toBe("export const a = 0;\n");
    expect(read("src/g1.ts")).toBeNull();
  });
  it("an adopt whose name is taken, whose file changed since it was prepared, or whose file another component now owns", async () => {
    const set = mixedSet();
    writeManifest(entryOf("legacy", ["src/elsewhere.ts"], ""));
    expect((await landVerifiedChangeSet(set, { targetDir: root }))).toMatchObject({ ok: false, state: "nothing_changed" });
    const set2 = mixedSet({ adoptName: "legacy-2" });
    writeFileSync(join(root, "src/legacy.ts"), "export const legacy = 999;\n");
    const r2 = await landVerifiedChangeSet(set2, { targetDir: root });
    expect(!r2.ok && r2.reason).toContain("changed after the adopt was prepared");
    expect(read("src/a.ts")).toBe("export const a = 0;\n");
    writeFileSync(join(root, "src/legacy.ts"), "export const legacy = 0;\n");
    const set3 = mixedSet({ adoptName: "legacy-3" }); // prepared first; the owner appears between preparing and landing
    writeManifest(entryOf("owner", ["src/legacy.ts"], "export const legacy = 0;\n"));
    const r3 = await landVerifiedChangeSet(set3, { targetDir: root });
    expect(!r3.ok && r3.reason).toContain('already belongs to "owner"');
    expect(listChangeSetJournals(root)).toHaveLength(0);
  });
  it("a stale modify, two steps for one component, two steps for one file, and a path that leaves the project", async () => {
    const stale = mixedSet();
    writeManifest({ ...readManifest("alpha")!, current_version: 5 });
    expect((await landVerifiedChangeSet(stale, { targetDir: root }))).toMatchObject({ ok: false, state: "nothing_changed" });
    writeManifest({ ...readManifest("alpha")!, current_version: 1 });
    const dup = mixedSet({ createName: "alpha" });
    expect((await landVerifiedChangeSet(dup, { targetDir: root })).ok).toBe(false);
    const clash = mixedSet({ createPath: "src/a.ts" });
    const r = await landVerifiedChangeSet(clash, { targetDir: root });
    expect(!r.ok && r.reason).toContain("both change src/a.ts");
    // A name of its own: the folder above the project is the shared temp folder, and a plain "escape.ts" left there by any earlier or parallel run
    // would make this fail although nothing wrote it now.
    const escapeName = `escape-${process.pid}-${Date.now()}.ts`;
    const out = await landVerifiedChangeSet(mixedSet({ createPath: `../${escapeName}` }), { targetDir: root });
    expect(out.ok).toBe(false);
    expect(existsSync(join(root, "..", escapeName))).toBe(false);
    expect(read("src/a.ts")).toBe("export const a = 0;\n");
  });
  it("no change set to land, and no repository lock", async () => {
    expect((await landVerifiedChangeSet({ changeSetId: "chg-x", landing: [] } as unknown as VerifiedChangeSet, { targetDir: root })).ok).toBe(false);
    releaseRepoLock(root);
    const r = await landVerifiedChangeSet(mixedSet(), { targetDir: root });
    expect(r).toMatchObject({ ok: false, state: "nothing_changed" });
    expect(read("src/a.ts")).toBe("export const a = 0;\n");
  });
});

describe("a journal of the OLD schema (1) still reads and recovers", () => {
  it("rolls back a schema 1 journal whose set never committed", () => {
    writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n"); // the interrupted set had written this
    writeChangeSetJournal({ schema: 1, change_set_id: "chg-old000001", created_at: new Date().toISOString(), pid: 1, phase: "writing", steps: [{ component_id: "alpha", operation: "update_prompt_text", kind: "modify", from_version: 1, new_version: 2, contract_changed: false, verification_status_before: "pass", source: null, files: [{ path: "src/a.ts", before: "export const a = 0;\n", before_sha256: sha256Text("export const a = 0;\n"), after_sha256: sha256Text("export const a = 1;\n") }] }] }, root);
    expect(inspectChangeSetJournals(root)).toMatchObject([{ changeSetId: "chg-old000001", decision: "roll_back" }]);
    expect(recoverChangeSets(root)).toMatchObject([{ done: "rolled_back" }]);
    expect(read("src/a.ts")).toBe("export const a = 0;\n");
  });
  it("a schema 1 journal that claims a create step is corrupt, not guessed at", () => {
    writeChangeSetJournal({ schema: 1 as const, change_set_id: "chg-old000002", created_at: "", pid: 1, phase: "writing", steps: [{ component_id: "x", operation: "create", kind: "create", from_version: 0, new_version: 1, contract_changed: false, verification_status_before: "pending", source: null, files: [] }] }, root);
    expect(inspectChangeSetJournals(root)).toMatchObject([{ decision: "needs_person", phase: "unreadable" }]);
  });
});
