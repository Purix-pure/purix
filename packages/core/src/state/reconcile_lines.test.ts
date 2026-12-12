// R8-X S1.6: the lines reconcile prints, pinned before the console calls were folded into one `say`. A reword fails here.
import { describe, it, beforeEach, afterEach, mock } from "node:test";
import { expect } from "expect";
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reconcilePendingOperations } from "./reconcile";
import { acquireRepoLock, releaseRepoLock } from "./repo_lock";
import { closeDb, createPendingOperation, writeManifest } from "../manifest/store";
import { computeSyncHash } from "./hash";
import { safeRmSync } from "../platform/fs_retry.js";
import type { ManifestEntry } from "../manifest/schema";

describe("reconcile: the lines it prints", () => {
  let root = "", cwd = "", opId = "";
  const A0 = "export const a = 0;\n", A1 = "export const a = 1;\n", B0 = "export const b = 0;\n", B1 = "export const b = 1;\n";
  beforeEach(() => {
    cwd = process.cwd();
    root = realpathSync(mkdtempSync(join(tmpdir(), "purix-recl-")));
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src", "a.ts"), A0);
    writeFileSync(join(root, "src", "b.ts"), B0);
    process.chdir(root);
    writeManifest({
      component_id: "alpha", component_type: "module", current_version: 1, schema_version: 4,
      parts: { tools: [], config: {} }, files: ["src/a.ts", "src/b.ts"], depends_on: [], depended_on_by: [], version_history: [],
      verification_status: "pass", last_synced_hash: computeSyncHash([{ path: "src/a.ts", content: A0 }, { path: "src/b.ts", content: B0 }]),
    } as unknown as ManifestEntry);
    opId = createPendingOperation({
      component_id: "alpha", operation: "modify", new_version: 2, contract_changed: false,
      before_snapshot: [{ path: "src/a.ts", content: A0 }, { path: "src/b.ts", content: B0 }],
      after_snapshot: [{ path: "src/a.ts", content: A1 }, { path: "src/b.ts", content: B1 }],
    });
    acquireRepoLock(root);
  });
  afterEach(() => {
    mock.restoreAll();
    releaseRepoLock(root);
    closeDb();
    process.chdir(cwd);
    safeRmSync(root);
  });
  const capture = () => {
    const lines: string[] = [];
    mock.method(console, "error", (...a: unknown[]) => void lines.push(a.join(" ")));
    mock.method(console, "log", (...a: unknown[]) => void lines.push(a.join(" ")));
    return lines;
  };

  it("no write had landed: says the journal entry was cleared", async () => {
    const lines = capture();
    await reconcilePendingOperations(root);
    expect(lines.some((l) => l === "   • alpha: no write had landed — journal entry cleared")).toBe(true);
  });

  it("one of two files written: says it rolled that file back", async () => {
    writeFileSync(join(root, "src", "a.ts"), A1);
    const lines = capture();
    await reconcilePendingOperations(root);
    expect(lines.some((l) => l === "   ↩ alpha: an interrupted write had changed 1 of 2 file(s) — rolled them back to their previous content")).toBe(true);
  });

  it("a file with a third content: refuses, in two lines, naming the journal id", async () => {
    writeFileSync(join(root, "src", "a.ts"), "export const a = 99;\n");
    const lines = capture();
    await reconcilePendingOperations(root);
    expect(lines).toContain(`   ⚠ alpha: on-disk state matches neither the before nor after snapshot (journal id: ${opId}).`);
    expect(lines).toContain("     Something else touched these files during the crash window. Refusing to guess — resolve manually.");
  });
});
