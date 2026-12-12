import { describe, it } from "node:test";
import { expect } from "expect";
import { mkdtempSync, existsSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command } from "commander";
import { registerWaiveCommand } from "./waive.js";

async function run(args: string[]): Promise<{ out: string; err: string; code: number | undefined }> {
  const out: string[] = [];
  const err: string[] = [];
  const log = console.log, error = console.error;
  console.log = (...a: unknown[]) => void out.push(a.join(" "));
  console.error = (...a: unknown[]) => void err.push(a.join(" "));
  const saved = process.exitCode;
  process.exitCode = undefined;
  try {
    const program = new Command().exitOverride();
    registerWaiveCommand(program);
    await program.parseAsync(["node", "purix", "waive", ...args]);
    return { out: out.join("\n"), err: err.join("\n"), code: process.exitCode as number | undefined };
  } finally {
    console.log = log; console.error = error;
    const code = process.exitCode;
    process.exitCode = saved;
    void code;
  }
}

describe("purix waive", () => {
  it("add, list and remove against a real project folder and the real audit chain", async () => {
    const cwd = process.cwd();
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "waive-cli-")));
    process.chdir(dir);
    try {
      const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
      const added = await run(["add", "--rule", "licence", "--reason", "approved by legal", "--owner", "ana", "--expires", day]);
      expect(added.out).toContain("added");
      expect(existsSync(join(dir, "purix.waivers.json"))).toBe(true);
      const listed = await run(["list"]);
      expect(listed.out).toContain("active");
      expect(listed.out).toContain("ana");
      const refused = await run(["add", "--rule", "secret", "--reason", "x", "--owner", "ana", "--expires", day]);
      expect(refused.err).toContain("cannot be waived");
      const id = /w-[a-z0-9]+/.exec(added.out)?.[0] ?? "";
      expect((await run(["remove", id])).out).toContain("removed");
      expect((await run(["list"])).out).toContain("No waivers");
    } finally {
      const { closeDb } = await import("@purix/core/manifest/store");
      closeDb();
      process.chdir(cwd);
    }
  });
});
