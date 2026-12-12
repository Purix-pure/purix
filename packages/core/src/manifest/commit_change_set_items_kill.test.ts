// R5-N1 / S5.8, the hard requirement of master plan section 8: a REAL process is killed in the middle of landing a MIXED set (one modify,
// one create, one adopt), at every point of the landing including inside the database transaction, and `purix check` then
// `purix reconcile` bring the project to a sound state. No mocks: the child is a separate node process that kills itself with SIGKILL.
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

const WORKER = join(import.meta.dirname, "commit_change_set_items_worker.ts");
const ID = "chg-mixed000001";
const OLD_A = "export const a = 0;\n";
const NEW: Record<string, string | null> = { "src/a.ts": "export const a = 1;\n", "src/g1.ts": "export const g1 = 1;\n", "src/g2.ts": "export const g2 = 2;\n", "src/legacy.ts": "export const legacy = 0;\n" };
const OLD: Record<string, string | null> = { "src/a.ts": OLD_A, "src/g1.ts": null, "src/g2.ts": null, "src/legacy.ts": "export const legacy = 0;\n" };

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

describe("a real process killed in the middle of landing a mixed set (modify + create + adopt)", () => {
  let root: string;
  let cwd: string;
  const read = (p: string): string | null => (existsSync(join(root, p)) ? readFileSync(join(root, p), "utf8") : null);
  const snapshot = (): Record<string, string | null> => Object.fromEntries(Object.keys(NEW).map((p) => [p, read(p)]));
  const versions = (): (number | null)[] => ["alpha", "gamma", "legacy"].map((id) => readManifest(id)?.current_version ?? null);

  beforeEach(() => {
    cwd = process.cwd();
    root = realpathSync(mkdtempSync(join(tmpdir(), "purix-mixkill-")));
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src/a.ts"), OLD_A);
    writeFileSync(join(root, "src/legacy.ts"), OLD["src/legacy.ts"]!);
    process.chdir(root);
    writeManifest({ component_id: "alpha", component_type: "module", current_version: 1, schema_version: 4, parts: { tools: [], config: {} }, files: ["src/a.ts"], depends_on: [], depended_on_by: [], version_history: [], verification_status: "pass", last_synced_hash: computeSyncHash([{ path: "src/a.ts", content: OLD_A }]) } as unknown as ManifestEntry);
  });
  afterEach(() => {
    try { releaseRepoLock(root); } catch { /* the dead child's lock is taken over by the next acquire */ }
    closeDb();
    process.chdir(cwd);
    safeRmSync(root);
  });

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

      expect(listChangeSetJournals(root)).toHaveLength(1);
      const pending = runCheck({ baseDir: root }).sections.find((s) => s.id === "pending-operations")!;
      expect(pending.outcome).toBe("fail");
      expect(pending.items.map((i) => i.subject)).toEqual([`change set ${ID}`]);

      acquireRepoLock(root);
      await reconcilePendingOperations(root);

      if (after === "old") {
        expect(snapshot()).toEqual(OLD);
        expect(versions()).toEqual([1, null, null]);
        expect(readAuditChain().rows).toHaveLength(0);
      } else {
        expect(snapshot()).toEqual(NEW);
        expect(versions()).toEqual([2, 1, 1]);
        const records = readAuditChain().rows.map((r) => JSON.parse(r.payload) as Record<string, unknown>);
        expect(records.filter((p) => p["event"] === "component_change").map((p) => [p["component_id"], p["kind"], p["change_set_id"]])).toEqual([["alpha", "modify", ID], ["gamma", "create", ID], ["legacy", "adopt", ID]]);
        expect(records.filter((p) => p["event"] === "change_set_landed")).toHaveLength(1);
      }
      const { rows, checkpoint } = readAuditChain();
      expect(verifyAuditRows(rows, checkpoint).valid).toBe(true);
      expect(listChangeSetJournals(root)).toHaveLength(0);
      expect(runCheck({ baseDir: root }).sections.find((s) => s.id === "pending-operations")!.outcome).toBe("pass");
    });
  }

  it("a created file someone edited after the crash is NEVER removed: recovery touches nothing and keeps the journal for a person", async () => {
    const child = await runWorker("after-3-files", root);
    expect(child.signal).toBe(KILLED);
    expect(child.signal !== null || child.code !== 0).toBe(true);
    writeFileSync(join(root, "src/g1.ts"), "// my own work, written after the crash\n");
    acquireRepoLock(root);
    await reconcilePendingOperations(root);
    expect(read("src/g1.ts")).toBe("// my own work, written after the crash\n");
    expect(read("src/g2.ts")).toBe(NEW["src/g2.ts"]); // nothing was touched, not even the file that matched
    expect(read("src/a.ts")).toBe(NEW["src/a.ts"]);
    expect(listChangeSetJournals(root)).toHaveLength(1);
    expect(versions()).toEqual([1, null, null]);
  });

  it("a clean run of the same worker (no kill) lands the whole mixed set, so the kill cases really cut a landing short", async () => {
    const child = await runWorker("never", root);
    expect(child.signal).toBeNull();
    expect(child.stdout).toContain('"reached":"finished","ok":true');
    expect(snapshot()).toEqual(NEW);
    expect(versions()).toEqual([2, 1, 1]);
    expect(listChangeSetJournals(root)).toHaveLength(0);
  });
});
