// A writer waits for a live holder for longer than a slow disk can keep the lock busy. The former limit (100 attempts, about
// 2 s on Linux) failed two concurrent writers on a Windows CI runner.
import { describe, it } from "node:test";
import { expect } from "expect";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createConfigStoreInDir } from "./config.js";
import { safeRmSync } from "../platform/fs_retry.js";

describe("config lock: a live holder that is slow to release", { timeout: 60_000 }, () => {
  it("is waited for, and the write lands", async () => {
    const dir = mkdtempSync(join(tmpdir(), "purix-config-wait-"));
    const lock = join(dir, "config.lock");
    mkdirSync(lock);
    // Another process holds the lock and releases it after 4 s; set() blocks this thread, so it cannot be released from here.
    const script = `const fs=require("fs");const lock=process.argv[1];fs.writeFileSync(lock+"/holder.json",JSON.stringify({pid:process.pid}));process.stdout.write("held");setTimeout(()=>fs.rmSync(lock,{recursive:true,force:true}),4000)`;
    const holder = spawn(process.execPath, ["-e", script, lock], { stdio: ["ignore", "pipe", "inherit"] });
    try {
      await new Promise((resolve) => holder.stdout.once("data", resolve));
      const store = createConfigStoreInDir(dir);
      store.set("k", "v");
      expect(store.get("k")).toBe("v");
      expect(existsSync(lock)).toBe(false);
    } finally {
      holder.kill();
      safeRmSync(dir);
    }
  });
});
