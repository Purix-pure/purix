// packages/mcp-server/src/modify_output_equality.test.ts
//
// S1.2 guard (round 2, session A): `purix_modify` answers with the same words, and leaves the same events behind, before and after its
// pipeline moves into the shared core function. The golden file was RECORDED FROM THE CODE BEFORE THE MOVE (UPDATE_GOLDEN=1).
// It pins the pending, approve, re-run sequence, the one-call auto-approve path, a dry run, a denial, and a verification failure.
// Model faked at fetch(); a fake `tsc` stands in for the compiler, as in mcp_modify_result_approval.test.ts. Linux only.
import { describe, test, beforeEach, afterEach, after } from "node:test";
import { expect } from "expect";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createToolCaller } from "./server";
import { closeDb, writeManifest } from "@purix/core/manifest/store";
import type { ManifestEntry } from "@purix/core/manifest/schema";
import { decideApproval } from "@purix/core/approvals/pending";
import { listEvents } from "@purix/core/manifest/events";
import { safeRmSync } from "@purix/core/platform/fs_retry";
import { acquireRepoLock, releaseRepoLock } from "@purix/core/state/repo_lock";

const GOLDEN = join(dirname(fileURLToPath(import.meta.url)), "golden", "modify_output.json");
const UPDATE = process.env.UPDATE_GOLDEN === "1";
const ORIGINAL = "export const limit = 3;\nexport const name = \"billing\";\n";
const ARGS = { componentId: "billing", instruction: "raise the limit to 5" };
const idOf = (t: string) => /apr-[0-9a-f]{12}/.exec(t)?.[0] ?? "";

const norm = (s: string, dirs: string[]) => {
  let r = s;
  for (const d of dirs) r = r.split(d).join("<TMP>");
  return r.replace(/apr-[0-9a-f]{12}/g, "<ID>").replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z?/g, "<TS>").replace(/\b[0-9a-f]{16,64}\b/g, "<HEX>").replace(/\b\d+(\.\d+)?\s?(ms|s)\b/g, "<DUR>");
};

const entry = (): ManifestEntry => ({
  component_id: "billing", component_type: "module", current_version: 1, schema_version: 3,
  parts: { tools: [], config: {} }, files: ["billing.ts"], depends_on: [], depended_on_by: [], version_history: [],
  verification_status: "pass", last_synced_hash: "abc", language: "typescript",
});

const recorded: Record<string, unknown> = {};
const golden: Record<string, unknown> = existsSync(GOLDEN) ? JSON.parse(readFileSync(GOLDEN, "utf8")) : {};

describe("purix_modify output equality (MCP)", () => {
  let tmpDir: string, userDir: string, oldCwd: string, savedUser: string | undefined, realFetch: typeof fetch;
  let confidence = 0.95;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "purix-mcp-eq-"));
    userDir = mkdtempSync(join(tmpdir(), "purix-mcp-eq-user-"));
    savedUser = process.env.PURIX_USER_DIR;
    process.env.PURIX_USER_DIR = userDir;
    oldCwd = process.cwd();
    process.chdir(tmpDir);
    acquireRepoLock(tmpDir);
    delete process.env.PURIX_MCP_AUTO_APPROVE;
    process.env.PURIX_LLM_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "test_key";
    confidence = 0.95;
    mkdirSync(join(tmpDir, "node_modules", ".bin"), { recursive: true });
    writeFileSync(join(tmpDir, "node_modules", ".bin", "tsc"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    writeFileSync(join(tmpDir, "node_modules", ".bin", "tsc.cmd"), "@echo off\r\nexit /b 0\r\n");
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ devDependencies: { "@types/node": "*" } }));
    writeFileSync(join(tmpDir, "billing.ts"), ORIGINAL);
    writeManifest(entry());
    realFetch = globalThis.fetch;
    globalThis.fetch = (async (_i: RequestInfo | URL, init?: RequestInit) => {
      const body = typeof init?.body === "string" ? init.body : "";
      if (!body) return new Response(JSON.stringify({ objects: [] }), { status: 200 });
      const wrap = (o: unknown) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(o) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 });
      if (body.includes("first step of a code-modification tool")) return wrap({ explicit_instruction: "fixture interpretation", assumptions: [] });
      return wrap({ operation: "update_config_value", contract_changing: false, confidence, reasoning: "fixture", edits: [{ path: "billing.ts", kind: "config_value", key: "limit", old_value: "3", new_value: "5" }], suspicious_injected_instruction: false, is_new_capability: false });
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
  const text = async (c: ReturnType<typeof caller>, args: Record<string, unknown> = ARGS) => norm((await c("purix_modify", args)).content[0]!.text, [tmpDir, userDir]);
  /** Event kinds in order, with the sorted detail keys of each. Values are left out: they hold ids and times. */
  const shape = () => listEvents({ componentId: "billing" }).map((e) => `${e.kind}|${e.operation ?? ""}|${Object.keys(e.detail ?? {}).sort().join(",")}`).sort();
  const check = (name: string, got: unknown) => { recorded[name] = got; if (!UPDATE) expect(got).toEqual(golden[name]); };

  test("pending, still pending, approve, re-run", async () => {
    const c = caller();
    const first = await text(c);
    const id = idOf((await c("purix_modify", ARGS)).content[0]!.text);
    const again = await text(c);
    decideApproval(tmpDir, id, "approved");
    const applied = await text(c);
    check("pending_approve_rerun", { first, again, applied, disk: readFileSync(join(tmpDir, "billing.ts"), "utf8"), events: shape() });
  });

  test("auto-approve: one call applies", async () => {
    process.env.PURIX_MCP_AUTO_APPROVE = "1";
    const out = await text(caller());
    check("auto_approve", { out, disk: readFileSync(join(tmpDir, "billing.ts"), "utf8"), events: shape() });
  });

  test("dry run", async () => {
    const out = await text(caller(), { ...ARGS, dryRun: true });
    check("dry_run", { out, disk: readFileSync(join(tmpDir, "billing.ts"), "utf8"), events: shape() });
  });

  test("denied", async () => {
    const c = caller();
    const id = idOf((await c("purix_modify", ARGS)).content[0]!.text);
    decideApproval(tmpDir, id, "denied");
    const out = await text(c);
    check("denied", { out, disk: readFileSync(join(tmpDir, "billing.ts"), "utf8"), events: shape() });
  });

  test("verification fails: no request filed", async () => {
    writeFileSync(join(tmpDir, "node_modules", ".bin", "tsc"), "#!/bin/sh\necho 'billing.ts(1,1): error TS2322: bad'\nexit 1\n", { mode: 0o755 });
    writeFileSync(join(tmpDir, "node_modules", ".bin", "tsc.cmd"), "@echo off\r\necho billing.ts(1,1): error TS2322: bad\r\nexit /b 1\r\n");
    const out = await text(caller());
    check("verify_fail", { out, disk: readFileSync(join(tmpDir, "billing.ts"), "utf8"), events: shape() });
  });

  test("low confidence: TrustGate abort", async () => {
    confidence = 0.2;
    const out = await text(caller());
    check("trust_abort", { out, disk: readFileSync(join(tmpDir, "billing.ts"), "utf8"), events: shape() });
  });
});
