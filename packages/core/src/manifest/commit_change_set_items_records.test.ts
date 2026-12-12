// R5-N1: what a landed mixed set leaves in the record. Counts: sets and components are counted separately, create and adopt steps carry the
// set id, an old record with no id is a set of one and a missing id is never shown as zero. D11: undo of a set that holds a create refuses.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb, listManifest, readManifest, writeManifest } from "./store";
import { acquireRepoLock, releaseRepoLock } from "../state/repo_lock";
import { computeSyncHash } from "../state/hash";
import { safeRmSync } from "../platform/fs_retry.js";
import { readAuditChain } from "../security/audit_tamper_evidence";
import { appendAuditRecord } from "../security/audit_tamper_evidence";
import { countLanded } from "../observe/landed_counts";
import { planUndoChangeSet } from "../entrypoints/undo";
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


describe("the record of a landed mixed set", () => {
  it("counts it as ONE set of three component changes, and an old record with no id as a set of one", async () => {
    appendAuditRecord({ event: "component_change", kind: "modify", component_id: "old-one", version: 2, sync_hash: null, operation: "x", source: null }); // landed before sets existed
    expect((await landVerifiedChangeSet(mixedSet(), { targetDir: root })).ok).toBe(true);
    const c = countLanded(readAuditChain().rows);
    expect(c).toMatchObject({ sets: 2, componentChanges: 4, multiStepSets: 1 });
    expect(c.list).toEqual([{ id: null, components: ["old-one"] }, { id: "chg-unit000001", components: ["alpha", "gamma", "legacy"] }]);
    const create = readAuditChain().rows.map((r) => JSON.parse(r.payload) as Record<string, unknown>).find((p) => p["component_id"] === "gamma")!;
    expect(create).toMatchObject({ kind: "create", change_set_id: "chg-unit000001", step: 2, steps: 3, version: 1 }); // never shown as zero or as missing
  });
  it("undo of that set refuses, names the component it created, says why, and changes nothing", async () => {
    await landVerifiedChangeSet(mixedSet(), { targetDir: root });
    const plan = planUndoChangeSet("chg-unit000001", root);
    expect(plan.ok).toBe(false);
    const reason = !plan.ok ? plan.reason : "";
    expect(reason).toContain('created "gamma"');
    expect(reason).toContain("has not been taken yet");
    expect(reason).toContain("nothing was changed");
    expect(read("src/g1.ts")).toBe("export const g1 = 1;\n");
    expect(versions()).toEqual([2, 1, 1]);
  });
  it("a set of modify steps landed through the new function can still be undone as a whole", async () => {
    const set = mixedSet();
    set.landing = [set.landing[0]!];
    expect((await landVerifiedChangeSet(set, { targetDir: root })).ok).toBe(true);
    expect(planUndoChangeSet("chg-unit000001", root)).toMatchObject({ ok: true });
  });
});
