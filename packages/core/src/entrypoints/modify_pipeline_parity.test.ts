// S1.1 parity gaps 1, 2 and 3 (round 3, session G). Both doors call runModifyPipeline, so a rule that lives there is the same rule in
// both. Each test below states one gap from the round 2 handoff and failed first, against the pipeline as it was:
//   gap 1  idiom findings were recorded by the CLI only            -> the event is recorded for both doors
//   gap 2  the "classification" event carried different detail     -> one set of keys for both doors
//   gap 3  MCP recorded the final stop as a verification_failure and the CLI did not -> the pipeline records it for both
// Model faked at fetch(); a fake `tsc` stands in for the compiler. Linux only; nothing here ran on Windows.
import { describe, test, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb, writeManifest } from "../manifest/store.js";
import type { ManifestEntry } from "../manifest/schema.js";
import { listEvents } from "../manifest/events.js";
import { safeRmSync } from "../platform/fs_retry.js";
import { runModifyPipeline } from "./modify_pipeline.js";

const ORIGINAL = "export const limit = 3;\nexport const name = \"billing\";\n";
const entry = (): ManifestEntry => ({
  component_id: "billing", component_type: "module", current_version: 1, schema_version: 3,
  parts: { tools: [], config: {} }, files: ["billing.ts"], depends_on: [], depended_on_by: [], version_history: [],
  verification_status: "pass", last_synced_hash: "abc", language: "typescript",
});

describe("modify pipeline: what both doors record", () => {
  let dir: string, user: string, old: string, savedUser: string | undefined, realFetch: typeof fetch;
  const setTsc = (script: string, cmd = "@echo off\r\nexit /b 0\r\n") => {
    writeFileSync(join(dir, "node_modules", ".bin", "tsc"), script, { mode: 0o755 });
    writeFileSync(join(dir, "node_modules", ".bin", "tsc.cmd"), cmd); // what Windows runs
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "purix-pipe-parity-"));
    user = mkdtempSync(join(tmpdir(), "purix-pipe-parity-user-"));
    savedUser = process.env.PURIX_USER_DIR;
    process.env.PURIX_USER_DIR = user;
    old = process.cwd();
    process.chdir(dir);
    process.env.PURIX_LLM_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "test_key";
    mkdirSync(join(dir, "node_modules", ".bin"), { recursive: true });
    setTsc("#!/bin/sh\nexit 0\n");
    writeFileSync(join(dir, "node_modules", ".bin", "tsc.cmd"), "@echo off\r\nexit /b 0\r\n");
    writeFileSync(join(dir, "package.json"), JSON.stringify({ devDependencies: { "@types/node": "*" } }));
    writeFileSync(join(dir, "billing.ts"), ORIGINAL);
    writeManifest(entry());
    realFetch = globalThis.fetch;
    globalThis.fetch = (async (_i: RequestInfo | URL, init?: RequestInit) => {
      const body = typeof init?.body === "string" ? init.body : "";
      if (!body) return new Response(JSON.stringify({ objects: [] }), { status: 200 });
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ operation: "update_config_value", contract_changing: false, confidence: 0.95, reasoning: "fixture", edits: [{ path: "billing.ts", kind: "config_value", key: "limit", old_value: "3", new_value: "5" }], suspicious_injected_instruction: false, is_new_capability: false }) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 });
    }) as typeof fetch;
  });
  afterEach(() => {
    closeDb();
    process.chdir(old);
    safeRmSync(dir);
    safeRmSync(user);
    globalThis.fetch = realFetch;
    if (savedUser === undefined) delete process.env.PURIX_USER_DIR; else process.env.PURIX_USER_DIR = savedUser;
    for (const k of ["PURIX_LLM_PROVIDER", "OPENAI_API_KEY"]) delete process.env[k];
  });

  const run = (source: "cli" | "mcp") =>
    runModifyPipeline({
      componentId: "billing", entry: entry(), baseDir: dir,
      originalFiles: [{ path: "billing.ts", content: ORIGINAL }],
      refined: { explicit_instruction: "raise the limit to 5", assumptions: ["limit means per-day"] },
      rawInstruction: "raise the limit to 5",
      source,
      verify: { stageLabel: source === "cli" ? "direct_patch" : "mcp_modify", escalationInstruction: "raise the limit to 5" },
      decisionSource: source === "cli" ? "instruction" : "mcp",
    });
  const events = (kind: string) => listEvents({ componentId: "billing" }).filter((e) => e.kind === kind);

  for (const source of ["cli", "mcp"] as const) {
    test(`gap 1 (${source}): a passing run records how many idiom findings it had`, async () => {
      const r = await run(source);
      expect(r.ok).toBe(true);
      expect(events("idiom_findings").length).toBe(1);
      expect((events("idiom_findings")[0]!.detail as { count: number }).count).toBe(0);
    });

    test(`gap 2 (${source}): the classification event has the same keys for both doors, and says how the instruction was read`, async () => {
      await run(source);
      const d = events("classification")[0]!.detail as Record<string, unknown>;
      expect(Object.keys(d).sort()).toEqual(["assumptions", "confidence", "contract_changing", "interpreted_as", "suspicious_injected_instruction"]);
      expect(d.interpreted_as).toBe("raise the limit to 5");
      expect(d.assumptions).toEqual(["limit means per-day"]);
    });

    test(`gap 3 (${source}): a run that ends in a verification stop leaves a final verification_failure with the door's own stage`, async () => {
      setTsc("#!/bin/sh\necho 'billing.ts(1,1): error TS2322: bad'\nexit 1\n", "@echo off\r\necho billing.ts(1,1): error TS2322: bad\r\nexit /b 1\r\n");
      const r = await run(source);
      expect(r.ok).toBe(false);
      const final = events("verification_failure").filter((e) => (e.detail as { final?: boolean }).final === true);
      expect(final.length).toBe(1);
      const d = final[0]!.detail as { stage: string; reason: string };
      expect(d.stage).toBe(source === "cli" ? "direct_patch" : "mcp_modify");
      expect(d.reason.length).toBeGreaterThan(0);
    });
  }

  test("S4.9: a passing run returns a review brief built from its own facts", async () => {
    const r = await run("cli");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const text = r.briefLines.join("\n");
    expect(text).toContain("Review brief");
    expect(text).toContain("Changed: 1 file, +1 / -1 lines (billing.ts)");
    expect(text).toContain("billing.ts:1");
  });
});
