// S1.4 + S2.12 through the shared commit path: a landed change leaves a pre-image, and undo puts it back as a new version.
// Real store, real lock, real files: nothing is stubbed.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commitVersionedChange } from "./commit_and_cascade";
import { closeDb, readManifest, writeManifest } from "./store";
import { acquireRepoLock, releaseRepoLock } from "../state/repo_lock";
import { computeSyncHash } from "../state/hash";
import { safeRmSync } from "../platform/fs_retry.js";
import { readLatestUndoRecord } from "../state/undo_store";
import { buildUndoCommit, planUndo } from "../entrypoints/undo";
import { readComponentFiles } from "../entrypoints/modify";
import type { ManifestEntry } from "./schema";

const V0 = "export const a = 0;\n";
const V1 = "export const a = 1;\n";
const ADDED = "export const added = true;\n";

describe("landed change keeps a pre-image; undo restores it", () => {
  let root: string;
  let cwd: string;
  let entry: ManifestEntry;
  let savedExit: typeof process.exitCode;
  beforeEach(() => {
    cwd = process.cwd();
    savedExit = process.exitCode;
    root = realpathSync(mkdtempSync(join(tmpdir(), "purix-commit-undo-")));
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src", "a.ts"), V0);
    process.chdir(root);
    entry = {
      component_id: "alpha", component_type: "module", current_version: 1, schema_version: 4,
      parts: { tools: [], config: {} }, files: ["src/a.ts"], depends_on: [], depended_on_by: [], version_history: [],
      verification_status: "pending", last_synced_hash: computeSyncHash([{ path: "src/a.ts", content: V0 }]),
    } as unknown as ManifestEntry;
    writeManifest(entry);
    acquireRepoLock(root);
  });
  afterEach(() => {
    process.exitCode = savedExit;
    releaseRepoLock(root);
    closeDb();
    process.chdir(cwd);
    safeRmSync(root);
  });

  const land = (finalFiles: { path: string; new_content: string }[], newFilePaths?: string[]) =>
    commitVersionedChange({
      componentId: "alpha", entry, beforeSnapshot: [{ path: "src/a.ts", content: V0 }], finalFiles, operation: "update_prompt_text",
      patchRef: "v2-test", contractChanged: false, provenance: { source_type: "instruction", source_agent: null },
      targetDir: root, reRunCommandHint: '"purix modify"', ...(newFilePaths ? { newFilePaths } : {}),
    });

  it("saves only the changed files, with the component's status from before the change", async () => {
    const r = await land([{ path: "src/a.ts", new_content: V1 }, { path: "src/added.ts", new_content: ADDED }], ["src/added.ts"]);
    expect(r.ok).toBe(true);
    const rec = readLatestUndoRecord("alpha", root);
    expect(rec?.version).toBe(2);
    expect(rec?.verification_status_before).toBe("pending");
    expect(rec?.files.map((f) => [f.path, f.before]).sort()).toEqual([["src/a.ts", V0], ["src/added.ts", null]]);
  });

  it("undo puts the files back, removes a file the change created, and records a new version with the earlier status", async () => {
    await land([{ path: "src/a.ts", new_content: V1 }, { path: "src/added.ts", new_content: ADDED }], ["src/added.ts"]);
    const fresh = readManifest("alpha")!;
    const plan = planUndo(fresh, root);
    if (!plan.ok) throw new Error(plan.reason);
    const files = await readComponentFiles(fresh, root);
    const c = buildUndoCommit(plan, files);
    const undone = await commitVersionedChange({
      componentId: "alpha", entry: fresh, beforeSnapshot: c.beforeSnapshot, finalFiles: c.finalFiles, operation: "undo", patchRef: "v3-undo",
      contractChanged: plan.record.contract_changed, provenance: { source_type: "instruction", source_agent: "purix-undo" }, targetDir: root,
      reRunCommandHint: '"purix undo"', newFilePaths: c.newFilePaths, deletedPaths: c.deletedPaths, verificationStatus: plan.record.verification_status_before,
    });
    expect(undone.ok).toBe(true);
    expect(readFileSync(join(root, "src", "a.ts"), "utf8")).toBe(V0);
    expect(existsSync(join(root, "src", "added.ts"))).toBe(false);
    const after = readManifest("alpha")!;
    expect(after.current_version).toBe(3);
    expect(after.files).toEqual(["src/a.ts"]);
    expect(after.verification_status).toBe("pending");
    expect(after.last_synced_hash).toBe(computeSyncHash([{ path: "src/a.ts", content: V0 }]));
    // The undo is itself a landed change with its own pre-image, so it can be undone in turn (a redo).
    expect(readLatestUndoRecord("alpha", root)?.version).toBe(3);
  });

  it("undo refuses once a person has edited a file the change touched", async () => {
    await land([{ path: "src/a.ts", new_content: V1 }]);
    writeFileSync(join(root, "src", "a.ts"), "export const a = 'by hand';\n");
    const plan = planUndo(readManifest("alpha")!, root);
    expect(plan.ok).toBe(false);
  });

  it("the undo of a change that deleted a file brings the file back and lists it in the component again", async () => {
    writeFileSync(join(root, "src", "b.ts"), "export const b = 1;\n");
    entry.files = ["src/a.ts", "src/b.ts"];
    writeManifest(entry);
    const r = await commitVersionedChange({
      componentId: "alpha", entry, beforeSnapshot: [{ path: "src/a.ts", content: V0 }, { path: "src/b.ts", content: "export const b = 1;\n" }],
      finalFiles: [{ path: "src/a.ts", new_content: V1 }], deletedPaths: ["src/b.ts"], operation: "diff_ingest", patchRef: "v2-del", contractChanged: false,
      provenance: { source_type: "external_diff", source_agent: "t" }, targetDir: root, reRunCommandHint: '"purix ingest"',
    });
    expect(r.ok).toBe(true);
    const fresh = readManifest("alpha")!;
    const plan = planUndo(fresh, root);
    if (!plan.ok) throw new Error(plan.reason);
    const c = buildUndoCommit(plan, await readComponentFiles(fresh, root));
    expect(c.newFilePaths).toEqual(["src/b.ts"]);
    const undone = await commitVersionedChange({
      componentId: "alpha", entry: fresh, beforeSnapshot: c.beforeSnapshot, finalFiles: c.finalFiles, operation: "undo", patchRef: "v3-undo", contractChanged: false,
      provenance: { source_type: "instruction", source_agent: "purix-undo" }, targetDir: root, reRunCommandHint: '"purix undo"', newFilePaths: c.newFilePaths, deletedPaths: c.deletedPaths,
    });
    expect(undone.ok).toBe(true);
    expect(readFileSync(join(root, "src", "b.ts"), "utf8")).toBe("export const b = 1;\n");
    expect(readManifest("alpha")!.files.sort()).toEqual(["src/a.ts", "src/b.ts"]);
  });
});
