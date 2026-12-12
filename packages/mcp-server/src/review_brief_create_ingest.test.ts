// packages/mcp-server/src/review_brief_create_ingest.test.ts
//
// Session K, task 3 (S4.9 for create and ingest): the review brief sits ABOVE the diff a person is asked to approve, the way modify shows it.
// Model faked at fetch(); a fake `tsc` stands in for the compiler. Linux only; nothing here ran on Windows.
import { describe, test, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createToolCaller } from "./server";
import { closeDb, writeManifest } from "@purix/core/manifest/store";
import { listApprovals, loadApprovalForReview } from "@purix/core/approvals/pending";
import type { ManifestEntry } from "@purix/core/manifest/schema";
import { computeSyncHash } from "@purix/core/state/hash";
import { createConfigStore } from "@purix/core/state/config";
import { safeRmSync } from "@purix/core/platform/fs_retry";
import { acquireRepoLock, releaseRepoLock } from "@purix/core/state/repo_lock";

const GOLDEN = join(dirname(fileURLToPath(import.meta.url)), "golden", "create_ingest_output.json");
const UPDATE = process.env.UPDATE_GOLDEN === "1";
const ORIGINAL = "export const limit = 3;\nexport const name = \"billing\";\n";
const DIFF = ["--- a/billing.ts", "+++ b/billing.ts", "@@ -1,2 +1,2 @@", "-export const limit = 3;", "+export const limit = 5;", " export const name = \"billing\";", ""].join("\n");

const norm = (s: string, dirs: string[]) => {
  let r = s;
  for (const d of dirs) r = r.split(d).join("<TMP>");
  return r.replace(/apr-[0-9a-f]{12}/g, "<ID>").replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z?/g, "<TS>").replace(/\b[0-9a-f]{16,64}\b/g, "<HEX>").replace(/\b\d+(\.\d+)?\s?(ms|s)\b/g, "<DUR>");
};

const entry = (): ManifestEntry => ({
  component_id: "billing", component_type: "module", current_version: 1, schema_version: 3,
  parts: { tools: [], config: {} }, files: ["billing.ts"], depends_on: [], depended_on_by: [], version_history: [],
  verification_status: "pass", last_synced_hash: computeSyncHash([{ path: "billing.ts", content: ORIGINAL }]), language: "typescript",
});

describe("review brief above the diff (MCP create and ingest)", () => {
  let tmpDir: string, userDir: string, oldCwd: string, savedUser: string | undefined, realFetch: typeof fetch;
  let mode: "create" | "ingest" = "create";

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "purix-mcp-ci-eq-"));
    userDir = mkdtempSync(join(tmpdir(), "purix-mcp-ci-eq-user-"));
    savedUser = process.env.PURIX_USER_DIR;
    process.env.PURIX_USER_DIR = userDir;
    oldCwd = process.cwd();
    process.chdir(tmpDir);
    acquireRepoLock(tmpDir);
    process.env.PURIX_MCP_AUTO_APPROVE = "1";
    process.env.PURIX_LLM_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "test_key";
    mkdirSync(join(tmpDir, "node_modules", ".bin"), { recursive: true });
    writeFileSync(join(tmpDir, "node_modules", ".bin", "tsc"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    writeFileSync(join(tmpDir, "node_modules", ".bin", "tsc.cmd"), "@echo off\r\nexit /b 0\r\n");
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ devDependencies: { "@types/node": "*" } }));
    createConfigStore(tmpDir).set("language", "typescript");
    mkdirSync(join(tmpDir, ".purix"), { recursive: true });
    writeFileSync(join(tmpDir, ".purix", "authorized_operators.json"), JSON.stringify({ authorized: [userInfo().username] }));
    writeFileSync(join(tmpDir, "billing.ts"), ORIGINAL);
    writeFileSync(join(tmpDir, "billing.diff"), DIFF);
    writeManifest(entry());
    realFetch = globalThis.fetch;
    globalThis.fetch = (async (_i: RequestInfo | URL, init?: RequestInit) => {
      const body = typeof init?.body === "string" ? init.body : "";
      if (!body) return new Response(JSON.stringify({ objects: [] }), { status: 200 });
      const wrap = (o: unknown) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(o) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 });
      if (mode === "create") {
        return wrap({ component_id: "widget", component_type: "module", files: [{ path: "widget.ts", purpose: "the widget", starter_content: "export const widget = 1;\n" }], depends_on: [] });
      }
      return wrap({ operation: "update_config_value", contract_changing: false, confidence: 0.95, reasoning: "fixture", suspicious_injected_instruction: false, is_new_capability: false });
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
  const run = async (tool: string, args: Record<string, unknown>) => norm((await caller()(tool, args)).content[0]!.text, [tmpDir, userDir]);

  test("create dry run: the brief is above 'Files to be written', and names the changed file", async () => {
    mode = "create";
    const out = await run("purix_create", { name: "widget", dryRun: true });
    const brief = out.indexOf("Review brief (built from the checks above, not read by a model)");
    const files = out.indexOf("Files to be written:");
    expect(brief).toBeGreaterThan(-1);
    expect(files).toBeGreaterThan(brief);
    expect(out.slice(brief, files)).toContain("Changed: 1 file, +1 / -0 lines (widget.ts)");
  });

  test("ingest waiting for approval: in the message a person reads at `purix approve`, the brief is above 'Diff:'", async () => {
    mode = "ingest";
    delete process.env.PURIX_MCP_AUTO_APPROVE;
    const out = await run("purix_ingest", { componentId: "billing", diffFilePath: join(tmpDir, "billing.diff"), sourceAgent: "fixture-agent" });
    const id = /Request (apr-[0-9a-f]{12})|Request (<ID>)/.exec(out);
    expect(id).not.toBeNull();
    const rows = listApprovals(tmpDir);
    expect(rows.length).toBe(1);
    const record = loadApprovalForReview(tmpDir, rows[0]!.id);
    const message = record?.message ?? "";
    const brief = message.indexOf("Review brief (built from the checks above, not read by a model)");
    const diff = message.indexOf("Diff:");
    expect(brief).toBeGreaterThan(-1);
    expect(diff).toBeGreaterThan(brief);
    expect(message.slice(brief, diff)).toContain("Changed: 1 file, +1 / -1 lines (billing.ts)");
    expect(message.slice(brief, diff)).toContain("no test reached this file");
  });
});
