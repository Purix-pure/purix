// WP-4.2 (MC-3): every free-text input a tool declares has a length limit, the limit a client sees is the limit the server
// enforces, the two `languages` inputs have one shape, and the inputs an agent is likely to guess wrong carry an example.
import { describe, test, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createPurixMcpServer, listPurixTools } from "./server";
import { INPUT_LIMITS, checkDeclaredInputLimits } from "./input_limits";
import { closeDb } from "@purix/core/manifest/store";
import { AGENT_NOTE_MAX_CHARS } from "@purix/core/manifest/memory";
import { safeRmSync } from "@purix/core/platform/fs_retry";

type Prop = { type?: string; maxLength?: number; enum?: string[]; items?: Prop; maxItems?: number; examples?: unknown[]; description?: string };
const tools = listPurixTools() as unknown as { name: string; inputSchema: { properties?: Record<string, Prop> } }[];
const propsOf = (name: string): Record<string, Prop> => tools.find((t) => t.name === name)!.inputSchema.properties ?? {};

let tmpDir: string;
let userDir: string;
let oldCwd: string;
let savedUserDir: string | undefined;
beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), "purix-mcp-limits-"));
  userDir = mkdtempSync(join(tmpdir(), "purix-mcp-limits-user-"));
  savedUserDir = process.env.PURIX_USER_DIR;
  process.env.PURIX_USER_DIR = userDir;
  oldCwd = process.cwd();
  process.chdir(tmpDir);
});
afterEach(() => {
  closeDb();
  process.chdir(oldCwd);
  safeRmSync(tmpDir);
  safeRmSync(userDir);
  if (savedUserDir === undefined) delete process.env.PURIX_USER_DIR;
  else process.env.PURIX_USER_DIR = savedUserDir;
});

async function call(name: string, args: Record<string, unknown>) {
  const server = createPurixMcpServer();
  const client = new Client({ name: "t", version: "0" }, { capabilities: {} });
  const [c, s] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(s), client.connect(c)]);
  const r = await client.callTool({ name, arguments: args });
  await client.close();
  return { isError: r.isError === true, text: (r.content as Array<{ text?: string }>).map((x) => x.text ?? "").join("\n") };
}

describe("every free-text input declares a limit", () => {
  test("each string property has maxLength (or is a closed enum), and each string array bounds its items and its length", () => {
    const missing: string[] = [];
    for (const t of tools) {
      for (const [field, p] of Object.entries(t.inputSchema.properties ?? {})) {
        if (p.type === "string" && p.enum === undefined && !(typeof p.maxLength === "number" && p.maxLength > 0)) missing.push(`${t.name}.${field}`);
        if (p.type === "array") {
          if (p.items?.type === "string" && !(typeof p.items.maxLength === "number" && p.items.maxLength > 0)) missing.push(`${t.name}.${field}[] item`);
          if (typeof p.maxItems !== "number") missing.push(`${t.name}.${field} maxItems`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  test("the numbers match what the handlers already enforced", () => {
    expect(propsOf("purix_change").intent!.maxLength).toBe(4000);
    expect(propsOf("purix_tools_request_install").toolId!.maxLength).toBe(60);
    expect(propsOf("purix_tools_request_install").reason!.maxLength).toBe(200);
    expect(propsOf("purix_tools_plan").languages!.items!.maxLength).toBe(40);
    expect(propsOf("purix_remember").note!.maxLength).toBe(AGENT_NOTE_MAX_CHARS);
  });
});

describe("the declared limit is the enforced limit", () => {
  test("checkDeclaredInputLimits accepts exactly the limit and refuses one more, for every declared string input", () => {
    for (const t of tools) {
      for (const [field, p] of Object.entries(t.inputSchema.properties ?? {})) {
        if (p.type !== "string" || typeof p.maxLength !== "number") continue;
        const max = p.maxLength;
        if (t.name === "purix_tools_request_install" && field === "reason") continue; // cut, not refused: tested below
        if (t.name === "purix_remember" && field === "note") continue; // the handler refuses it as too_long (mcp_remember.test.ts)
        expect(() => checkDeclaredInputLimits(tools, t.name, { [field]: "x".repeat(max) })).not.toThrow();
        expect(() => checkDeclaredInputLimits(tools, t.name, { [field]: "x".repeat(max + 1) })).toThrow(new RegExp(`${field} is too long`));
      }
    }
  });

  test("over a real tool call, a too-long instruction, query and note come back as tool errors that name the limit", async () => {
    const a = await call("purix_modify", { componentId: "x", instruction: "y".repeat(INPUT_LIMITS.instruction + 1) });
    expect(a.isError).toBe(true);
    expect(a.text).toContain(`instruction is too long`);
    expect(a.text).toContain(String(INPUT_LIMITS.instruction));
    const b = await call("purix_find", { query: "q".repeat(INPUT_LIMITS.query + 1) });
    expect(b.isError).toBe(true);
    expect(b.text).toContain("query is too long");
    const c = await call("purix_remember", { note: "n".repeat(AGENT_NOTE_MAX_CHARS + 1) });
    expect(c.text).toContain("too_long");
  });

  test("an over-long approval id and target are refused before any lookup", async () => {
    expect((await call("purix_approval_status", { id: "a".repeat(INPUT_LIMITS.approvalId + 1) })).text).toContain("id is too long");
    expect((await call("purix_adopt", { target: "t".repeat(INPUT_LIMITS.target + 1) })).text).toContain("target is too long");
  });

  test("a reason longer than the limit is still cut, not refused (the behaviour it always had)", async () => {
    const r = await call("purix_tools_request_install", { toolId: "no-such-tool-id", reason: "r".repeat(INPUT_LIMITS.reason + 100) });
    expect(r.text).not.toContain("too long");
  });
});

describe("languages has one shape in both tools", () => {
  test("purix_index and purix_tools_plan both declare an array of short strings with a count limit", () => {
    const a = propsOf("purix_index").languages!;
    const b = propsOf("purix_tools_plan").languages!;
    expect({ type: a.type, items: a.items, maxItems: a.maxItems }).toEqual({ type: b.type, items: b.items, maxItems: b.maxItems });
    expect(a.type).toBe("array");
  });

  test("purix_index says the comma string is still accepted, and refuses a comma string over the legacy limit", async () => {
    expect(propsOf("purix_index").languages!.description).toContain("comma-separated string");
    const r = await call("purix_index", { languages: "python,".repeat(100) });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("languages is too long");
  });

  test("purix_tools_plan accepts more entries than the limit by using only the first ones", async () => {
    const r = await call("purix_tools_plan", { languages: Array.from({ length: INPUT_LIMITS.languages + 5 }, (_, i) => `lang${i}`) });
    expect(r.isError).toBe(false);
  });
});

describe("examples where a wrong guess is likely", () => {
  test("componentId (change, modify), target and purpose carry an example", () => {
    for (const [tool, field] of [["purix_change", "componentId"], ["purix_modify", "componentId"], ["purix_adopt", "target"], ["purix_tools", "purpose"]] as const) {
      const ex = propsOf(tool)[field]!.examples;
      expect(Array.isArray(ex) && ex.length > 0 && ex.every((e) => typeof e === "string" && e.length > 0)).toBe(true);
    }
  });
});
