// WP-4.8: the tool list is deterministic, and a change to the tool surface cannot ship unnoticed. The fingerprint in
// docs/mcp-fingerprint.txt must match the one the server returns; an intended change updates that file in the same commit
// (see docs/MCP_SURFACE.md for what counts as breaking and what each kind of change needs).
import { describe, test } from "node:test";
import { expect } from "expect";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createPurixMcpServer, listPurixTools, toolSurfaceFingerprint } from "./server";

async function listRaw() {
  const server = createPurixMcpServer();
  const client = new Client({ name: "t", version: "0" }, { capabilities: {} });
  const [c, s] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(s), client.connect(c)]);
  const r = await client.listTools();
  await client.close();
  return r;
}

describe("tool list is deterministic", () => {
  test("two list calls return identical bytes, in name order, with no timestamp", async () => {
    const a = JSON.stringify(await listRaw());
    const b = JSON.stringify(await listRaw());
    expect(a).toBe(b);
    const names = (JSON.parse(a).tools as { name: string }[]).map((t) => t.name);
    expect(names).toEqual([...names].sort());
    expect(a).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
  });
});

describe("surface fingerprint file", () => {
  test("docs/mcp-fingerprint.txt holds the fingerprint the server returns", async () => {
    const file = readFileSync(fileURLToPath(new URL("../../../docs/mcp-fingerprint.txt", import.meta.url)), "utf-8");
    const recorded = file.split(/\r?\n/).find((l) => /^[0-9a-f]{16}$/.test(l.trim()))?.trim();
    const live = toolSurfaceFingerprint(listPurixTools());
    expect(`recorded ${recorded}`).toBe(`recorded ${live}`);
  });
});
