// The server must take the project lock itself for a writing tool call. Its other tests take the lock by hand, which is how a
// server that held no lock (so every commit was refused) passed them. Nothing here takes it.
import { describe, test, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { existsSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeRmSync } from "@purix/core/platform/fs_retry";
import { closeDb } from "@purix/core/manifest/store";
import { withProjectLock } from "./project_lock";
import { isRepoLockHeld } from "@purix/core/state/repo_lock";

describe("the project lock around a writing tool call", () => {
  let dir: string;
  let cwd: string;
  beforeEach(() => {
    cwd = process.cwd();
    dir = realpathSync(mkdtempSync(join(tmpdir(), "purix-mcp-lock-")));
    process.chdir(dir);
  });
  afterEach(() => {
    closeDb();
    process.chdir(cwd);
    safeRmSync(dir, { recursive: true, force: true });
  });
  const lockFile = () => join(dir, ".purix", "repo.lock");

  test("is held during the call and gone after it, also when the call throws", async () => {
    expect(await withProjectLock("purix_index", async () => isRepoLockHeld())).toBe(true);
    expect(existsSync(lockFile())).toBe(false);
    await expect(withProjectLock("purix_index", async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(existsSync(lockFile())).toBe(false);
  });

  test("a call made inside another does not wait on itself, and calls run one at a time", async () => {
    const seen: string[] = [];
    await Promise.all([
      withProjectLock("purix_change", async () => {
        await withProjectLock("purix_create", async () => { seen.push("inner"); });
        await new Promise((r) => setTimeout(r, 20));
        seen.push("first");
      }),
      withProjectLock("purix_index", async () => { seen.push("second"); }),
    ]);
    expect(seen).toEqual(["inner", "first", "second"]);
  });

  test("refuses while another live process holds it", async () => {
    await withProjectLock("purix_index", async () => undefined);
    const now = new Date().toISOString();
    writeFileSync(lockFile(), JSON.stringify({ pid: process.ppid, timestamp: now, updatedAt: now, token: "other" }));
    await expect(withProjectLock("purix_index", async () => "ran")).rejects.toThrow("locked by active process");
  });

  test("creates no state for a tool that has nothing to write there", async () => {
    await withProjectLock("purix_modify", async () => undefined);
    expect(existsSync(join(dir, ".purix"))).toBe(false);
  });
});
