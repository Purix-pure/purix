// packages/mcp-server/src/modify_parity_gaps.test.ts
//
// S1.1 parity gaps (round 3, session G), MCP side. Gap 1, 2 and 3 live in the shared pipeline and are tested in
// core/src/entrypoints/modify_pipeline_parity.test.ts; what is checked here is that the MCP door no longer adds its own copy:
//   gap 3  one final verification_failure per stopped run (the door used to record its own on top of the pipeline's)
//   gap 4  escalation is handed the restated instruction, as in the CLI, not the raw text
// Model faked at fetch(); a fake `tsc` stands in for the compiler. Linux only; nothing here ran on Windows.
import { describe, test, beforeEach, afterEach, after } from "node:test";
import { expect } from "expect";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createToolCaller } from "./server";
import { closeDb, writeManifest } from "@purix/core/manifest/store";
import type { ManifestEntry } from "@purix/core/manifest/schema";
import { decideApproval } from "@purix/core/approvals/pending";
import { listEvents } from "@purix/core/manifest/events";
import { safeRmSync } from "@purix/core/platform/fs_retry";
import { acquireRepoLock, releaseRepoLock } from "@purix/core/state/repo_lock";

const ORIGINAL = "export const limit = 3;\nexport const name = \"billing\";\n";
const ARGS = { componentId: "billing", instruction: "raise the limit to 5" };
const idOf = (t: string) => /apr-[0-9a-f]{12}/.exec(t)?.[0] ?? "";

const entry = (): ManifestEntry => ({
  component_id: "billing", component_type: "module", current_version: 1, schema_version: 3,
  parts: { tools: [], config: {} }, files: ["billing.ts"], depends_on: [], depended_on_by: [], version_history: [],
  verification_status: "pass", last_synced_hash: "abc", language: "typescript",
});

describe("purix_modify: parity gaps closed in the shared pipeline", () => {
  let tmpDir: string, userDir: string, oldCwd: string, savedUser: string | undefined, realFetch: typeof fetch;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "purix-mcp-gap-"));
    userDir = mkdtempSync(join(tmpdir(), "purix-mcp-gap-user-"));
    savedUser = process.env.PURIX_USER_DIR;
    process.env.PURIX_USER_DIR = userDir;
    oldCwd = process.cwd();
    process.chdir(tmpDir);
    acquireRepoLock(tmpDir);
    delete process.env.PURIX_MCP_AUTO_APPROVE;
    process.env.PURIX_LLM_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "test_key";
    mkdirSync(join(tmpDir, "node_modules", ".bin"), { recursive: true });
    writeFileSync(join(tmpDir, "node_modules", ".bin", "tsc"), "#!/bin/sh\necho 'billing.ts(1,1): error TS2322: bad'\nexit 1\n", { mode: 0o755 });
    writeFileSync(join(tmpDir, "node_modules", ".bin", "tsc.cmd"), "@echo off\r\necho billing.ts(1,1): error TS2322: bad\r\nexit /b 1\r\n");
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ devDependencies: { "@types/node": "*" } }));
    writeFileSync(join(tmpDir, "billing.ts"), ORIGINAL);
    writeManifest(entry());
    realFetch = globalThis.fetch;
    globalThis.fetch = (async (_i: RequestInfo | URL, init?: RequestInit) => {
      const body = typeof init?.body === "string" ? init.body : "";
      if (!body) return new Response(JSON.stringify({ objects: [] }), { status: 200 });
      const wrap = (o: unknown) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(o) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 });
      if (body.includes("first step of a code-modification tool")) return wrap({ explicit_instruction: "fixture interpretation", assumptions: [] });
      return wrap({ operation: "update_config_value", contract_changing: false, confidence: 0.95, reasoning: "fixture", edits: [{ path: "billing.ts", kind: "config_value", key: "limit", old_value: "3", new_value: "5" }], suspicious_injected_instruction: false, is_new_capability: false });
    }) as typeof fetch;
  });

  afterEach(() => {
    releaseRepoLock(tmpDir);
    closeDb();
    process.chdir(oldCwd);
    safeRmSync(tmpDir);
    safeRmSync(userDir);
    globalThis.fetch = realFetch;
    if (savedUser === undefined) delete process.env.PURIX_USER_DIR; else process.env.PURIX_USER_DIR = savedUser;
    for (const k of ["PURIX_MCP_AUTO_APPROVE", "PURIX_LLM_PROVIDER", "OPENAI_API_KEY"]) delete process.env[k];
  });

  const caller = () => createToolCaller(() => Promise.resolve("unsupported"));
  const events = (kind: string) => listEvents({ componentId: "billing" }).filter((e) => e.kind === kind);

  test("gap 3: a verification stop leaves exactly one final verification_failure, from the pipeline", async () => {
    await caller()("purix_modify", ARGS);
    const final = events("verification_failure").filter((e) => (e.detail as { final?: boolean }).final === true);
    expect(final.length).toBe(1);
    expect((final[0]!.detail as { stage: string; source: string }).stage).toBe("mcp_modify");
    expect((final[0]!.detail as { source: string }).source).toBe("mcp");
  });

  test("gap 4: escalation is handed the restated instruction, as in the CLI", async () => {
    await caller()("purix_modify", ARGS);
    const starts = events("escalation_start");
    expect(starts.length).toBeGreaterThan(0);
    for (const e of starts) expect((e.detail as { instruction: string }).instruction).toBe("fixture interpretation");
  });
});

// Gap 1, the display half: the CLI prints idiom findings, so the result an approver reads over MCP lists them too (soft, non-blocking).
import { buildModifyResult, type BuildInput } from "./modify_result";
describe("purix_modify result: idiom findings (parity gap 1)", () => {
  const base: BuildInput = {
    agentId: "a", componentId: "greet", instruction: "x", baseVersion: 1, operation: "modify_code", contractChanged: false, fromEscalation: false,
    isolation: "none", notTested: undefined, hasCoverage: false, decision: { action: "human_confirm", reason: "r" },
    originalFiles: [{ path: "greet.ts", content: "a\n" }], finalFiles: [{ path: "greet.ts", new_content: "b\n" }],
  };
  test("findings appear in the summary and the approval message, and nothing is added when there are none", () => {
    const r = buildModifyResult({ ...base, idiomLines: ["    greet.ts:3 [no-var] use const"] });
    for (const text of [r.summary, r.message]) expect(text).toContain("Idiom findings (soft, non-blocking):\n    greet.ts:3 [no-var] use const");
    expect(buildModifyResult({ ...base, idiomLines: [] }).summary).not.toContain("Idiom findings");
  });
});

// S2.2 gap (round 3): the protection summary rides in the stored payload, so the message after a separate `purix approve` carries it.
import { parseModifyResultPayload } from "./modify_result";
describe("stored result carries the protection summary (S2.2 gap)", () => {
  const base: BuildInput = {
    agentId: "a", componentId: "greet", instruction: "x", baseVersion: 1, operation: "modify_code", contractChanged: false, fromEscalation: false,
    isolation: "none", notTested: undefined, hasCoverage: false, decision: { action: "human_confirm", reason: "r" },
    originalFiles: [{ path: "greet.ts", content: "a\n" }], finalFiles: [{ path: "greet.ts", new_content: "b\n" }],
  };
  const lines = ["  Protection summary", "    Checked: security gate passed", "    Not checked: 1 changed file had no test"];
  test("the payload keeps the lines and they survive a read back", () => {
    const r = buildModifyResult({ ...base, protectionLines: lines });
    expect(r.payload.protectionLines).toEqual(lines);
    expect(parseModifyResultPayload(JSON.parse(JSON.stringify(r.payload)))?.protectionLines).toEqual(lines);
  });
  test("a request stored before this field existed still reads, with no lines", () => {
    const { payload } = buildModifyResult({ ...base });
    const old = JSON.parse(JSON.stringify(payload));
    delete old.protectionLines;
    const parsed = parseModifyResultPayload(old);
    expect(parsed).not.toBeNull();
    expect(parsed?.protectionLines).toBeUndefined();
  });
  test("a stored field that is not a list of strings is refused, not guessed at", () => {
    const { payload } = buildModifyResult({ ...base, protectionLines: lines });
    expect(parseModifyResultPayload({ ...JSON.parse(JSON.stringify(payload)), protectionLines: [1, 2] })).toBeNull();
  });
});

// S4.9: the brief sits just above the diff in the approval message, and is not part of the stored payload.
describe("approval message: review brief above the diff (S4.9)", () => {
  const base: BuildInput = {
    agentId: "a", componentId: "greet", instruction: "x", baseVersion: 1, operation: "modify_code", contractChanged: false, fromEscalation: false,
    isolation: "none", notTested: undefined, hasCoverage: false, decision: { action: "human_confirm", reason: "r" },
    originalFiles: [{ path: "greet.ts", content: "a\n" }], finalFiles: [{ path: "greet.ts", new_content: "b\n" }],
  };
  test("the brief comes before the diff and is not stored", () => {
    const r = buildModifyResult({ ...base, briefLines: ["Review brief (built from the checks above, not read by a model)", "  Changed: 1 file, +1 / -1 lines (greet.ts)"] });
    expect(r.message.indexOf("Review brief")).toBeGreaterThan(-1);
    expect(r.message.indexOf("Review brief")).toBeLessThan(r.message.indexOf("\n\nDiff"));
    expect(JSON.stringify(r.payload)).not.toContain("Review brief");
  });
  test("without a brief the message is unchanged", () => {
    expect(buildModifyResult({ ...base }).message).toBe(buildModifyResult({ ...base, briefLines: [] }).message);
  });
});
