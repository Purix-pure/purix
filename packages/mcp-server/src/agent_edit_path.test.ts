// packages/mcp-server/src/agent_edit_path.test.ts
//
// C1: the agent's own edit is the default way a change reaches Purix, and Purix's own model call is the fallback.
// End to end over the MCP tool handlers, in a project copy. The LLM provider is faked at fetch() and counts calls;
// verification uses a fake `tsc` (exit 0 passes, exit 1 fails). Run on Linux only, against simulated payloads.
import { describe, test, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { createToolCaller } from "./server";
import { closeDb, writeManifest, readManifest } from "@purix/core/manifest/store";
import type { ManifestEntry } from "@purix/core/manifest/schema";
import { listEvents } from "@purix/core/manifest/events";
import { decideApproval, loadApprovalForReview } from "@purix/core/approvals/pending";
import { safeRmSync } from "@purix/core/platform/fs_retry";
import { acquireRepoLock, releaseRepoLock } from "@purix/core/state/repo_lock";
import { INPUT_LIMITS } from "./input_limits";
import { AGENT_EDIT_LIMITS } from "@purix/core/entrypoints/agent_edit";
import { computeSyncHash } from "@purix/core/state/hash";

const ORIGINAL = "export const limit = 3;\nexport const name = \"billing\";\n";
const CHANGED = "export const limit = 5;\nexport const name = \"billing\";\n";
const DIFF = [
  "--- a/billing.ts",
  "+++ b/billing.ts",
  "@@ -1,2 +1,2 @@",
  "-export const limit = 3;",
  "+export const limit = 5;",
  " export const name = \"billing\";",
  "",
].join("\n");
const idOf = (text: string) => /apr-[0-9a-f]{12}/.exec(text)?.[0] ?? "";

const entry = (): ManifestEntry => ({
  component_id: "billing", component_type: "module", current_version: 1, schema_version: 3,
  parts: { tools: [], config: {} }, files: ["billing.ts"], depends_on: [], depended_on_by: [], version_history: [],
  verification_status: "pass", last_synced_hash: computeSyncHash([{ path: "billing.ts", content: ORIGINAL }]), language: "typescript",
});

describe("agent's own edit (purix_ingest) is the default path; Purix's model is the fallback (C1)", () => {
  let tmpDir: string;
  let userDir: string;
  let oldCwd: string;
  let savedUserDir: string | undefined;
  let originalFetch: typeof fetch;
  let modelCalls: number;
  let fetchCalls: number;

  const setTsc = (exit: number) => {
    writeFileSync(join(tmpDir, "node_modules", ".bin", "tsc"), `#!/bin/sh\nexit ${exit}\n`, { mode: 0o755 });
    writeFileSync(join(tmpDir, "node_modules", ".bin", "tsc.cmd"), `@echo off\r\nexit /b ${exit}\r\n`);
  };
  const disk = () => readFileSync(join(tmpDir, "billing.ts"), "utf-8");
  const accept = () => createToolCaller(() => Promise.resolve("accept"));
  const decline = () => createToolCaller(() => Promise.resolve("decline"));
  const noElicit = () => createToolCaller(() => Promise.resolve("unsupported"));
  const landedEditPath = () => listEvents({ kind: "change_landed" }).map((e) => e.detail.edit_path);

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "purix-agent-edit-"));
    userDir = mkdtempSync(join(tmpdir(), "purix-agent-edit-user-"));
    savedUserDir = process.env.PURIX_USER_DIR;
    process.env.PURIX_USER_DIR = userDir;
    oldCwd = process.cwd();
    process.chdir(tmpDir);
    acquireRepoLock(tmpDir);
    delete process.env.PURIX_MCP_AUTO_APPROVE;
    // No model provider is configured: a call to Purix's own model would throw. The fallback test sets one.
    for (const k of ["PURIX_LLM_PROVIDER", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY"]) delete process.env[k];
    mkdirSync(join(tmpDir, "node_modules", ".bin"), { recursive: true });
    setTsc(0);
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ devDependencies: { "@types/node": "*" } }));
    writeFileSync(join(tmpDir, "billing.ts"), ORIGINAL);
    writeManifest(entry());
    modelCalls = 0;
    fetchCalls = 0;
    originalFetch = globalThis.fetch;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      fetchCalls++;
      const body = typeof init?.body === "string" ? init.body : "";
      if (!body) return new Response(JSON.stringify({ objects: [] }), { status: 200 });
      modelCalls++;
      if (body.includes("first step of a code-modification tool")) {
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ explicit_instruction: "fixture interpretation", assumptions: [] }) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 });
      }
      const verdict = {
        operation: "update_config_value", contract_changing: false, confidence: 0.95, reasoning: "fixture",
        edits: [{ path: "billing.ts", kind: "config_value", key: "limit", old_value: "3", new_value: "5" }],
        suspicious_injected_instruction: false, is_new_capability: false,
      };
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(verdict) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 });
    }) as typeof fetch;
  });

  afterEach(() => {
    releaseRepoLock(tmpDir);
    closeDb();
    process.chdir(oldCwd);
    safeRmSync(tmpDir);
    safeRmSync(userDir);
    globalThis.fetch = originalFetch;
    if (savedUserDir === undefined) delete process.env.PURIX_USER_DIR;
    else process.env.PURIX_USER_DIR = savedUserDir;
    for (const k of ["PURIX_MCP_AUTO_APPROVE", "PURIX_LLM_PROVIDER", "OPENAI_API_KEY"]) delete process.env[k];
  });

  test("a diff from the agent is checked in a copy and applied when a person approves: no model provider, no model call", async () => {
    const out = (await accept()("purix_ingest", { componentId: "billing", diff: DIFF, sourceAgent: "test-agent" })).content[0]!.text;
    expect(out).toContain("committed");
    expect(disk()).toBe(CHANGED);
    expect(readManifest("billing")?.current_version).toBe(2);
    expect(modelCalls).toBe(0);
    expect(landedEditPath()).toEqual(["agent_edit"]);
  });

  test("whole files from the agent work the same way, and a new file can be added", async () => {
    const out = (await accept()("purix_ingest", {
      componentId: "billing",
      files: [{ path: "billing.ts", content: CHANGED }, { path: "extra/notes.ts", content: "export const n = 1;\n" }],
    })).content[0]!.text;
    expect(out).toContain("committed");
    expect(disk()).toBe(CHANGED);
    expect(readFileSync(join(tmpDir, "extra", "notes.ts"), "utf-8")).toBe("export const n = 1;\n");
    expect(modelCalls).toBe(0);
  });

  test("a diff file inside the project (the older route) still works and makes no model call", async () => {
    writeFileSync(join(tmpDir, "change.diff"), DIFF);
    const out = (await accept()("purix_ingest", { componentId: "billing", diffFilePath: "change.diff" })).content[0]!.text;
    expect(out).toContain("committed");
    expect(disk()).toBe(CHANGED);
    expect(modelCalls).toBe(0);
  });

  test("a person who is not asked yet (no elicitation) gets a request id; nothing is written until it is approved", async () => {
    const call = noElicit();
    const text = (await call("purix_ingest", { componentId: "billing", diff: DIFF })).content[0]!.text;
    const id = idOf(text);
    expect(id).not.toBe("");
    expect(disk()).toBe(ORIGINAL);
    // What the person is asked about holds the real diff and says nobody rated it.
    const record = loadApprovalForReview(tmpDir, id)!;
    expect(JSON.stringify(record)).toContain("limit");
    expect(decideApproval(tmpDir, id, "approved").ok).toBe(true);
    const applied = (await call("purix_ingest", { componentId: "billing", diff: DIFF })).content[0]!.text;
    expect(applied).toContain("committed");
    expect(disk()).toBe(CHANGED);
    expect(modelCalls).toBe(0);
  });

  test("a person who declines: nothing is applied", async () => {
    const out = (await decline()("purix_ingest", { componentId: "billing", diff: DIFF })).content[0]!.text;
    expect(out).not.toContain("committed");
    expect(disk()).toBe(ORIGINAL);
    expect(readManifest("billing")?.current_version).toBe(1);
  });

  test("a failing check stops the edit, says so, changes nothing, and Purix does not call its own model to repair it", async () => {
    setTsc(1);
    process.env.PURIX_LLM_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "test_key"; // a provider IS available here: the edit must still not be sent to it
    const out = (await accept()("purix_ingest", { componentId: "billing", diff: DIFF })).content[0]!.text;
    expect(out).toContain("Your edit failed Purix's checks and was not applied");
    expect(out).toContain("No real files were touched");
    expect(disk()).toBe(ORIGINAL);
    expect(readManifest("billing")?.current_version).toBe(1);
    expect(modelCalls).toBe(0);
    expect(listEvents({ kind: "change_landed" })).toHaveLength(0);
  });

  describe("an edit is untrusted data: paths must stay inside the project", () => {
    const refused = async (args: object) => {
      const out = (await accept()("purix_ingest", { componentId: "billing", ...args })).content[0]!.text;
      expect(out).not.toContain("committed");
      expect(disk()).toBe(ORIGINAL);
      expect(readManifest("billing")?.current_version).toBe(1);
      expect(modelCalls).toBe(0);
      return out;
    };
    const outside = () => join(dirname(tmpDir), "outside.txt");

    test("../ in a file path", async () => {
      await refused({ files: [{ path: "../outside.txt", content: "x\n" }] });
      expect(existsSync(outside())).toBe(false);
    });
    test("an absolute path, even one that points inside the project", async () => {
      const text = await refused({ files: [{ path: join(tmpDir, "billing.ts"), content: CHANGED }] });
      expect(text).toContain("absolute path");
      await refused({ files: [{ path: "/etc/purix-outside.txt", content: "x\n" }] });
      await refused({ files: [{ path: "C:\\temp\\x.ts", content: "x\n" }] });
    });
    test("backslash traversal, .git and Purix's own state folder", async () => {
      await refused({ files: [{ path: "src\\..\\..\\outside.txt", content: "x\n" }] });
      await refused({ files: [{ path: ".git/hooks/pre-commit", content: "#!/bin/sh\n" }] });
      await refused({ files: [{ path: ".purix/state.json", content: "{}" }] });
    });
    test("a diff whose header names a path outside the project, or an absolute one", async () => {
      const mk = (p: string) => ["--- /dev/null", `+++ b/${p}`, "@@ -0,0 +1 @@", "+x", ""].join("\n");
      await refused({ diff: mk("../outside.txt") });
      await refused({ diff: ["--- /dev/null", `+++ ${join(tmpDir, "abs.ts")}`, "@@ -0,0 +1 @@", "+x", ""].join("\n") });
      expect(existsSync(outside())).toBe(false);
      expect(existsSync(join(tmpDir, "abs.ts"))).toBe(false);
    });
    test("both a diff and files, neither, or a diff file path as well: refused", async () => {
      for (const args of [{ diff: DIFF, files: [{ path: "billing.ts", content: CHANGED }] }, {}, { diff: DIFF, diffFilePath: "x.diff" }]) {
        const r = await accept()("purix_ingest", { componentId: "billing", ...args }) as { isError?: boolean; content: { text: string }[] };
        expect(r.isError).toBe(true);
        expect(r.content[0]!.text).toContain("exactly one");
      }
      expect(disk()).toBe(ORIGINAL);
    });
  });

  test("the fallback still works: with no edit, Purix's own model builds the change and the receipt records that", async () => {
    process.env.PURIX_LLM_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "test_key";
    const out = (await accept()("purix_modify", { componentId: "billing", instruction: "raise the limit to 5" })).content[0]!.text;
    expect(modelCalls).toBeGreaterThan(0);
    expect(out).toMatch(/committed|applied/);
    expect(disk()).toBe(CHANGED);
    expect(landedEditPath()).toEqual(["purix_model"]);
  });

  test("the MCP input limits match the core limits", () => {
    expect(INPUT_LIMITS.editDiff).toBe(AGENT_EDIT_LIMITS.diffChars);
    expect(INPUT_LIMITS.editFiles).toBe(AGENT_EDIT_LIMITS.files);
    expect(INPUT_LIMITS.editFileContent).toBe(AGENT_EDIT_LIMITS.fileChars);
  });
});
