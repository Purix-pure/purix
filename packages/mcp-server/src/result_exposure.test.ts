// WP-5.1 follow-up: repository-controlled lists in MCP results are bounded and scrubbed.
import { test, describe, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createPurixMcpServer, finalizeToolResult } from "./server";
import { closeDb } from "@purix/core/manifest/store";
import { safeRmSync } from "@purix/core/platform/fs_retry";

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
// Built at run time so no secret-shaped literal sits in the source.
const fakeKey = "AKIA" + "ABCDEFGHIJKLMNOP";

describe("notTested and notChecked in structuredContent", () => {
  for (const field of ["notTested", "notChecked"] as const) {
    test(`${field}: at most 20 names of at most 200 characters, and the cut is flagged`, () => {
      const names = Array.from({ length: 3000 }, (_, i) => `src/${"x".repeat(300)}${i}.ts`);
      const sc = finalizeToolResult("purix_modify", text("done"), { outcome: { status: "applied", [field]: names } }).structuredContent;
      expect(sc[field]!.length).toBe(20);
      expect(sc[field]!.every((n) => n.length <= 200)).toBe(true);
      expect(sc.truncated).toBe(true);
    });
  }
  test("a secret-shaped path is redacted", () => {
    const sc = finalizeToolResult("purix_ingest", text("done"), { outcome: { status: "applied", notTested: [`src/${fakeKey}.ts`] } }).structuredContent;
    expect(sc.notTested![0]).not.toContain(fakeKey);
  });
  test("a short list is unchanged and not flagged", () => {
    const sc = finalizeToolResult("purix_modify", text("done"), { outcome: { status: "applied", notTested: ["a.ts", "b.ts"] } }).structuredContent;
    expect(sc.notTested).toEqual(["a.ts", "b.ts"]);
    expect("truncated" in sc).toBe(false);
  });
  test("a cut made by an inner call is still flagged on the outer result", () => {
    const sc = finalizeToolResult("purix_change", text("done"), { outcome: { status: "applied", notTested: ["a.ts"], listsCut: true } }).structuredContent;
    expect(sc.truncated).toBe(true);
  });
});

describe("purix_index", () => {
  let dir: string, userDir: string, oldCwd: string, saved: string | undefined;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "purix-exp-"));
    userDir = mkdtempSync(join(tmpdir(), "purix-exp-user-"));
    saved = process.env.PURIX_USER_DIR;
    process.env.PURIX_USER_DIR = userDir;
    oldCwd = process.cwd();
    process.chdir(dir);
  });
  afterEach(() => {
    closeDb();
    process.chdir(oldCwd);
    safeRmSync(dir);
    safeRmSync(userDir);
    if (saved === undefined) delete process.env.PURIX_USER_DIR;
    else process.env.PURIX_USER_DIR = saved;
  });

  test("returns the count and not the symbols or their signatures", async () => {
    mkdirSync(join(dir, "src"));
    writeFileSync(join(dir, "src", "a.ts"), "export function hostileSymbolName(x: number) { return x; }\n");
    const [a, b] = InMemoryTransport.createLinkedPair();
    const server = createPurixMcpServer();
    const client = new Client({ name: "t", version: "1" });
    await Promise.all([server.connect(a), client.connect(b)]);
    const r = (await client.callTool({ name: "purix_index", arguments: {} })) as { content: { text: string }[] };
    await client.close();
    const body = r.content[0]!.text;
    expect(body).toContain('"componentCount": 1');
    expect(body).not.toContain('"components"');
    expect(body).not.toContain("hostileSymbolName");
  });
});
