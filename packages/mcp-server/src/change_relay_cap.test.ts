// A whole delegated purix_change call whose inner purix_modify reports more than 20 not-tested files (WP-5.1 follow-up).
// result_exposure.test.ts pins the pieces (the cap in finalizeToolResult, and the `listsCut` flag going in). This one runs the delegation:
// purix_change -> purix_modify -> relayInnerOutcome -> the outer structuredContent. The LLM provider is faked at fetch() and `tsc` is a fake
// that exits 0; nothing touches a network. Linux only; simulated payloads; not a real model.
import { describe, test, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createPurixMcpServer } from "./server";
import { closeDb, writeManifest } from "@purix/core/manifest/store";
import type { ManifestEntry } from "@purix/core/manifest/schema";
import { lockPrompts, unlockPromptsForTests } from "@purix/core/cli-io/confirm";
import { safeRmSync } from "@purix/core/platform/fs_retry";
import { decideApproval } from "@purix/core/approvals/pending";
import { acquireRepoLock, releaseRepoLock } from "@purix/core/state/repo_lock";

const FILES = 25; // more than the 20 names a result may list
const names = Array.from({ length: FILES }, (_, i) => `part${String(i).padStart(2, "0")}.ts`);

const entry = (): ManifestEntry => ({
  component_id: "bulk", component_type: "module", current_version: 1, schema_version: 3,
  parts: { tools: [], config: {} }, files: names, depends_on: [], depended_on_by: [], version_history: [],
  verification_status: "pass", last_synced_hash: "abc", language: "typescript",
});

describe("purix_change: a list cut by the inner call is still cut and flagged on the outer result", () => {
  let tmpDir: string;
  let userDir: string;
  let oldCwd: string;
  let savedUserDir: string | undefined;
  let originalFetch: typeof fetch;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "purix-mcp-relay-"));
    userDir = mkdtempSync(join(tmpdir(), "purix-mcp-relay-user-"));
    savedUserDir = process.env.PURIX_USER_DIR;
    process.env.PURIX_USER_DIR = userDir;
    oldCwd = process.cwd();
    process.chdir(tmpDir);
    // As in `purix mcp-serve`: the repository lock is held (the writer refuses without it) and prompts are locked (stdin and stdout carry the protocol).
    acquireRepoLock(tmpDir);
    lockPrompts("test: protocol host");
    process.env.PURIX_LLM_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "test_key";
    mkdirSync(join(tmpDir, "node_modules", ".bin"), { recursive: true });
    writeFileSync(join(tmpDir, "node_modules", ".bin", "tsc"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    writeFileSync(join(tmpDir, "node_modules", ".bin", "tsc.cmd"), "@echo off\r\nexit /b 0\r\n");
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ devDependencies: { "@types/node": "*" } }));
    for (const n of names) writeFileSync(join(tmpDir, n), `export const v = 0; // ${n}\n`);
    writeManifest(entry());
    originalFetch = globalThis.fetch;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = typeof init?.body === "string" ? init.body : "";
      if (!body) return new Response(JSON.stringify({ objects: [] }), { status: 200 });
      const ok = (obj: unknown) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(obj) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 });
      if (body.includes("first step of a code-modification tool")) return ok({ explicit_instruction: "fixture interpretation", assumptions: [] });
      // One edit in each of the 25 files, so the check reports 25 changed files that no test covers.
      return ok({
        operation: "modify_code", contract_changing: false, confidence: 0.95, reasoning: "fixture",
        edits: names.map((path) => ({ path, kind: "prompt_text", old_text: "export const v = 0;", new_text: "export const v = 1;" })),
        suspicious_injected_instruction: false, is_new_capability: false,
      });
    });
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    unlockPromptsForTests();
    releaseRepoLock(tmpDir);
    closeDb();
    process.chdir(oldCwd);
    safeRmSync(tmpDir);
    safeRmSync(userDir);
    if (savedUserDir === undefined) delete process.env.PURIX_USER_DIR;
    else process.env.PURIX_USER_DIR = savedUserDir;
  });

  test("an approved purix_change over a 25-file change lists 20 names and says it was cut", async () => {
    const [a, b] = InMemoryTransport.createLinkedPair();
    const server = createPurixMcpServer();
    const client = new Client({ name: "t", version: "1" });
    await Promise.all([server.connect(a), client.connect(b)]);
    type Result = { isError?: boolean; content: { text: string }[]; structuredContent?: { status?: string; notTested?: string[]; truncated?: boolean } };
    const args = { intent: "raise v to 1 in every part", componentId: "bulk" };

    // First call: the person's approval is needed, so nothing is written and no list is reported yet.
    const first = (await client.callTool({ name: "purix_change", arguments: args })) as Result;
    expect(first.structuredContent?.status).toBe("held_for_approval");
    const id = /apr-[0-9a-f]{12}/.exec(first.content[0]?.text ?? "")?.[0] ?? "";
    expect(id).not.toBe("");
    expect(decideApproval(tmpDir, id, "approved").ok).toBe(true);

    // Second call, same arguments: purix_change delegates to purix_modify, which applies the stored result and reports 25 files no test covered.
    const second = (await client.callTool({ name: "purix_change", arguments: args })) as Result;
    await client.close();
    const sc = second.structuredContent ?? {};
    expect({ status: sc.status, text: second.content[0]?.text.slice(0, 300), notTested: sc.notTested?.length }).toMatchObject({ status: "applied", notTested: 20 });
    expect(sc.truncated).toBe(true);
    expect(sc.notTested!.every((n) => names.includes(n))).toBe(true);
  });
});
