// WP-4.1 (MC-2), provisional until PD-10: the verdict tools declare an outputSchema and every result of theirs, errors included,
// carries a status that matches it. The whole suite also checks each real result against its schema through
// scripts/output_contract_preload.mjs; this file pins the list of tools, the closed status set and the edge results.
import { describe, test, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createPurixMcpServer, finalizeToolResult, listPurixTools } from "./server";
import { CHANGE_STATUSES, APPROVAL_STATES } from "./outcome";
import { closeDb } from "@purix/core/manifest/store";
import { safeRmSync } from "@purix/core/platform/fs_retry";

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
const tools = listPurixTools() as unknown as { name: string; outputSchema?: { properties: Record<string, { enum?: string[] }>; required: string[] } }[];

let tmpDir: string, userDir: string, oldCwd: string, saved: string | undefined;
beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), "purix-out-")); userDir = mkdtempSync(join(tmpdir(), "purix-out-user-"));
  saved = process.env.PURIX_USER_DIR; process.env.PURIX_USER_DIR = userDir; oldCwd = process.cwd(); process.chdir(tmpDir);
});
afterEach(() => {
  closeDb(); process.chdir(oldCwd); safeRmSync(tmpDir); safeRmSync(userDir);
  if (saved === undefined) delete process.env.PURIX_USER_DIR; else process.env.PURIX_USER_DIR = saved;
});

async function call(name: string, args: Record<string, unknown>) {
  const server = createPurixMcpServer();
  const client = new Client({ name: "t", version: "0" }, { capabilities: {} });
  const [c, s] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(s), client.connect(c)]);
  const r = await client.callTool({ name, arguments: args });
  await client.close();
  return r;
}

describe("which tools declare an output schema", () => {
  test("the four change tools and the approval status tool, and no other", () => {
    expect(tools.filter((t) => t.outputSchema).map((t) => t.name).sort()).toEqual(["purix_approval_status", "purix_change", "purix_create", "purix_ingest", "purix_modify"]);
  });
  test("the status set is closed and the schemas use it", () => {
    expect([...CHANGE_STATUSES]).toEqual(["applied", "held_for_approval", "refused", "dry_run", "failed"]);
    expect(tools.find((t) => t.name === "purix_modify")!.outputSchema!.properties.status!.enum).toEqual([...CHANGE_STATUSES]);
    expect(tools.find((t) => t.name === "purix_approval_status")!.outputSchema!.properties.state!.enum).toEqual([...APPROVAL_STATES]);
    for (const t of tools.filter((x) => x.outputSchema)) expect(t.outputSchema!.required).toContain("covers");
  });
});

describe("what finalizeToolResult puts in structuredContent", () => {
  test("an error is failed; a call that recorded nothing applied nothing and is refused", () => {
    expect(finalizeToolResult("purix_modify", { ...text("boom"), isError: true }).structuredContent.status).toBe("failed");
    expect(finalizeToolResult("purix_modify", text("No such component")).structuredContent.status).toBe("refused");
  });
  test("a recorded outcome carries its fields, and empty lists are left out", () => {
    const held = finalizeToolResult("purix_change", text("waiting"), { outcome: { status: "held_for_approval", approvalId: "apr-0123456789ab" } }).structuredContent;
    expect(held).toMatchObject({ status: "held_for_approval", approvalId: "apr-0123456789ab" });
    const applied = finalizeToolResult("purix_ingest", text("done"), { outcome: { status: "applied", notTested: ["a.ts"], notChecked: [] } }).structuredContent;
    expect(applied.notTested).toEqual(["a.ts"]);
    expect("notChecked" in applied).toBe(false);
  });
  test("tools without an output schema get no verdict fields, only covers", () => {
    const sc = finalizeToolResult("purix_status", text("{}"), { outcome: { status: "applied" } }).structuredContent;
    expect(Object.keys(sc)).toEqual(["covers"]);
  });
});

describe("through a real call", () => {
  test("an unknown approval id reads not_found with the id the agent asked about", async () => {
    const r = await call("purix_approval_status", { id: "apr-000000000000" });
    expect(r.structuredContent).toMatchObject({ state: "not_found", id: "apr-000000000000" });
  });
  test("a refused input is an error result whose status is failed", async () => {
    const r = await call("purix_modify", { componentId: "x", instruction: "y".repeat(5000) });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({ status: "failed" });
  });
  test("a component that does not exist is refused, nothing recorded as applied", async () => {
    const r = await call("purix_modify", { componentId: "no-such", instruction: "do something" });
    expect((r.structuredContent as { status: string }).status).not.toBe("applied");
  });
});
