// S3.1 through the shared commit path: a landed change refreshes the component's dependency edges and its neighbours' reverse lists,
// and an old manifest entry with no edge fields still commits. Real store, real lock, real files.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commitVersionedChange } from "./commit_and_cascade";
import { closeDb, readManifest, writeManifest } from "./store";
import { acquireRepoLock, releaseRepoLock } from "../state/repo_lock";
import { computeSyncHash } from "../state/hash";
import { safeRmSync } from "../platform/fs_retry.js";
import type { ManifestEntry } from "./schema";

describe("landing refreshes dependency edges", () => {
  let root: string;
  let cwd: string;
  let savedExit: typeof process.exitCode;
  const comp = (id: string, file: string, text: string, extra: object = {}): ManifestEntry =>
    ({ component_id: id, component_type: "module", current_version: 1, schema_version: 4, parts: { tools: [], config: {} }, files: [file], depends_on: [], depended_on_by: [], version_history: [], verification_status: "pending", last_synced_hash: computeSyncHash([{ path: file, content: text }]), ...extra }) as unknown as ManifestEntry;
  beforeEach(() => {
    cwd = process.cwd();
    savedExit = process.exitCode;
    root = realpathSync(mkdtempSync(join(tmpdir(), "purix-commit-edges-")));
    mkdirSync(join(root, "src"));
    process.chdir(root);
    acquireRepoLock(root);
  });
  afterEach(() => {
    process.exitCode = savedExit;
    releaseRepoLock(root);
    closeDb();
    process.chdir(cwd);
    safeRmSync(root);
  });

  it("a change that swaps one import for another moves the edge and both reverse lists", async () => {
    const A0 = 'import "./b.js";\nexport const a = 0;\n';
    const A1 = 'import "./c.js";\nexport const a = 1;\n';
    writeFileSync(join(root, "src", "a.ts"), A0);
    writeFileSync(join(root, "src", "b.ts"), "export const b = 1;\n");
    writeFileSync(join(root, "src", "c.ts"), "export const c = 1;\n");
    const a = comp("a", "src/a.ts", A0, { depends_on: ["b"] });
    writeManifest(a);
    writeManifest(comp("b", "src/b.ts", "export const b = 1;\n", { depended_on_by: ["a"] }));
    writeManifest(comp("c", "src/c.ts", "export const c = 1;\n"));
    const r = await commitVersionedChange({
      componentId: "a", entry: a, beforeSnapshot: [{ path: "src/a.ts", content: A0 }], finalFiles: [{ path: "src/a.ts", new_content: A1 }],
      operation: "update_prompt_text", patchRef: "v2", contractChanged: false, provenance: { source_type: "instruction", source_agent: null },
      targetDir: root, reRunCommandHint: '"purix modify"',
    });
    expect(r.ok).toBe(true);
    expect(readManifest("a")!.depends_on).toEqual(["c"]);
    expect(readManifest("b")!.depended_on_by).toEqual([]);
    expect(readManifest("c")!.depended_on_by).toEqual(["a"]);
  });

  it("an old entry with no edge fields still lands", async () => {
    const A0 = "export const a = 0;\n";
    writeFileSync(join(root, "src", "a.ts"), A0);
    const a = comp("a", "src/a.ts", A0) as Partial<ManifestEntry>;
    delete a.depends_on;
    delete a.depended_on_by;
    writeManifest(a as ManifestEntry);
    const r = await commitVersionedChange({
      componentId: "a", entry: a as ManifestEntry, beforeSnapshot: [{ path: "src/a.ts", content: A0 }], finalFiles: [{ path: "src/a.ts", new_content: "export const a = 1;\n" }],
      operation: "update_prompt_text", patchRef: "v2", contractChanged: false, provenance: { source_type: "instruction", source_agent: null },
      targetDir: root, reRunCommandHint: '"purix modify"',
    });
    expect(r.ok).toBe(true);
    expect(readManifest("a")!.depends_on).toEqual([]);
  });
});
