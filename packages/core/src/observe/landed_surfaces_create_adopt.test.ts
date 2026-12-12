// R6-N1b: the record surfaces (ledger summary used by the digest and dashboard, a change's receipt data, the evidence bundle) read a set that
// holds create and adopt steps, and an undo that untracked, through the one shared counter. Real landings, real store, real chain.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb, listManifest, readManifest, writeManifest } from "../manifest/store";
import { acquireRepoLock, releaseRepoLock } from "../state/repo_lock";
import { computeSyncHash } from "../state/hash";
import { safeRmSync } from "../platform/fs_retry.js";
import { buildAdoptedEntry } from "../manifest/adopt";
import { landVerifiedChangeSet } from "../manifest/commit_change_set_items";
import { landChangeSet } from "../manifest/commit_change_set";
import { planUndoChangeSet, buildUndoSetInputs } from "../entrypoints/undo";
import { withChange } from "./change_context";
import { openLedger } from "./ledger_reader";
import { resolveSharedStateDir } from "../state/git_common_dir";
import { buildEvidenceBundle } from "../evidence/evidence";
import type { VerifiedChangeSet } from "../entrypoints/change_set";
import type { ManifestEntry } from "../manifest/schema";

let root: string;
let cwd: string;
const entryOf = (id: string, files: string[], content: string): ManifestEntry =>
  ({ component_id: id, component_type: "module", current_version: 1, schema_version: 4, parts: { tools: [], config: {} }, files, depends_on: [], depended_on_by: [], version_history: [], verification_status: "pass", last_synced_hash: computeSyncHash(files.map((p) => ({ path: p, content }))) }) as unknown as ManifestEntry;

function mixedSet(): VerifiedChangeSet {
  const adopted = buildAdoptedEntry({ file: "src/legacy.ts", manifest: listManifest(), baseDir: root });
  return {
    changeSetId: "chg-surf0000001",
    landing: [
      { kind: "modify", stepId: "m", params: { componentId: "alpha", entry: readManifest("alpha")!, beforeSnapshot: [{ path: "src/a.ts", content: "export const a = 0;\n" }], finalFiles: [{ path: "src/a.ts", new_content: "export const a = 1;\n" }], operation: "update_prompt_text", patchRef: "v2-set", contractChanged: false, provenance: { source_type: "instruction", source_agent: "unit" }, targetDir: root, reRunCommandHint: "x" } },
      { kind: "create", stepId: "c", plan: { component_id: "gamma", component_type: "module", files: [{ path: "src/g1.ts", starter_content: "export const g1 = 1;\n" }], depends_on: [] }, verificationStatus: "pending" },
      { kind: "adopt", stepId: "a", adopted },
    ],
  } as unknown as VerifiedChangeSet;
}

beforeEach(() => {
  cwd = process.cwd();
  root = realpathSync(mkdtempSync(join(tmpdir(), "purix-surf-")));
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

describe("surfaces read a set with create and adopt steps", () => {
  it("summary, change record and evidence bundle all say: one set, three component changes, naming every component", async () => {
    const r = await withChange(() => landVerifiedChangeSet(mixedSet(), { targetDir: root }), "chg-cmd0000001");
    expect(r.ok).toBe(true);
    closeDb();

    const ledger = openLedger(resolveSharedStateDir(root))!;
    try {
      const s = ledger.summary();
      expect(s.landed).toMatchObject({ changeSets: 1, componentChanges: 3, multiStepSets: 1 });
      expect(s.changesLanded).toBe(3);
      const c = ledger.changes().find((x) => x.changeId === "chg-cmd0000001")!;
      expect(c).toMatchObject({ result: "landed", changeSetId: "chg-surf0000001", landedSteps: 3 });
      expect(c.landedComponents).toEqual(["alpha", "gamma", "legacy"]);
    } finally {
      ledger.close();
    }
    const b = buildEvidenceBundle();
    if (b.state !== "ok") throw new Error("no bundle");
    expect(b.bundle.landed).toMatchObject({ change_sets: 1, component_changes: 3, multi_step_sets: 1, sets: [{ id: "chg-surf0000001", components: ["alpha", "gamma", "legacy"] }] });
  });

  it("an undo that untracked an adopted component is one more set of two steps, and every surface agrees", async () => {
    const adopt = mixedSet();
    adopt.landing = [adopt.landing[0]!, adopt.landing[2]!]; // a set that can be undone: modify + adopt
    await withChange(() => landVerifiedChangeSet(adopt, { targetDir: root }), "chg-cmd0000002");
    const plan = planUndoChangeSet("chg-surf0000001", root);
    if (!plan.ok) throw new Error(plan.reason);
    const inputs = await buildUndoSetInputs(plan, root);
    const u = await withChange(() => landChangeSet(inputs, { targetDir: root, changeSetId: "chg-surfundo001", untrack: plan.untrack.map((x) => ({ componentId: x.entry.component_id, expectedVersion: x.expectedVersion })) }), "chg-cmd0000003");
    expect(u.ok).toBe(true);
    closeDb();

    const ledger = openLedger(resolveSharedStateDir(root))!;
    try {
      expect(ledger.summary().landed).toMatchObject({ changeSets: 2, componentChanges: 4, multiStepSets: 2 });
      const c = ledger.changes().find((x) => x.changeId === "chg-cmd0000003")!;
      expect(c).toMatchObject({ result: "landed", changeSetId: "chg-surfundo001", landedKind: "untrack", landedSteps: 2 });
      expect(c.landedComponents).toEqual(["alpha", "legacy"]);
    } finally {
      ledger.close();
    }
    const b = buildEvidenceBundle();
    if (b.state !== "ok") throw new Error("no bundle");
    expect(b.bundle.landed?.sets.map((x) => x.id)).toEqual(["chg-surf0000001", "chg-surfundo001"]);
  });
});
