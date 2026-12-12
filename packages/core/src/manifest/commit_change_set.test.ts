// S5.4: a change set lands completely or not at all. Real store, real lock, real files, real audit chain; nothing is stubbed.
//
// "Crash" in these tests is an exception thrown from a test seam: it leaves the journal and the files exactly as a dead process
// would (nothing after the throw runs). The real-process kill is in commit_change_set_kill.test.ts.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, realpathSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { landChangeSet } from "./commit_change_set";
import type { CommitVersionedChangeParams } from "./commit_and_cascade";
import { closeDb, readManifest, writeManifest, commitManifestVersioned } from "./store";
import { acquireRepoLock, releaseRepoLock } from "../state/repo_lock";
import { computeSyncHash } from "../state/hash";
import { safeRmSync } from "../platform/fs_retry.js";
import { readAuditChain } from "../security/audit_tamper_evidence";
import { readLatestUndoRecord } from "../state/undo_store";
import { changeSetsRoot, listChangeSetJournals } from "../state/change_set_journal";
import { inspectChangeSetJournals, recoverChangeSets } from "../state/change_set_recovery";
import { reconcilePendingOperations } from "../state/reconcile";
import { runCheck } from "../entrypoints/check";
import type { ManifestEntry } from "./schema";

const A1_0 = "export const a1 = 0;\n";
const A2_0 = "export const a2 = 0;\n";
const B_0 = "export const b = 0;\n";
const A1_1 = "export const a1 = 1;\n";
const A2_1 = "export const a2 = 1;\n";
const B_1 = "export const b = 1;\n";
const NEW_1 = "export const added = true;\n";

function entryFor(id: string, files: { path: string; content: string }[]): ManifestEntry {
  return {
    component_id: id, component_type: "module", current_version: 1, schema_version: 4,
    parts: { tools: [], config: {} }, files: files.map((f) => f.path), depends_on: [], depended_on_by: [], version_history: [],
    verification_status: "pass", last_synced_hash: computeSyncHash(files),
  } as unknown as ManifestEntry;
}

describe("landChangeSet", () => {
  let root: string;
  let cwd: string;

  const read = (p: string): string | null => (existsSync(join(root, p)) ? readFileSync(join(root, p), "utf8") : null);
  const versions = (): number[] => [readManifest("alpha")!.current_version, readManifest("beta")!.current_version];
  const chain = (): Record<string, unknown>[] => readAuditChain().rows.map((r) => JSON.parse(r.payload) as Record<string, unknown>);
  const journals = (): number => (existsSync(changeSetsRoot(root)) ? readdirSync(changeSetsRoot(root)).filter((n) => n.endsWith(".json")).length : 0);

  /** The two-component set most tests use: alpha changes two files and adds one, beta changes one. */
  const inputs = (): CommitVersionedChangeParams[] => [
    {
      componentId: "alpha", entry: readManifest("alpha")!,
      beforeSnapshot: [{ path: "src/a1.ts", content: A1_0 }, { path: "src/a2.ts", content: A2_0 }],
      finalFiles: [{ path: "src/a1.ts", new_content: A1_1 }, { path: "src/a2.ts", new_content: A2_1 }, { path: "src/added.ts", new_content: NEW_1 }],
      newFilePaths: ["src/added.ts"],
      operation: "update_prompt_text", patchRef: "v2-set", contractChanged: false,
      provenance: { source_type: "instruction", source_agent: "tester" }, targetDir: root, reRunCommandHint: '"purix change"',
    },
    {
      componentId: "beta", entry: readManifest("beta")!,
      beforeSnapshot: [{ path: "src/b.ts", content: B_0 }],
      finalFiles: [{ path: "src/b.ts", new_content: B_1 }],
      operation: "update_prompt_text", patchRef: "v2-set", contractChanged: false,
      provenance: { source_type: "instruction", source_agent: "tester" }, targetDir: root, reRunCommandHint: '"purix change"',
    },
  ];

  const untouched = (): void => {
    expect(read("src/a1.ts")).toBe(A1_0);
    expect(read("src/a2.ts")).toBe(A2_0);
    expect(read("src/b.ts")).toBe(B_0);
    expect(read("src/added.ts")).toBeNull();
    expect(versions()).toEqual([1, 1]);
  };

  beforeEach(() => {
    cwd = process.cwd();
    root = realpathSync(mkdtempSync(join(tmpdir(), "purix-change-set-")));
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src", "a1.ts"), A1_0);
    writeFileSync(join(root, "src", "a2.ts"), A2_0);
    writeFileSync(join(root, "src", "b.ts"), B_0);
    process.chdir(root);
    writeManifest(entryFor("alpha", [{ path: "src/a1.ts", content: A1_0 }, { path: "src/a2.ts", content: A2_0 }]));
    writeManifest(entryFor("beta", [{ path: "src/b.ts", content: B_0 }]));
    acquireRepoLock(root);
  });
  afterEach(() => {
    releaseRepoLock(root);
    closeDb();
    process.chdir(cwd);
    safeRmSync(root);
  });

  describe("a clean landing", () => {
    it("writes every file, moves every component one version, and leaves no journal", async () => {
      const r = await landChangeSet(inputs(), { changeSetId: "chg-clean0001" });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.steps).toEqual([{ componentId: "alpha", newVersion: 2 }, { componentId: "beta", newVersion: 2 }]);
      expect(r.recordProblems).toEqual([]);
      expect([read("src/a1.ts"), read("src/a2.ts"), read("src/b.ts"), read("src/added.ts")]).toEqual([A1_1, A2_1, B_1, NEW_1]);
      expect(versions()).toEqual([2, 2]);
      expect(readManifest("alpha")!.files).toContain("src/added.ts");
      expect(readManifest("alpha")!.last_synced_hash).toBe(computeSyncHash([{ path: "src/a1.ts", content: A1_1 }, { path: "src/a2.ts", content: A2_1 }, { path: "src/added.ts", content: NEW_1 }]));
      expect(journals()).toBe(0);
    });

    it("keeps the caller's entry in step, as commitVersionedChange does", async () => {
      const list = inputs();
      await landChangeSet(list, { changeSetId: "chg-clean0002" });
      expect(list[0]!.entry.current_version).toBe(2);
      expect(list[1]!.entry.version_history.at(-1)?.version).toBe(2);
    });

    it("saves an undo copy per component, each tagged with the set", async () => {
      await landChangeSet(inputs(), { changeSetId: "chg-clean0003" });
      const a = readLatestUndoRecord("alpha", root)!;
      const b = readLatestUndoRecord("beta", root)!;
      expect([a.change_set_id, b.change_set_id]).toEqual(["chg-clean0003", "chg-clean0003"]);
      expect(a.files.map((f) => [f.path, f.before]).sort()).toEqual([["src/a1.ts", A1_0], ["src/a2.ts", A2_0], ["src/added.ts", null]]);
      expect(b.verification_status_before).toBe("pass");
    });

    it("writes one audit record per step and one closing record, all with the same id; the chain stays valid", async () => {
      await landChangeSet(inputs(), { changeSetId: "chg-clean0004" });
      const records = chain();
      const steps = records.filter((p) => p["event"] === "component_change");
      expect(steps.map((p) => [p["component_id"], p["change_set_id"], p["step"], p["steps"]])).toEqual([["alpha", "chg-clean0004", 1, 2], ["beta", "chg-clean0004", 2, 2]]);
      const closing = records.filter((p) => p["event"] === "change_set_landed");
      expect(closing).toEqual([{ event: "change_set_landed", change_set_id: "chg-clean0004", steps: 2, components: ["alpha", "beta"] }]);
      const { verifyAuditRows } = await import("../security/audit_tamper_evidence");
      const { rows, checkpoint } = readAuditChain();
      expect(verifyAuditRows(rows, checkpoint).valid).toBe(true);
    });

    it("a record written without a change set id keeps its old shape (nothing added to it)", async () => {
      const { recordLandedChange } = await import("../state/landed_change");
      recordLandedChange({ kind: "modify", component_id: "alpha", version: 2, sync_hash: "x", operation: "op", source: null }, root);
      const p = chain().find((x) => x["event"] === "component_change")!;
      expect(Object.keys(p).sort()).toEqual(["component_id", "event", "kind", "operation", "source", "sync_hash", "version"]);
    });

    it("uses the id of the change it runs in when none is given", async () => {
      const { withChange } = await import("../observe/change_context");
      const r = await withChange(() => landChangeSet(inputs()), "chg-fromctx01");
      expect(r.ok && r.changeSetId).toBe("chg-fromctx01");
    });
  });

  describe("refused before anything is written", () => {
    it("refuses an empty set", async () => {
      const r = await landChangeSet([], { changeSetId: "chg-empty0001", targetDir: root });
      expect(r.ok).toBe(false);
      untouched();
    });

    it("refuses two steps for one component", async () => {
      const [a] = inputs();
      const r = await landChangeSet([a!, { ...a! }], { changeSetId: "chg-dupe00001" });
      expect(!r.ok && r.reason).toMatch(/Two steps change "alpha"/);
      expect(!r.ok && r.state).toBe("nothing_changed");
      untouched();
    });

    it("refuses two components that change one file", async () => {
      const [a, b] = inputs();
      b!.finalFiles = [{ path: "src/a1.ts", new_content: "export const x = 1;\n" }];
      const r = await landChangeSet([a!, b!], { changeSetId: "chg-share0001" });
      expect(!r.ok && r.reason).toMatch(/both change src\/a1\.ts/);
      untouched();
    });

    it("refuses a component prepared against an older version", async () => {
      const list = inputs();
      const moved = readManifest("beta")!;
      moved.current_version = 2;
      writeManifest(moved);
      const r = await landChangeSet(list, { changeSetId: "chg-stale00001" });
      expect(!r.ok && r.reason).toMatch(/"beta" is at v2 now, but this set was prepared against v1/);
      expect(read("src/a1.ts")).toBe(A1_0);
      expect(journals()).toBe(0);
    });

    it("refuses a path that leaves the project", async () => {
      const list = inputs();
      list[1]!.finalFiles = [{ path: "../outside.ts", new_content: "x" }];
      const r = await landChangeSet(list, { changeSetId: "chg-escape0001" });
      expect(r.ok).toBe(false);
      untouched();
    });

    it("refuses when the repository lock is not held", async () => {
      releaseRepoLock(root);
      const r = await landChangeSet(inputs(), { changeSetId: "chg-nolock0001" });
      expect(r.ok).toBe(false);
      expect(read("src/a1.ts")).toBe(A1_0);
      acquireRepoLock(root);
    });

    it("refuses an id that is not safe as a file name", async () => {
      const r = await landChangeSet(inputs(), { changeSetId: "../evil" });
      expect(r.ok).toBe(false);
      untouched();
    });

    it("never overwrites a file edited since it was verified, and leaves every other file alone", async () => {
      writeFileSync(join(root, "src", "b.ts"), "export const b = 'a person edited this';\n");
      const r = await landChangeSet(inputs(), { changeSetId: "chg-edited0001" });
      expect(!r.ok && r.state).toBe("rolled_back");
      expect(read("src/b.ts")).toBe("export const b = 'a person edited this';\n");
      expect(read("src/a1.ts")).toBe(A1_0);
      expect(read("src/added.ts")).toBeNull();
      expect(versions()).toEqual([1, 1]);
      expect(journals()).toBe(0);
    });
  });

  describe("fault injection: all or none", () => {
    it("a write that fails on the third file puts the first two back and clears the journal", async () => {
      const { atomicWriteFile } = await import("../platform/atomic_write.js");
      let n = 0;
      const failing = (async (path: string, data: string) => {
        n++;
        if (n === 3) throw new Error("disk full (injected)");
        atomicWriteFile(String(path), String(data));
      }) as never;
      const r = await landChangeSet(inputs(), { changeSetId: "chg-fault00001", testHooks: { writeFile: failing } });
      expect(!r.ok && r.state).toBe("rolled_back");
      expect(!r.ok && r.reason).toMatch(/disk full \(injected\)/);
      untouched();
      expect(journals()).toBe(0);
      expect(chain().filter((p) => p["event"] === "component_change")).toEqual([]);
      expect(readLatestUndoRecord("alpha", root)).toBeNull();
    });

    it("a failure inside the database transaction rolls back every component and puts every file back", async () => {
      const r = await landChangeSet(inputs(), {
        changeSetId: "chg-fault00002",
        testHooks: { insideCommit: () => { throw new Error("transaction failed (injected)"); } },
      });
      expect(!r.ok && r.state).toBe("rolled_back");
      untouched();
      expect(journals()).toBe(0);
      expect(chain()).toEqual([]);
    });

    it("a component that moves underneath the run stops the whole set: the other component is not left at its new version", async () => {
      const r = await landChangeSet(inputs(), {
        changeSetId: "chg-fault00003",
        testHooks: {
          beforeCommit: () => {
            // Another process commits beta v2 after the files were written and before this set's transaction.
            const other = structuredClone(readManifest("beta")!);
            other.current_version = 2;
            expect(commitManifestVersioned(other, 1)).toBe(true);
          },
        },
      });
      expect(!r.ok && r.state).toBe("rolled_back");
      expect(!r.ok && r.reason).toMatch(/"beta" changed underneath/);
      expect(readManifest("alpha")!.current_version).toBe(1);
      expect(read("src/a1.ts")).toBe(A1_0);
      expect(read("src/b.ts")).toBe(B_0);
      expect(read("src/added.ts")).toBeNull();
      expect(journals()).toBe(0);
    });

    it("every cut point either lands everything or nothing (sweep over the write count)", async () => {
      const { atomicWriteFile } = await import("../platform/atomic_write.js");
      for (const failAt of [1, 2, 3, 4]) {
        let n = 0;
        const failing = (async (path: string, data: string) => {
          n++;
          if (n === failAt) throw new Error("injected");
          atomicWriteFile(String(path), String(data));
        }) as never;
        const r = await landChangeSet(inputs(), { changeSetId: `chg-sweep${failAt}00`, testHooks: { writeFile: failing } });
        // The set writes exactly four files (a1, a2, added, b), so every cut point inside it fails the set.
        expect(r.ok).toBe(false);
        untouched();
        expect(journals()).toBe(0);
      }
    });
  });

  describe("a crash, then `purix check` and `purix reconcile`", () => {
    const crash = (hook: "afterJournal" | "beforeCommit" | "afterCommit"): Promise<unknown> =>
      landChangeSet(inputs(), { changeSetId: "chg-crash00001", testHooks: { [hook]: () => { throw new Error("process died here"); } } }).then(
        () => { throw new Error("the hook should have thrown"); },
        (e: unknown) => e
      );

    it("after the journal, before any file: check reports it, reconcile clears it, nothing changed", async () => {
      await crash("afterJournal");
      expect(journals()).toBe(1);
      const section = runCheck({ baseDir: root }).sections.find((s) => s.id === "pending-operations")!;
      expect(section.outcome).toBe("fail");
      expect(section.items[0]!.message).toMatch(/never finished/);
      await reconcilePendingOperations(root);
      untouched();
      expect(journals()).toBe(0);
    });

    it("all files written, not committed: reconcile rolls every file back and the manifest never moved", async () => {
      await crash("beforeCommit");
      expect(read("src/a1.ts")).toBe(A1_1);
      expect(read("src/b.ts")).toBe(B_1);
      expect(inspectChangeSetJournals(root)[0]!.decision).toBe("roll_back");
      await reconcilePendingOperations(root);
      untouched();
      expect(journals()).toBe(0);
      expect(runCheck({ baseDir: root }).sections.find((s) => s.id === "pending-operations")!.outcome).toBe("pass");
    });

    it("committed, bookkeeping not done: reconcile rolls forward, writes the undo copies and the audit records, keeps the files", async () => {
      await crash("afterCommit");
      expect(versions()).toEqual([2, 2]);
      expect(chain()).toEqual([]);
      expect(inspectChangeSetJournals(root)[0]!.decision).toBe("roll_forward");
      await reconcilePendingOperations(root);
      expect([read("src/a1.ts"), read("src/b.ts"), read("src/added.ts")]).toEqual([A1_1, B_1, NEW_1]);
      expect(versions()).toEqual([2, 2]);
      expect(journals()).toBe(0);
      expect(readLatestUndoRecord("alpha", root)?.change_set_id).toBe("chg-crash00001");
      const records = chain();
      expect(records.filter((p) => p["event"] === "component_change").map((p) => p["component_id"])).toEqual(["alpha", "beta"]);
      expect(records.filter((p) => p["event"] === "change_set_landed")).toHaveLength(1);
    });

    it("running recovery twice records nothing twice", async () => {
      await crash("afterCommit");
      const first = recoverChangeSets(root);
      expect(first[0]!.done).toBe("rolled_forward");
      expect(recoverChangeSets(root)).toEqual([]);
      expect(chain().filter((p) => p["event"] === "component_change")).toHaveLength(2);
    });

    it("a crash during the bookkeeping does not double the records on the next run", async () => {
      await crash("afterCommit");
      // First recovery pass dies after the first step's record: simulate by recording one step by hand, then recovering.
      const { recordLandedChange } = await import("../state/landed_change");
      recordLandedChange({ kind: "modify", component_id: "alpha", version: 2, sync_hash: "x", operation: "update_prompt_text", source: "tester", change_set_id: "chg-crash00001", step: 1, steps: 2 }, root);
      recoverChangeSets(root);
      const steps = chain().filter((p) => p["event"] === "component_change");
      expect(steps.map((p) => p["component_id"])).toEqual(["alpha", "beta"]);
    });

    it("a file edited by a person after the crash is never touched: the set is left for a person", async () => {
      await crash("beforeCommit");
      writeFileSync(join(root, "src", "b.ts"), "export const b = 'a person edited this';\n");
      const r = recoverChangeSets(root);
      expect(r[0]!.done).toBe("left_for_person");
      expect(r[0]!.message).toMatch(/src\/b\.ts/);
      expect(read("src/b.ts")).toBe("export const b = 'a person edited this';\n");
      expect(read("src/a1.ts")).toBe(A1_1);
      expect(journals()).toBe(1);
    });

    it("a component at a version the set never mentions is left for a person", async () => {
      await crash("beforeCommit");
      const m = structuredClone(readManifest("beta")!);
      m.current_version = 7;
      writeManifest(m);
      const r = recoverChangeSets(root);
      expect(r[0]!.done).toBe("left_for_person");
      expect(r[0]!.message).toMatch(/"beta" is at v7/);
      expect(read("src/a1.ts")).toBe(A1_1);
    });

    it("an unreadable journal is reported, not skipped or deleted", async () => {
      await crash("afterJournal");
      const { journalPath } = await import("../state/change_set_journal");
      writeFileSync(journalPath(root, "chg-crash00001"), "{ not json");
      expect(listChangeSetJournals(root)[0]!.kind).toBe("corrupt");
      const r = recoverChangeSets(root);
      expect(r[0]!.done).toBe("left_for_person");
      expect(existsSync(journalPath(root, "chg-crash00001"))).toBe(true);
    });

    it("a rolled-back set leaves no record in the audit chain", async () => {
      await crash("beforeCommit");
      recoverChangeSets(root);
      expect(chain()).toEqual([]);
    });
  });
});
