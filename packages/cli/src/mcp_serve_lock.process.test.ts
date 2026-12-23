// `purix mcp-serve` as a REAL process. The CLI releases the project lock after a command's action returns, and this command's action
// returns as soon as the server has connected. The server held no lock from then on, so every change over MCP was refused at commit
// ("This process no longer holds the repository lock"). Tests that call the server in-process and take the lock by hand could not see it.
import { after, before, describe, it } from "node:test";
import { expect } from "expect";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { safeRmSync } from "@purix/core/platform/fs_retry";

const require = createRequire(import.meta.url);
const cli = ["--import", pathToFileURL(require.resolve("tsx")).href, join(import.meta.dirname, "cli.ts")];

describe("purix mcp-serve takes the project lock for each writing call", () => {
  let base = "";
  let proj = "";
  let env: Record<string, string> = {};
  before(() => {
    base = mkdtempSync(join(tmpdir(), "purix-serve-lock-"));
    proj = join(base, "proj");
    const home = join(base, "home");
    for (const d of [proj, home]) mkdirSync(d);
    env = { ...(process.env as Record<string, string>), HOME: home, USERPROFILE: home, PURIX_USER_DIR: join(home, "purix-user"), DO_NOT_TRACK: "1", PURIX_MCP_AUTO_APPROVE: "1" };
    delete env.PURIX_LLM_PROVIDER;
    delete env.OPENAI_API_KEY;
    writeFileSync(join(proj, "package.json"), JSON.stringify({ name: "proj", version: "1.0.0", type: "module" }));
    writeFileSync(join(proj, "greet.ts"), 'export function greet(name: string): string {\n  return "hello " + name;\n}\n');
    writeFileSync(join(proj, "tsconfig.json"), JSON.stringify({ compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, noEmit: true, skipLibCheck: true, types: [] }, include: ["*.ts"] }));
    // The project's own TypeScript, so the gate has something to type-check with. Copied, not linked: the sandbox reads only the project.
    mkdirSync(join(proj, "node_modules"));
    cpSync(join(require.resolve("typescript/package.json"), ".."), join(proj, "node_modules", "typescript"), { recursive: true, dereference: true });
    for (const a of [["index"], ["adopt", "greet.ts"]]) {
      const r = spawnSync(process.execPath, [...cli, ...a], { cwd: proj, env, encoding: "utf8", timeout: 120_000 });
      expect({ a, status: r.status, err: r.status === 0 ? "" : r.stderr }).toEqual({ a, status: 0, err: "" });
    }
  });
  after(() => safeRmSync(base, { recursive: true, force: true }));

  it("lands a change, holds no lock between calls, and lets another command write meanwhile", async () => {
    const client = new Client({ name: "lock-test", version: "1" });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [...cli, "mcp-serve"], cwd: proj, env, stderr: "ignore" }));
    try {
      const next = 'export function greet(name: string): string {\n  return "hi " + name;\n}\n';
      const reply = await client.callTool({ name: "purix_ingest", arguments: { componentId: "greet", files: [{ path: "greet.ts", content: next }] } }, undefined, { timeout: 120_000 });
      const text = (reply.content as Array<{ text: string }>).map((c) => c.text).join("\n");
      expect(text).toContain("committed");
      expect(readFileSync(join(proj, "greet.ts"), "utf8")).toBe(next);
      expect(existsSync(join(proj, ".purix", "repo.lock"))).toBe(false);
      const other = spawnSync(process.execPath, [...cli, "index"], { cwd: proj, env, encoding: "utf8", timeout: 120_000 });
      expect(other.status).toBe(0);
    } finally {
      await client.close();
    }
  });
});
