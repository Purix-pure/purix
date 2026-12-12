// S5.7: undo of a whole change set. Real store, real files, real audit chain. The set is landed with landChangeSet and backed out
// with planUndoChangeSet + buildUndoSetInputs + landChangeSet: all of it or none of it.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, realpathSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { landChangeSet } from "../manifest/commit_change_set";
import { closeDb, readManifest, writeManifest } from "../manifest/store";
import { acquireRepoLock, releaseRepoLock } from "../state/repo_lock";
import { computeSyncHash } from "../state/hash";
import { safeRmSync } from "../platform/fs_retry.js";
import { undoRoot } from "../state/undo_store";
import { planUndoChangeSet, buildUndoSetInputs } from "./undo";
import type { ManifestEntry } from "../manifest/schema";
import type { CommitVersionedChangeParams } from "../manifest/commit_and_cascade";

const OLD = { a: "export const a = 0;\n", b: "export const b = 0;\n" };
const NEW = { a: "export const a = 1;\n", b: "export const b = 1;\n", added: "export const added = 1;\n" };
const entry = (id: string, path: string, content: string): ManifestEntry =>
  ({ component_id: id, component_type: "module", current_version: 1, schema_version: 4, parts: { tools: [], config: {} }, files: [path], depends_on: [], depended_on_by: [], version_history: [], verification_status: "pending", last_synced_hash: computeSyncHash([{ path, content }]) }) as unknown as ManifestEntry;

describe("undo of a whole change set", () => {
  let root: string;
  let cwd: string;
  const read = (p: string): string | null => (existsSync(join(root, p)) ? readFileSync(join(root, p), "utf8") : null);
  const base = { operation: "update_prompt_text", patchRef: "v2", contractChanged: false, provenance: { source_type: "instruction" as const, source_agent: "t" }, reRunCommandHint: '"purix change"' };
  const land = (): Promise<unknown> => {
    const inputs: CommitVersionedChangeParams[] = [
      { ...base, componentId: "alpha", entry: readManifest("alpha")!, targetDir: root, beforeSnapshot: [{ path: "src/a.ts", content: OLD.a }], finalFiles: [{ path: "src/a.ts", new_content: NEW.a }, { path: "src/added.ts", new_content: NEW.added }], newFilePaths: ["src/added.ts"] },
      { ...base, componentId: "beta", entry: readManifest("beta")!, targetDir: root, beforeSnapshot: [{ path: "src/b.ts", content: OLD.b }], finalFiles: [{ path: "src/b.ts", new_content: NEW.b }] },
    ];
    return landChangeSet(inputs, { changeSetId: "chg-undoset001" });
  };

  beforeEach(async () => {
    cwd = process.cwd();
    root = realpathSync(mkdtempSync(join(tmpdir(), "purix-undo-set-")));
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src", "a.ts"), OLD.a);
    writeFileSync(join(root, "src", "b.ts"), OLD.b);
    process.chdir(root);
    writeManifest(entry("alpha", "src/a.ts", OLD.a));
    writeManifest(entry("beta", "src/b.ts", OLD.b));
    acquireRepoLock(root);
    await land();
  });
  afterEach(() => {
    releaseRepoLock(root);
    closeDb();
    process.chdir(cwd);
    safeRmSync(root);
  });

  const state = () => [read("src/a.ts"), read("src/b.ts"), read("src/added.ts"), readManifest("alpha")!.current_version, readManifest("beta")!.current_version];

  it("backs out every step, in reverse order, as one landing of its own", async () => {
    const plan = planUndoChangeSet("chg-undoset001", root);
    if (!plan.ok) throw new Error(plan.reason);
    expect(plan.steps.map((s) => s.entry.component_id)).toEqual(["beta", "alpha"]);
    const r = await landChangeSet(await buildUndoSetInputs(plan, root), { changeSetId: "chg-undoback01" });
    expect(r.ok).toBe(true);
    expect(state()).toEqual([OLD.a, OLD.b, null, 3, 3]);
    expect(readManifest("alpha")!.verification_status).toBe("pending");
    // The undo is itself a recorded set, so it can be undone in turn.
    const again = planUndoChangeSet("chg-undoback01", root);
    expect(again.ok).toBe(true);
  });

  it("refuses the whole set when one file was edited since, and changes nothing", () => {
    writeFileSync(join(root, "src", "b.ts"), "export const b = 'edited';\n");
    const plan = planUndoChangeSet("chg-undoset001", root);
    expect(!plan.ok && plan.reason).toMatch(/"beta".*edited after v2 landed.*Nothing was changed/s);
    expect(read("src/a.ts")).toBe(NEW.a);
  });

  it("refuses when a component changed again after the set", () => {
    const m = structuredClone(readManifest("alpha")!);
    m.current_version = 3;
    writeManifest(m);
    const plan = planUndoChangeSet("chg-undoset001", root);
    expect(!plan.ok && plan.reason).toMatch(/"alpha"/);
  });

  it("refuses when one step's saved copy is missing, instead of undoing only part", () => {
    for (const dir of readdirSync(undoRoot(root), { withFileTypes: true })) if (dir.isDirectory() && dir.name.startsWith("beta")) rmSync(join(undoRoot(root), dir.name), { recursive: true });
    const plan = planUndoChangeSet("chg-undoset001", root);
    expect(!plan.ok && plan.reason).toMatch(/no saved copy exists for "beta"/);
  });

  it("an unknown id, and an id of a set that never landed, say so", () => {
    const plan = planUndoChangeSet("chg-nothing0001", root);
    expect(!plan.ok && plan.reason).toMatch(/No change set "chg-nothing0001"/);
  });
});
