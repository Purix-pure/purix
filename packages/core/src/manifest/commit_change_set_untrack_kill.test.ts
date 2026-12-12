// R6-N1b / S5.11, the hard requirement of master plan section 8: a REAL process is killed in the middle of landing the undo of a set that
// adopted a file (restore alpha's file AND untrack legacy, one landing), at every point including inside the database transaction, and
// `purix check` then `purix reconcile` bring the project to a sound state. The child is a separate node process that kills itself with SIGKILL.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb, listManifest, readManifest, writeManifest } from "./store";
import { acquireRepoLock, releaseRepoLock } from "../state/repo_lock";
import { computeSyncHash } from "../state/hash";
import { safeRmSync } from "../platform/fs_retry.js";
import { readAuditChain, verifyAuditRows } from "../security/audit_tamper_evidence";
import { reconcilePendingOperations } from "../state/reconcile";
import { listChangeSetJournals } from "../state/change_set_journal";
import { runCheck } from "../entrypoints/check";
import { buildAdoptedEntry } from "./adopt";
import { landVerifiedChangeSet } from "./commit_change_set_items";
import type { VerifiedChangeSet } from "../entrypoints/change_set";
import type { ManifestEntry } from "./schema";

// Windows has no signals: a process that kills itself ends with a non-zero exit code and signal null there.
const KILLED: NodeJS.Signals | null = process.platform === "win32" ? null : "SIGKILL";

const WORKER = join(import.meta.dirname, "commit_change_set_untrack_worker.ts");
const ORIG = "chg-orig-kill01";
const UNDO = "chg-undo-kill01";
const A0 = "export const a = 0;\n";
const A1 = "export const a = 1;\n";
const LEGACY = "export const legacy = 0;\n";

function runWorker(mode: string, dir: string): Promise<{ code: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const c = spawn(process.execPath, ["--import", "tsx", WORKER, mode, dir], { stdio: ["ignore", "pipe", "pipe"], cwd: join(import.meta.dirname, "..", "..") });
    let stdout = "";
    let stderr = "";
    c.stdout.on("data", (d: Buffer) => (stdout += d.toString()));
    c.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
    c.on("error", reject);
    c.on("close", (code, signal) => resolve({ code, signal, stdout, stderr }));
  });
}

describe("a real process killed in the middle of landing the undo of a set that adopted a file", () => {
  let root: string;
  let cwd: string;
  const read = (p: string): string | null => (existsSync(join(root, p)) ? readFileSync(join(root, p), "utf8") : null);
  const state = () => ({ a: read("src/a.ts"), legacyFile: read("src/legacy.ts"), alpha: readManifest("alpha")?.current_version ?? null, legacyRow: readManifest("legacy")?.current_version ?? null });
  // Before the undo lands: alpha modified (v2), legacy tracked (v1). After: alpha restored (v3), legacy untracked, its file untouched.
  const BEFORE = { a: A1, legacyFile: LEGACY, alpha: 2, legacyRow: 1 };
  const AFTER = { a: A0, legacyFile: LEGACY, alpha: 3, legacyRow: null };

  beforeEach(async () => {
    cwd = process.cwd();
    root = realpathSync(mkdtempSync(join(tmpdir(), "purix-untrackkill-")));
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src/a.ts"), A0);
    writeFileSync(join(root, "src/legacy.ts"), LEGACY);
    process.chdir(root);
    writeManifest({ component_id: "alpha", component_type: "module", current_version: 1, schema_version: 4, parts: { tools: [], config: {} }, files: ["src/a.ts"], depends_on: [], depended_on_by: [], version_history: [], verification_status: "pass", last_synced_hash: computeSyncHash([{ path: "src/a.ts", content: A0 }]) } as unknown as ManifestEntry);
    acquireRepoLock(root);
    const set = {
      changeSetId: ORIG,
      landing: [
        { kind: "modify", stepId: "m", params: { componentId: "alpha", entry: readManifest("alpha")!, beforeSnapshot: [{ path: "src/a.ts", content: A0 }], finalFiles: [{ path: "src/a.ts", new_content: A1 }], operation: "update_prompt_text", patchRef: "v2-set", contractChanged: false, provenance: { source_type: "instruction", source_agent: "kill-test" }, targetDir: root, reRunCommandHint: "x" } },
        { kind: "adopt", stepId: "a", adopted: buildAdoptedEntry({ file: "src/legacy.ts", manifest: listManifest(), baseDir: root }) },
      ],
    } as unknown as VerifiedChangeSet;
    expect((await landVerifiedChangeSet(set, { targetDir: root })).ok).toBe(true);
    releaseRepoLock(root); // the child takes the lock itself
    expect(state()).toEqual(BEFORE);
  });
  afterEach(() => {
    try { releaseRepoLock(root); } catch { /* the dead child's lock is taken over by the next acquire */ }
    closeDb();
    process.chdir(cwd);
    safeRmSync(root);
  });

  const cases: { mode: string; after: "before" | "after" }[] = [
    { mode: "after-journal", after: "before" },
    { mode: "after-1-files", after: "before" },
    { mode: "before-commit", after: "before" },
    { mode: "inside-commit", after: "before" },
    { mode: "after-commit", after: "after" },
  ];

  for (const { mode, after } of cases) {
    it(`killed at "${mode}": check reports it, reconcile brings the project to its ${after === "before" ? "pre-undo" : "undone"} state`, async () => {
      const child = await runWorker(mode, root);
      expect({ signal: child.signal, stderr: child.stderr.slice(0, 400) }).toEqual({ signal: KILLED, stderr: expect.any(String) });
      expect(child.signal !== null || child.code !== 0).toBe(true); // it died, it did not exit cleanly
      expect(child.stdout).toContain(`"reached":"${mode}"`);

      expect(listChangeSetJournals(root)).toHaveLength(1);
      const pending = runCheck({ baseDir: root }).sections.find((s) => s.id === "pending-operations")!;
      expect(pending.outcome).toBe("fail");
      expect(pending.items.map((i) => i.subject)).toEqual([`change set ${UNDO}`]);

      acquireRepoLock(root);
      await reconcilePendingOperations(root);

      expect(state()).toEqual(after === "before" ? BEFORE : AFTER);
      const records = readAuditChain().rows.map((r) => JSON.parse(r.payload) as Record<string, unknown>);
      const undoSteps = records.filter((p) => p["event"] === "component_change" && p["change_set_id"] === UNDO).map((p) => [p["component_id"], p["kind"]]);
      expect(undoSteps).toEqual(after === "before" ? [] : [["alpha", "modify"], ["legacy", "untrack"]]);
      const { rows, checkpoint } = readAuditChain();
      expect(verifyAuditRows(rows, checkpoint).valid).toBe(true);
      expect(listChangeSetJournals(root)).toHaveLength(0);
      expect(runCheck({ baseDir: root }).sections.find((s) => s.id === "pending-operations")!.outcome).toBe("pass");
    });
  }

  it("a clean run of the same worker (no kill) lands the whole undo, so the kill cases really cut a landing short", async () => {
    const child = await runWorker("never", root);
    expect(child.signal).toBeNull();
    expect(child.stdout).toContain('"reached":"finished","ok":true');
    expect(state()).toEqual(AFTER);
    expect(listChangeSetJournals(root)).toHaveLength(0);
  });
});
