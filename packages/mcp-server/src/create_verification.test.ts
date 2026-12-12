// src/create_verification.test.ts
//
// S1.3 of the master plan (P1): `purix_create` checks a new component the way `purix_modify` checks an edit, in a copy of the project,
// before anything is written. Driven over a real in-memory MCP transport with the REAL TypeScript compiler and the real sandbox; only
// the model is faked (at fetch). What this proves, end to end:
//   - a plan the security gate blocks is stopped, nothing lands on disk, no component is recorded, and no approval is requested;
//   - a plan that does not compile is stopped the same way;
//   - a clean plan lands, the check is on the record, and a component no test exercised stays "pending" with the file listed as not tested.
// Linux only so far: nothing here has run on Windows.
import { describe, test, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createPurixMcpServer } from "./server";
import { closeDb, readManifest } from "@purix/core/manifest/store";
import { listEvents } from "@purix/core/manifest/events";
import { createConfigStore } from "@purix/core/state/config";
import { safeRmSync } from "@purix/core/platform/fs_retry";
import { acquireRepoLock, releaseRepoLock } from "@purix/core/state/repo_lock";

const require = createRequire(import.meta.url);

describe("purix_create verifies the plan before writing it", () => {
  let dir: string;
  let cwd: string;
  let realFetch: typeof fetch;
  let planContent: string;
  const saved: Record<string, string | undefined> = {};

  const create = async (args: Record<string, unknown>): Promise<string> => {
    const server = createPurixMcpServer();
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "t", version: "1" }, { capabilities: {} });
    await Promise.all([server.connect(st), client.connect(ct)]);
    try {
      const res = await client.callTool({ name: "purix_create", arguments: args });
      return (res.content as Array<{ text?: string }>)[0]?.text ?? "";
    } finally {
      await client.close();
    }
  };

  beforeEach(() => {
    cwd = process.cwd();
    dir = mkdtempSync(join(tmpdir(), "purix-mcp-create-verify-"));
    process.chdir(dir);
    for (const k of ["PURIX_MCP_AUTO_APPROVE", "PURIX_LLM_PROVIDER", "OPENAI_API_KEY", "PURIX_USER_DIR"]) saved[k] = process.env[k];
    process.env.PURIX_MCP_AUTO_APPROVE = "1";
    process.env.PURIX_LLM_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "test_openai_key";
    process.env.PURIX_USER_DIR = mkdtempSync(join(tmpdir(), "purix-mcp-create-user-"));
    realFetch = globalThis.fetch;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = typeof init?.body === "string" ? init.body : "";
      if (!body) return new Response(JSON.stringify({ objects: [] }), { status: 200 });
      const plan = { component_id: "widget", component_type: "module", files: [{ path: "widget.ts", purpose: "the widget", starter_content: planContent }], depends_on: [] };
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(plan) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 });
    }) as typeof fetch;

    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "proj", version: "1.0.0", type: "module" }));
    writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, noEmit: true, skipLibCheck: true, types: [] }, include: ["*.ts"] }));
    cpSync(realpathSync(dirname(require.resolve("typescript/package.json"))), join(dir, "node_modules", "typescript"), { recursive: true });
    writeFileSync(join(dir, ".gitignore"), "node_modules\n");
    createConfigStore(dir).set("language", "typescript");
    // A registered approver: without one the in-memory server (which, unlike the stdio server, does not lock prompts) would wait on stdin.
    mkdirSync(join(dir, ".purix"), { recursive: true });
    writeFileSync(join(dir, ".purix", "authorized_operators.json"), JSON.stringify({ authorized: [userInfo().username] }));
    acquireRepoLock(dir); // the CLI takes this at start-up for the server process; the other MCP tests take it by hand too
  });

  afterEach(() => {
    try { releaseRepoLock(dir); } catch { /* not held */ }
    closeDb();
    process.chdir(cwd);
    safeRmSync(dir);
    globalThis.fetch = realFetch;
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  });

  test("a plan the security gate blocks writes nothing, records nothing and asks nobody", async () => {
    planContent = 'export function find(db: { query(s: string): unknown }, userInput: string) {\n  return db.query("SELECT * FROM users WHERE name = " + userInput);\n}\n';
    const text = await create({ name: "widget", intent: "a lookup helper" });
    expect(text).toContain("Nothing was written");
    expect(text).toContain("did not pass verification");
    expect(text).toMatch(/injection|Security gate/i);
    expect(existsSync(join(dir, "widget.ts"))).toBe(false);
    expect(readManifest("widget")).toBeFalsy();
  });

  test("a plan that does not compile writes nothing and shows the compiler's message", async () => {
    planContent = "export const n: number = 'not a number';\n";
    const text = await create({ name: "widget", intent: "a number" });
    expect(text).toContain("Nothing was written");
    expect(text).toMatch(/TS\d{4}/);
    expect(existsSync(join(dir, "widget.ts"))).toBe(false);
    expect(readManifest("widget")).toBeFalsy();
  });

  test("a clean plan lands; with no test to exercise it the component stays 'pending' and the file is on the record as not tested", async () => {
    planContent = "export const widgetCount = 3;\n";
    const text = await create({ name: "widget", intent: "a counter" });
    expect(text).toContain('"widget" created');
    expect(existsSync(join(dir, "widget.ts"))).toBe(true);
    expect(readManifest("widget")?.verification_status).toBe("pending");
    expect(text).toMatch(/Not tested/);

    const passes = listEvents({ kind: "verification_pass" }).filter((e) => e.component_id === "widget");
    expect(passes.length).toBe(1);
    expect(passes[0]!.operation).toBe("create");
    expect(passes[0]!.detail.stage).toBe("create_sandbox");
    expect(JSON.stringify(passes[0]!.detail.not_tested ?? null)).toContain("widget.ts");
  });

  test("a dry run whose check cannot run (no compiler installed) still shows the plan, says it was not checked, and a real create stops", async () => {
    safeRmSync(join(dir, "node_modules"));
    planContent = "export const widgetCount = 3;\n";
    const dry = await create({ name: "widget", intent: "a counter", dryRun: true });
    expect(dry).toContain("Proposed component: widget");
    expect(dry).toMatch(/Not checked:/);
    expect(existsSync(join(dir, "widget.ts"))).toBe(false);

    const real = await create({ name: "widget", intent: "a counter" });
    expect(real).toContain("Nothing was written");
    expect(existsSync(join(dir, "widget.ts"))).toBe(false);
    expect(readManifest("widget")).toBeFalsy();
  });
});
