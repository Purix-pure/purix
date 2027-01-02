// packages/mcp-server/src/create_ingest_output_equality.test.ts
//
// S1.1 remainder (round 3, session G) guard: `purix_create` and `purix_ingest` answer with the same words, and leave the same events
// behind, before and after the shared review stage is added. The golden file was RECORDED FROM THE CODE BEFORE THAT CHANGE
// (UPDATE_GOLDEN=1); the later re-record is reviewed line by line in docs/internal/history/HANDOFF-2026-11-28-R3-G.md.
// Model faked at fetch(); a fake `tsc` stands in for the compiler. Linux only; nothing here ran on Windows.
import { describe, test, beforeEach, afterEach, after } from "node:test";
import { expect } from "expect";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createToolCaller } from "./server";
import { closeDb, writeManifest } from "@purix/core/manifest/store";
import type { ManifestEntry } from "@purix/core/manifest/schema";
import { computeSyncHash } from "@purix/core/state/hash";
import { listEvents } from "@purix/core/manifest/events";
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

const recorded: Record<string, unknown> = {};
const golden: Record<string, unknown> = existsSync(GOLDEN) ? JSON.parse(readFileSync(GOLDEN, "utf8")) : {};

describe("purix_create and purix_ingest output equality (MCP)", () => {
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

  after(() => {
    if (UPDATE) {
      mkdirSync(dirname(GOLDEN), { recursive: true });
      writeFileSync(GOLDEN, JSON.stringify(recorded, null, 2) + "\n");
    }
  });

  const caller = () => createToolCaller(() => Promise.resolve("unsupported"));
  const run = async (tool: string, args: Record<string, unknown>) => norm((await caller()(tool, args)).content[0]!.text, [tmpDir, userDir]);
  /** Event kinds with the sorted detail keys of each. Values are left out: they hold ids and times. */
  const shape = (id: string) => listEvents({ componentId: id }).map((e) => `${e.kind}|${e.operation ?? ""}|${Object.keys(e.detail ?? {}).sort().join(",")}`).sort();
  const check = (name: string, got: unknown) => { recorded[name] = got; if (!UPDATE) expect(got).toEqual(golden[name]); };

  test("create: dry run", async () => {
    mode = "create";
    const out = await run("purix_create", { name: "widget", dryRun: true });
    check("create_dry_run", { out, onDisk: existsSync(join(tmpDir, "widget.ts")), events: shape("widget") });
  });

  test("create: one call applies (auto-approve)", async () => {
    mode = "create";
    const out = await run("purix_create", { name: "widget" });
    check("create_applied", { out, onDisk: existsSync(join(tmpDir, "widget.ts")), events: shape("widget") });
  });

  test("ingest: one call applies (auto-approve)", async () => {
    mode = "ingest";
    const out = await run("purix_ingest", { componentId: "billing", diffFilePath: join(tmpDir, "billing.diff"), sourceAgent: "fixture-agent" });
    check("ingest_applied", { out, disk: readFileSync(join(tmpDir, "billing.ts"), "utf8"), events: shape("billing") });
  });
});
