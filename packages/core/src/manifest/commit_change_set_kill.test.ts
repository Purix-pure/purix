// S5.4, the hard requirement of master plan section 9: a REAL process is killed in the middle of a landing, and `purix check` and
// `purix reconcile` bring the project back to a sound state. No mocks: the child is a separate node process that kills itself with
// SIGKILL (no finally block, no exit handler runs), at each point of the landing in turn, including inside the database transaction.
//
// "Sound" is checked three ways each time: every file holds exactly its original or exactly its new content as a whole set (never a
// mix), every component is at one consistent version, and the audit chain verifies.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb, readManifest, writeManifest } from "./store";
import { acquireRepoLock, releaseRepoLock } from "../state/repo_lock";
import { computeSyncHash } from "../state/hash";
import { safeRmSync } from "../platform/fs_retry.js";
import { readAuditChain, verifyAuditRows } from "../security/audit_tamper_evidence";
import { reconcilePendingOperations } from "../state/reconcile";
import { listChangeSetJournals } from "../state/change_set_journal";
import { runCheck } from "../entrypoints/check";
import type { ManifestEntry } from "./schema";

// Windows has no signals: a process that kills itself ends with a non-zero exit code and signal null there.
const KILLED: NodeJS.Signals | null = process.platform === "win32" ? null : "SIGKILL";

const WORKER = join(import.meta.dirname, "commit_change_set_worker.ts");
const OLD = { "src/a1.ts": "export const a1 = 0;\n", "src/a2.ts": "export const a2 = 0;\n", "src/b.ts": "export const b = 0;\n" };
const NEW = { "src/a1.ts": "export const a1 = 1;\n", "src/a2.ts": "export const a2 = 1;\n", "src/b.ts": "export const b = 1;\n", "src/added.ts": "export const added = true;\n" };

function entryFor(id: string, paths: string[]): ManifestEntry {
  return {
    component_id: id, component_type: "module", current_version: 1, schema_version: 4,
    parts: { tools: [], config: {} }, files: paths, depends_on: [], depended_on_by: [], version_history: [],
    verification_status: "pass", last_synced_hash: computeSyncHash(paths.map((p) => ({ path: p, content: OLD[p as keyof typeof OLD] }))),
  } as unknown as ManifestEntry;
}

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

describe("a real process killed in the middle of landing a change set", () => {
  let root: string;
  let cwd: string;
  const read = (p: string): string | null => (existsSync(join(root, p)) ? readFileSync(join(root, p), "utf8") : null);
  const snapshot = (): Record<string, string | null> => Object.fromEntries(["src/a1.ts", "src/a2.ts", "src/b.ts", "src/added.ts"].map((p) => [p, read(p)]));

  beforeEach(() => {
    cwd = process.cwd();
    root = realpathSync(mkdtempSync(join(tmpdir(), "purix-kill-")));
    mkdirSync(join(root, "src"));
    for (const [p, c] of Object.entries(OLD)) writeFileSync(join(root, p), c);
    process.chdir(root);
    writeManifest(entryFor("alpha", ["src/a1.ts", "src/a2.ts"]));
    writeManifest(entryFor("beta", ["src/b.ts"]));
  });
  afterEach(() => {
    try { releaseRepoLock(root); } catch { /* the dead child's lock is taken over by the next acquire */ }
    closeDb();
    process.chdir(cwd);
    safeRmSync(root);
  });

  // Where the child dies, and what a sound project looks like afterwards.
  const cases: { mode: string; after: "old" | "new" }[] = [
    { mode: "after-journal", after: "old" },
    { mode: "after-1-files", after: "old" },
    { mode: "after-2-files", after: "old" },
    { mode: "after-3-files", after: "old" },
    { mode: "before-commit", after: "old" },
    { mode: "inside-commit", after: "old" },
    { mode: "after-commit", after: "new" },
  ];

  for (const { mode, after } of cases) {
    it(`killed at "${mode}": check reports it, reconcile brings the project to its ${after} state`, async () => {
      const child = await runWorker(mode, root);
      expect({ signal: child.signal, stderr: child.stderr.slice(0, 400) }).toEqual({ signal: KILLED, stderr: expect.any(String) });
      expect(child.signal !== null || child.code !== 0).toBe(true); // it died, it did not exit cleanly
      expect(child.stdout).toContain(`"reached":"${mode}"`);

      // The crash left a journal, and `purix check` says so (and fails).
      expect(listChangeSetJournals(root)).toHaveLength(1);
      const pending = runCheck({ baseDir: root }).sections.find((s) => s.id === "pending-operations")!;
      expect(pending.outcome).toBe("fail");
      expect(pending.items.map((i) => i.subject)).toEqual(["change set chg-kill000001"]);

      // Recovery, exactly as every purix command does it: under the repository lock.
      acquireRepoLock(root);
      await reconcilePendingOperations(root);

      if (after === "old") {
        expect(snapshot()).toEqual({ ...OLD, "src/added.ts": null });
        expect([readManifest("alpha")!.current_version, readManifest("beta")!.current_version]).toEqual([1, 1]);
        expect(readAuditChain().rows).toHaveLength(0);
      } else {
        expect(snapshot()).toEqual(NEW);
        expect([readManifest("alpha")!.current_version, readManifest("beta")!.current_version]).toEqual([2, 2]);
        const records = readAuditChain().rows.map((r) => JSON.parse(r.payload) as Record<string, unknown>);
        expect(records.filter((p) => p["event"] === "component_change").map((p) => [p["component_id"], p["change_set_id"]])).toEqual([["alpha", "chg-kill000001"], ["beta", "chg-kill000001"]]);
        expect(records.filter((p) => p["event"] === "change_set_landed")).toHaveLength(1);
      }
      const { rows, checkpoint } = readAuditChain();
      expect(verifyAuditRows(rows, checkpoint).valid).toBe(true);

      // Sound: no journal, and check is clean again.
      expect(listChangeSetJournals(root)).toHaveLength(0);
      expect(runCheck({ baseDir: root }).sections.find((s) => s.id === "pending-operations")!.outcome).toBe("pass");
    });
  }

  it("a clean run of the same worker (no kill) lands the set, so the kill cases above really cut a landing short", async () => {
    const child = await runWorker("never", root);
    expect(child.signal).toBeNull();
    expect(child.stdout).toContain('"reached":"finished"');
    expect(snapshot()).toEqual(NEW);
    expect([readManifest("alpha")!.current_version, readManifest("beta")!.current_version]).toEqual([2, 2]);
    expect(listChangeSetJournals(root)).toHaveLength(0);
  });
});
