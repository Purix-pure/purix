// Commands that only report must not be stopped by a busy repository lock (they are in READ_ONLY_COMMANDS).
import { describe, it } from "node:test";
import { expect } from "expect";
import { spawn, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeRmSync } from "@purix/core/platform/fs_retry";
import { closeDb } from "@purix/core/manifest/store";
import { recordEvent } from "@purix/core/manifest/events";

const require = createRequire(import.meta.url);
const tsxLoader = pathToFileURL(require.resolve("tsx")).href;
const CLI = join(import.meta.dirname, "cli.ts");

function run(root: string, home: string, ...args: string[]): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ["--import", tsxLoader, CLI, ...args], { cwd: root, env: { ...process.env, HOME: home, USERPROFILE: home } });
    let out = "", err = "";
    p.stdout.on("data", (d: Buffer) => (out += d.toString()));
    p.stderr.on("data", (d: Buffer) => (err += d.toString()));
    p.on("close", (code) => resolve({ code, out, err }));
  });
}

describe("report-only commands while the repository lock is busy", { timeout: 120_000 }, () => {
  it("hooks status, hooks doctor, waive list and migration list do not ask for the lock", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "purix-report-lock-")));
    const home = `${root}-home`;
    const prev = process.cwd();
    process.chdir(root);
    let holder: ChildProcess | undefined;
    try {
      recordEvent("verification_pass", { component_id: "alpha", detail: { isolation: "none" } }); // creates the store
      closeDb();
      holder = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
      const now = new Date().toISOString();
      mkdirSync(join(root, ".purix"), { recursive: true });
      writeFileSync(join(root, ".purix", "repo.lock"), JSON.stringify({ pid: holder.pid, timestamp: now, updatedAt: now, token: "live-operation" }));

      for (const args of [["hooks", "status"], ["hooks", "doctor"], ["waive", "list"], ["migration", "list"]]) {
        const r = await run(root, home, ...args);
        expect(`${args.join(" ")}: ${r.err}`).not.toMatch(/locked/i);
      }
      expect((await run(root, home, "waive", "list")).code).toBe(0);
      expect((await run(root, home, "migration", "list")).code).toBe(0);
    } finally {
      holder?.kill();
      process.chdir(prev);
      safeRmSync(root);
      safeRmSync(home);
    }
  });
});
