// WP-4.3 (the three overlapping change tools keep their names; each description must point to the others consistently)
// and WP-4.4 (the server instructions name only tools that exist). Neither test says anything about how a real agent
// chooses between the tools: that has not been tried with one (WP-5.2 supplies the harness).
import { describe, test } from "node:test";
import { expect } from "expect";
import { SERVER_INSTRUCTIONS, TOOL_METADATA, listPurixTools } from "./server";
import { CHANGE_STATUSES } from "./outcome";

const tools = listPurixTools() as unknown as { name: string; description: string }[];
const desc = (n: string) => tools.find((t) => t.name === n)!.description;
const mentioned = (text: string) => [...new Set(text.match(/purix_[a-z_]+/g) ?? [])];

describe("WP-4.3: purix_change, purix_modify and purix_create descriptions agree", () => {
  test("each says which of the others to use instead, and never names itself or a tool that does not exist", () => {
    const expectedPointers: Record<string, string[]> = {
      purix_change: ["purix_modify"],
      purix_modify: ["purix_change"],
      purix_create: ["purix_modify", "purix_change"],
    };
    for (const [name, pointers] of Object.entries(expectedPointers)) {
      const d = desc(name);
      for (const p of pointers) expect([name, d.includes(p)]).toEqual([name, true]);
      for (const m of mentioned(d)) {
        expect([name, m === name]).toEqual([name, false]);
        expect([name, m in TOOL_METADATA]).toEqual([name, true]);
      }
    }
  });

  test("the preference order is stated one way: purix_change by default, purix_modify for a known id, purix_create for a new component", () => {
    expect(desc("purix_create")).toMatch(/Prefer purix_change/);
    expect(desc("purix_modify")).toMatch(/use purix_change when you do not/);
    expect(desc("purix_change")).toMatch(/use purix_modify when you do/);
    // no description tells an agent to prefer modify or create over change
    for (const t of tools) expect([t.name, /prefer purix_(modify|create)/i.test(t.description)]).toEqual([t.name, false]);
  });

  test("the server instructions give the same routing", () => {
    expect(SERVER_INSTRUCTIONS).toContain("purix_change (plain-language intent) or purix_modify (known component id)");
    expect(SERVER_INSTRUCTIONS).toContain("purix_create for a new component");
  });
});

describe("WP-4.4: server instructions name only tools that exist", () => {
  test("every purix_ tool the instructions mention has TOOL_METADATA and is listed", () => {
    const names = mentioned(SERVER_INSTRUCTIONS);
    expect(names.length).toBeGreaterThan(3);
    for (const n of names) {
      expect([n, n in TOOL_METADATA]).toEqual([n, true]);
      expect([n, tools.some((t) => t.name === n)]).toEqual([n, true]);
    }
  });

  test("the instructions name every status value the change tools can return, and the covers field", () => {
    for (const status of CHANGE_STATUSES) expect([status, SERVER_INSTRUCTIONS.includes(status)]).toEqual([status, true]);
    expect(SERVER_INSTRUCTIONS).toContain("structuredContent.covers");
    expect(SERVER_INSTRUCTIONS).toContain("approvalId");
  });

  test("the instructions stay short", () => {
    expect(SERVER_INSTRUCTIONS.length).toBeLessThanOrEqual(1500);
  });
});
