#!/usr/bin/env node
// Sends one real change through the MCP server of a built or INSTALLED Purix CLI and requires it to land on disk.
//
//   node scripts/check-mcp-write.mjs <path to @purix/cli/dist/cli.js>
//
// Why: 0.4.0-beta.6 was published with every MCP commit failing. The handshake, the tool list and the read-only calls all
// worked, so nothing noticed. packages/cli/src/mcp_serve_lock.process.test.ts covers the source tree; this covers the files
// users actually receive, and release-check.mjs runs it against the packed tarballs.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

if (!process.argv[2]) { console.error("usage: node scripts/check-mcp-write.mjs <path to cli.js>"); process.exit(2); }
const cli = resolve(process.argv[2]);
const require = createRequire(import.meta.url);

const base = mkdtempSync(join(tmpdir(), "purix mcp write ü-"));
const proj = join(base, "my project");
const home = join(base, "home");
mkdirSync(join(proj, "node_modules"), { recursive: true });
mkdirSync(home);
const env = { ...process.env, HOME: home, USERPROFILE: home, PURIX_USER_DIR: join(home, "purix-user"), DO_NOT_TRACK: "1", NO_COLOR: "1", PURIX_MCP_AUTO_APPROVE: "1", CLAUDE_PROJECT_DIR: "", GEMINI_PROJECT_DIR: "" };
delete env.PURIX_LLM_PROVIDER;
delete env.OPENAI_API_KEY;

const before = 'export function greet(name: string): string {\n  return "hello " + name;\n}\n';
const after = 'export function greet(name: string): string {\n  return "hi " + name;\n}\n';
writeFileSync(join(proj, "package.json"), JSON.stringify({ name: "proj", version: "1.0.0", type: "module" }));
writeFileSync(join(proj, "tsconfig.json"), JSON.stringify({ compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, noEmit: true, skipLibCheck: true, types: [] }, include: ["*.ts"] }));
writeFileSync(join(proj, "greet.ts"), before);
// The project's own TypeScript, so there is something to type-check with. Copied, not linked: the sandbox reads only the project.
const ts = createRequire(join(dirname(require.resolve("../package.json")), "packages", "core", "package.json")).resolve("typescript/package.json");
cpSync(dirname(ts), join(proj, "node_modules", "typescript"), { recursive: true, dereference: true });

let problem = "";
let client;
try {
  for (const args of [["index"], ["adopt", "greet.ts"]]) {
    const r = spawnSync(process.execPath, [cli, ...args], { cwd: proj, env, encoding: "utf8", timeout: 180_000 });
    if (r.status !== 0) throw new Error(`purix ${args.join(" ")} exited ${r.status}:\n${`${r.stdout}${r.stderr}`.slice(-600)}`);
  }
  client = new Client({ name: "purix-mcp-write-check", version: "1.0.0" }, { capabilities: {} });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, "mcp-serve"], cwd: proj, env, stderr: "ignore" }));
  const reply = await client.callTool({ name: "purix_ingest", arguments: { componentId: "greet", files: [{ path: "greet.ts", content: after }] } }, undefined, { timeout: 180_000 });
  const text = (reply.content ?? []).map((c) => c.text ?? "").join("\n");
  if (reply.isError || !/committed/i.test(text)) problem = `purix_ingest did not report a commit:\n${text.slice(0, 1500)}`;
  else if (readFileSync(join(proj, "greet.ts"), "utf8") !== after) problem = "purix_ingest reported a commit but greet.ts did not change";
  else if (existsSync(join(proj, ".purix", "repo.lock"))) problem = "the server still holds the project lock after the call";
} catch (e) {
  problem = e.message;
} finally {
  await client?.close().catch(() => {});
  try { rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* a temp folder left behind is not a result */ }
}
if (problem) { console.error(`FAIL  a change sent over MCP did not land\n${problem}`); process.exit(1); }
console.log("PASS  a change sent over MCP landed on disk and the project lock was released");
