// WP-3.1, second round: `--json` on stats, library, audit, audit-log verify, audit-log trail, diagnostics, tier-status, telemetry status, evidence report,
// lock, lang list, lang status, tools list, tools plan, config get and config list. Every command is run as a REAL process (like json_output.process.test.ts) in
// two folders: one with no Purix state and one that is a git project with a store (made with the real CLI: provider set, index, adopt).
//
// What each test checks, for every command:
//   1. stdout is exactly ONE JSON document: it parses and re-serialises to the same text, so nothing else (a note, a core console.log) is on stdout;
//   2. the document parses with the command's own schema (cli/json_schemas.ts, the one that also checks it before it is written);
//   3. the document's exitCode and exitWord are the process's exit code and its word in EXIT_WORDS, and the exit code is the same as the text form's;
//   4. the notes a person reads are on stderr.
// Where a command has a text form with a fixed output, the document's fields are compared with it.
import { before, after, describe, it } from "node:test";
import { expect } from "expect";
import type { z } from "zod";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeRmSync } from "@purix/core/platform/fs_retry";
import { requestOrConsume } from "@purix/core/approvals/pending";
import { EXIT_WORDS } from "@purix/core/cli-io/exit_codes";
import {
  AuditDoc, AuditTrailDoc, AuditVerifyDoc, ConfigGetDoc, ConfigListDoc, DiagnosticsDoc, EvidenceReportDoc, LangListDoc, ApproveListDoc, LangStatusDoc, LibraryDoc, LockDoc, StatsCallsDoc, StatsDoc,
  TelemetryStatusDoc, TierStatusDoc, ToolsListDoc, ToolsPlanDoc,
} from "./cli/json_schemas.js";

const require = createRequire(import.meta.url);
const tsxLoader = pathToFileURL(require.resolve("tsx")).href;

let base = "";
let home = "";
let empty = "";
let proj = "";

type Result = { status: number | null; stdout: string; stderr: string };
function run(args: string[], cwd: string, extraEnv: Record<string, string> = {}): Result {
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home, PURIX_USER_DIR: join(home, "purix-user"), NO_COLOR: "1", FORCE_COLOR: undefined, DO_NOT_TRACK: "1", FAKE_KEY: "sk-fake", ...extraEnv };
  for (const k of ["PURIX_LLM_PROVIDER", "OPENAI_API_KEY"]) if (!(k in extraEnv)) delete env[k];
  const r = spawnSync(process.execPath, ["--import", tsxLoader, join(import.meta.dirname, "cli.ts"), ...args], { cwd, env, encoding: "utf8", timeout: 120_000 });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** stdout must be one JSON document and nothing else: it parses, and re-serialising it gives back the same text. */
function oneDocument(stdout: string): unknown {
  const doc = JSON.parse(stdout);
  expect(`${JSON.stringify(doc, null, 2)}\n`).toBe(stdout);
  return doc;
}

/** Runs `args --json`, checks the four rules above against the text form's exit code, and returns the parsed document and the raw result. */
function json<S extends z.ZodType>(schema: S, args: string[], cwd: string, env: Record<string, string> = {}): { doc: z.output<S> & { exitCode: number; exitWord: string }; r: Result; text: Result } {
  const text = run(args, cwd, env);
  const r = run([...args, "--json"], cwd, env);
  const doc = schema.parse(oneDocument(r.stdout)) as z.output<S> & { exitCode: number; exitWord: string };
  expect(r.status).toBe(doc.exitCode);
  expect(doc.exitWord).toBe(EXIT_WORDS[doc.exitCode as keyof typeof EXIT_WORDS]);
  expect({ command: args.join(" "), jsonExit: r.status }).toEqual({ command: args.join(" "), jsonExit: text.status });
  return { doc, r, text };
}

before(() => {
  base = mkdtempSync(join(tmpdir(), "purix-json2-"));
  home = join(base, "home");
  empty = join(base, "empty");
  proj = join(base, "proj");
  for (const d of [home, empty, proj]) mkdirSync(d);
  // A git project with one adopted file, made with the real CLI (no model is called by these three commands).
  writeFileSync(join(proj, "package.json"), JSON.stringify({ name: "proj", version: "1.0.0", type: "module" }));
  writeFileSync(join(proj, "tsconfig.json"), JSON.stringify({ compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, noEmit: true, skipLibCheck: true, types: [] }, include: ["*.ts"] }));
  writeFileSync(join(proj, "greet.ts"), 'export function greet(name: string): string {\n  return "hello " + name;\n}\n');
  writeFileSync(join(proj, ".gitignore"), "node_modules\n");
  const git = (a: string[]) => spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd: proj, stdio: "ignore" });
  git(["init", "-q", "."]); git(["add", "-A"]); git(["commit", "-qm", "init"]);
  for (const a of [["provider", "set", "custom", "--base-url", "http://127.0.0.1:9/v1", "--key-env", "FAKE_KEY", "--model-low", "l", "--model-high", "h", "--label", "fake"], ["index"], ["adopt", "greet.ts"]]) {
    const r = run(a, proj);
    if (a[0] === "adopt" && !/Adopted greet\.ts/.test(r.stdout + r.stderr)) throw new Error(`setup: adopt failed:\n${r.stdout}\n${r.stderr}`);
  }
});
after(() => safeRmSync(base));

describe("stats --json", () => {
  it("no state: state none, the no-state sentence, exit 0, nothing created", () => {
    const { doc, text } = json(StatsDoc, ["stats"], empty);
    expect(doc.state).toBe("none");
    expect(doc.message).toBe(text.stdout.split("\n")[0]);
    expect(doc.report).toBeNull();
    expect(readdirSync(empty)).toEqual([]);
  });
  it("with a store: the report numbers (the ones the text form prints)", () => {
    const { doc, text } = json(StatsDoc, ["stats"], proj);
    expect(doc.state).toBe("ok");
    expect(doc.report?.totalRequests).toBe(0);
    expect(text.stdout).toContain(`Requests observed: ${doc.report?.totalRequests}`);
  });
  it("--calls: the call report and the repair curve, as numbers", () => {
    const none = json(StatsCallsDoc, ["stats", "--calls"], empty);
    expect(none.doc.state).toBe("none");
    const { doc } = json(StatsCallsDoc, ["stats", "--calls"], proj);
    expect(doc.state).toBe("ok");
    expect(doc.calls?.totalCalls).toBe(0);
    expect(doc.repair).toMatchObject({ episodes: 0, notFixed: 0, repairCalls: null, repairCostUsd: null });
  });
});

describe("library --json", () => {
  it("no state, and an empty library", () => {
    expect(json(LibraryDoc, ["library"], empty).doc).toMatchObject({ state: "none", entries: [] });
    expect(json(LibraryDoc, ["library"], proj).doc).toMatchObject({ state: "ok", message: null, entries: [] });
  });
  it("an entry is listed by what the text form prints, and its edits are counted, not included", () => {
    // Seed one promoted operation with the library module itself, in the project's own store.
    const mod = import.meta.resolve("@purix/core/manifest/library");
    const seed = join(base, "seed-library.mjs");
    writeFileSync(seed, `import { promoteOperation } from ${JSON.stringify(mod)};\npromoteOperation({ component_id: "greet", operation: "modify_code", task_signature: "sig-1", description: "say hi", language: "typescript", edits: [{ path: "greet.ts", kind: "prompt_text", old_text: "SECRET-OLD-CODE", new_text: "SECRET-NEW-CODE" }] });\n`);
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, PURIX_USER_DIR: join(home, "purix-user"), NO_COLOR: "1", FORCE_COLOR: undefined };
    const s = spawnSync(process.execPath, ["--import", tsxLoader, seed], { cwd: proj, env, encoding: "utf8" });
    expect(s.status).toBe(0);
    const { doc, r, text } = json(LibraryDoc, ["library"], proj);
    expect(doc.entries).toHaveLength(1);
    expect(doc.entries[0]).toMatchObject({ componentId: "greet", operation: "modify_code", description: "say hi", usageCount: 0, language: "typescript", editCount: 1 });
    expect(text.stdout).toContain("greet  modify_code  used 0x  — say hi");
    expect(r.stdout).not.toContain("SECRET-OLD-CODE");
    expect(r.stdout).not.toContain("SECRET-NEW-CODE");
  });
});

describe("audit-log verify --json", () => {
  it("no state: state none, exit 0", () => {
    expect(json(AuditVerifyDoc, ["audit-log", "verify"], empty).doc).toMatchObject({ state: "none", recordCount: null });
  });
  it("a chain nothing anchors: not_anchored, exit 0 and the warning on stderr; with --require-anchor exit 1 and the error on stderr", () => {
    const a = json(AuditVerifyDoc, ["audit-log", "verify"], proj);
    expect(a.doc).toMatchObject({ state: "not_anchored", recordCount: 1, anchor: null });
    expect(a.r.stderr).toContain("⚠ Audit chain CONSISTENT, NOT ANCHORED");
    expect(a.doc.message).toBe(a.text.stderr.replace(/^⚠ /, "").trim());
    const b = json(AuditVerifyDoc, ["audit-log", "verify", "--require-anchor"], proj);
    expect(b.doc).toMatchObject({ state: "not_anchored", exitCode: 1, exitWord: "check_failed" });
    expect(b.r.stderr).toContain("🛑 Audit chain CONSISTENT, NOT ANCHORED");
    expect(b.r.stderr).toBe(b.text.stderr);
  });
  it("a head the chain holds: anchored; a head it does not hold: failed (exit 1)", () => {
    const head = (JSON.parse(run(["evidence", "report", "--json"], proj).stdout) as { chain: { head: string } }).chain.head;
    const ok = json(AuditVerifyDoc, ["audit-log", "verify", "--expect-head", `sha256:${head}`], proj);
    expect(ok.doc).toMatchObject({ state: "anchored", exitCode: 0, recordCount: 1, anchor: { head, source: "supplied" }, newerRecords: 0 });
    const bad = json(AuditVerifyDoc, ["audit-log", "verify", "--expect-head", `sha256:${"a".repeat(64)}`], proj);
    expect(bad.doc).toMatchObject({ state: "failed", exitCode: 1 });
    expect(bad.r.stderr).toBe(bad.text.stderr);
  });
  it("a malformed --expect-head: bad_input, exit 1, the same sentence on stderr", () => {
    const { doc, r, text } = json(AuditVerifyDoc, ["audit-log", "verify", "--expect-head", "nope"], proj);
    expect(doc.state).toBe("bad_input");
    expect(r.stderr).toBe(text.stderr);
  });
});

describe("audit-log trail --json", () => {
  const PRO = { NODE_ENV: "test", PURIX_DEV_TIER: "pro" };
  it("a free tier cannot export: exit 1, stdout empty, the reason on stderr (as the text form)", () => {
    const r = run(["audit-log", "trail", "--json"], proj);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("is a Pro feature");
    expect(r.stderr).toBe(run(["audit-log", "trail"], proj).stderr);
  });
  it("with entitlement: the envelope, a state, and the same fields --format json prints", () => {
    const { doc } = json(AuditTrailDoc, ["audit-log", "trail"], proj, PRO);
    // The text form's default is Markdown, so the comparison is with --format json.
    const old = JSON.parse(run(["audit-log", "trail", "--format", "json"], proj, PRO).stdout) as Record<string, unknown>;
    expect(doc.state).toBe("ok");
    const { generated_at: _g1, ...a } = doc as unknown as Record<string, unknown>;
    const { generated_at: _g2, ...b } = old;
    for (const k of ["schema", "version", "exitCode", "exitWord", "state"]) delete a[k];
    expect(a).toEqual(b);
  });
  it("no state: state none, exit 0", () => {
    expect(json(AuditTrailDoc, ["audit-log", "trail"], empty, PRO).doc).toMatchObject({ state: "none" });
  });
  it("--json cannot be combined with --out or --format markdown: exit 2, stdout empty; --format json is fine; the old --format json is unchanged", () => {
    for (const extra of [["--out", join(base, "x.json")], ["--format", "markdown"]]) {
      const r = run(["audit-log", "trail", "--json", ...extra], proj, PRO);
      expect({ extra, status: r.status, stdout: r.stdout }).toEqual({ extra, status: 2, stdout: "" });
      expect(r.stderr).toContain("cannot be combined");
    }
    expect(existsSync(join(base, "x.json"))).toBe(false);
    const both = run(["audit-log", "trail", "--json", "--format", "json"], proj, PRO);
    expect(both.status).toBe(0);
    expect(AuditTrailDoc.parse(oneDocument(both.stdout)).state).toBe("ok");
  });
});

describe("audit --json", () => {
  it("no store: pinning, a vuln scan that did not run (with its reason), no idiom check", () => {
    const { doc } = json(AuditDoc, ["audit"], empty);
    expect(doc.vuln?.ran).toBe(false);
    expect(doc.vuln?.reason).toMatch(/nothing to resolve an audit against/);
    expect(doc.idiom).toBeNull();
    expect(doc.trackedFileCount).toBe(0);
    expect(readdirSync(empty)).toEqual([]);
  });
  it("in a project with a tracked file: the file is counted and the idiom check is reported as run or skipped, never silently absent", () => {
    const { doc, text } = json(AuditDoc, ["audit"], proj);
    expect(doc.trackedFileCount).toBeGreaterThan(0);
    expect(doc.idiom).not.toBeNull();
    if (doc.idiom && !doc.idiom.ran) expect(doc.idiom.skippedReason).toBeTruthy();
    expect(text.stdout).toContain("Idiom check");
  });
  it("a pinned range is a finding with the section and the reason", () => {
    const dir = join(base, "pins"); mkdirSync(dir);
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "p", version: "1.0.0", dependencies: { left: "^1.2.3", right: "2.0.0" } }));
    const { doc } = json(AuditDoc, ["audit"], dir);
    expect(doc.pinning).toEqual([{ name: "left", declaredRange: "^1.2.3", section: "dependencies", reason: expect.stringContaining("caret") }]);
  });
});

describe("diagnostics --json", () => {
  it("no logs: an empty list, exit 0", () => {
    expect(json(DiagnosticsDoc, ["diagnostics"], empty).doc.logs).toEqual([]);
  });
  it("log lines are redacted in the document exactly as in the text form", () => {
    const dir = join(home, ".purix", "logs"); mkdirSync(dir, { recursive: true });
    const day = new Date().toISOString().slice(0, 10);
    writeFileSync(join(dir, `purix-${day}.log`), `${JSON.stringify({ message: "failed at /home/someone/secret/file.ts with key AKIAABCDEFGHIJKLMNOP" })}\n`);
    const { doc, r, text } = json(DiagnosticsDoc, ["diagnostics"], empty);
    expect(doc.logs).toHaveLength(1);
    expect(r.stdout).not.toContain("AKIAABCDEFGHIJKLMNOP");
    expect(r.stdout).not.toContain("/home/someone");
    expect(doc.logs[0]).toContain("[REDACTED_SECRET]");
    expect(text.stdout).toContain(doc.logs[0]!);
  });
});

describe("tier-status --json", () => {
  it("free: the limits the text form prints", () => {
    const { doc, text } = json(TierStatusDoc, ["tier-status"], empty);
    expect(doc).toMatchObject({ tier: "free", componentLimit: null, auditExport: false, webhooks: false, refreshNote: null });
    expect(text.stdout).toContain("Tier: free");
  });
  it("pro (test-only tier override)", () => {
    expect(json(TierStatusDoc, ["tier-status"], empty, { NODE_ENV: "test", PURIX_DEV_TIER: "pro" }).doc).toMatchObject({ tier: "pro", auditExport: true, webhooks: true });
  });
});

describe("telemetry status --json", () => {
  it("off by default, and nothing is sent: the same facts the text form prints", () => {
    const { doc, text } = json(TelemetryStatusDoc, ["telemetry", "status"], empty);
    expect(doc).toMatchObject({ telemetry: "off", sharingNow: false, sharingReason: "do_not_track", crashDiagnostics: false, uploadAvailable: false });
    // The install id is random and is not stored while telemetry is off, so each run prints a new one; only its form can be compared.
    expect(doc.installId).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
    expect(text.stdout).toMatch(/Install id: {10}[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/);
    expect(Number.isInteger(doc.ledgerRows)).toBe(true);
  });
});

describe("evidence report --json", () => {
  it("no store: state absent, exit 2 (as the text form), the sentence on stderr", () => {
    const { doc, r, text } = json(EvidenceReportDoc, ["evidence", "report"], empty);
    expect(doc).toMatchObject({ state: "absent", exitCode: 2, outcome: null, chain: null, markdown: null });
    expect(r.stderr).toBe(text.stderr);
  });
  it("with a store: the outcome, the chain check, the components, and the Markdown report identical to the text form's", () => {
    const { doc, text } = json(EvidenceReportDoc, ["evidence", "report"], proj);
    expect(doc.state).toBe("ok");
    expect(doc.outcome).toBe("skipped");
    expect(doc.chain).toMatchObject({ valid: true, recordCount: 1, reason: null });
    expect(doc.components).toEqual([expect.objectContaining({ id: "greet", status: "pending" })]);
    // The report has one line that differs between two runs, "Generated: <time>"; everything else is the same text.
    const noTime = (t: string | null) => (t ?? "").replace(/- Generated: \S+/, "- Generated: <time>");
    expect(noTime(doc.markdown)).toBe(noTime(text.stdout));
  });
  it("--json with --out is refused: exit 2, stdout empty, no file", () => {
    const out = join(base, "report.md");
    const r = run(["evidence", "report", "--json", "--out", out], proj);
    expect({ status: r.status, stdout: r.stdout, file: existsSync(out) }).toEqual({ status: 2, stdout: "", file: false });
  });
});

describe("lang and tools --json", () => {
  it("lang list: every language with its tool counts, in the words of the text form", () => {
    const { doc, text } = json(LangListDoc, ["lang", "list"], empty);
    const ids = doc.languages.map((l) => l.id);
    expect(ids).toEqual(expect.arrayContaining(["python", "typescript"]));
    for (const l of doc.languages) {
      const words = l.tools.needed === 0 ? "none needed" : l.tools.missing === 0 ? "ready" : `${l.tools.missing} of ${l.tools.needed} missing`;
      expect(text.stdout).toContain(`• ${l.id} (min v${l.minSupportedVersion}) — tools: ${words}`);
    }
  });
  it("lang status: found, with capabilities or built-in, and the tools; an unknown language is found: false with exit 1 and the sentence on stderr", () => {
    const ts = json(LangStatusDoc, ["lang", "status", "typescript"], empty);
    expect(ts.doc).toMatchObject({ id: "typescript", found: true, message: null });
    expect(ts.doc.tools.length).toBeGreaterThan(0);
    expect(ts.text.stdout).toContain("Tools (managed by `purix tools`):");
    const nope = json(LangStatusDoc, ["lang", "status", "nope"], empty);
    expect(nope.doc).toMatchObject({ found: false, exitCode: 1, tools: [] });
    expect(nope.r.stderr).toBe(nope.text.stderr);
  });
  it("tools list: the catalog, narrowed by --group; an unknown group is a bad call (stdout empty, exit 1, as the text form)", () => {
    const all = json(ToolsListDoc, ["tools", "list"], empty);
    expect(all.doc.group).toBeNull();
    expect(all.doc.tools.length).toBeGreaterThan(0);
    for (const t of all.doc.tools) expect(all.text.stdout).toContain(`${t.id.padEnd(11)} ${t.version.padEnd(8)}`);
    const testing = json(ToolsListDoc, ["tools", "list", "--group", "testing"], empty);
    expect(testing.doc.group).toBe("testing");
    expect(testing.doc.tools.every((t) => t.group === "testing")).toBe(true);
    const bad = run(["tools", "list", "--group", "bad", "--json"], empty);
    expect({ status: bad.status, stdout: bad.stdout }).toEqual({ status: 1, stdout: "" });
    expect(bad.stderr).toBe(run(["tools", "list", "--group", "bad"], empty).stderr);
  });
  it("tools plan --for: the plan per language; with no project files, every catalog language and the note on stderr", () => {
    const py = json(ToolsPlanDoc, ["tools", "plan", "--for", "python"], empty);
    expect(py.doc.languages).toEqual(["python"]);
    expect(py.doc.allCatalogLanguages).toBe(false);
    expect(py.doc.plan[0]?.needs.length).toBeGreaterThan(0);
    for (const n of py.doc.plan[0]!.needs) expect(["installed", "project-provided", "missing", "no-candidate"]).toContain(n.state);
    const all = json(ToolsPlanDoc, ["tools", "plan"], empty);
    expect(all.doc.allCatalogLanguages).toBe(true);
    expect(all.r.stderr).toContain("no project files found here");
    expect(all.text.stdout).toContain("no project files found here");
    const here = json(ToolsPlanDoc, ["tools", "plan"], proj);
    expect(here.doc).toMatchObject({ allCatalogLanguages: false, languages: ["typescript"] });
    expect(here.r.stderr).not.toContain("no project files found here");
  });
});

describe("config --json", () => {
  it("config get: a key that is not set, and one that is (stored as a number, as the text form coerces it)", () => {
    expect(json(ConfigGetDoc, ["config", "get", "no-such-key"], proj).doc).toMatchObject({ key: "no-such-key", set: false, value: null });
    expect(run(["config", "set", "milestone-threshold", "100"], proj).status).toBe(0);
    const { doc, text } = json(ConfigGetDoc, ["config", "get", "milestone-threshold"], proj);
    expect(doc).toMatchObject({ set: true, value: 100 });
    expect(text.stdout.trim()).toBe("100");
    expect(run(["config", "set", "show-savings", "false"], proj).status).toBe(0);
    expect(json(ConfigGetDoc, ["config", "get", "show-savings"], proj).doc.value).toBe(false);
  });
  it("config list and config: the optional flows, the same in both", () => {
    const a = json(ConfigListDoc, ["config", "list"], empty);
    const b = run(["config", "--json"], empty);
    expect(b.status).toBe(0);
    expect(ConfigListDoc.parse(oneDocument(b.stdout)).flows).toEqual(a.doc.flows);
    expect(a.doc.flows.map((f) => f.id)).toEqual(["telemetry", "crash-diagnostics", "savings-sync", "llm-provider", "webhook"]);
    for (const f of a.doc.flows) expect(a.text.stdout).toContain(`${f.title}: ${f.state.toUpperCase()}`);
    expect(readdirSync(empty)).toEqual([]);
  });
});

describe("approve --json (list mode)", () => {
  it("nothing waiting: an empty list, the sentence on stderr, and the text form's exit code", () => {
    const { doc, r, text } = json(ApproveListDoc, ["approve", "--list"], empty);
    expect(doc).toMatchObject({ scope: "pending", requests: [], message: "No requests are waiting. (--all shows finished ones.)", exitCode: 0 });
    expect(r.stderr).toContain("No requests are waiting");
    expect(text.stdout).toBe("No requests are waiting. (--all shows finished ones.)\n");
    expect(readdirSync(empty)).toEqual([]);
  });
  it("a waiting request: the document carries the rows the text form prints, and the text form is unchanged", () => {
    // The request is signed with the key in the user directory, so make it with the same user directory the spawned processes use.
    const savedUserDir = process.env.PURIX_USER_DIR;
    process.env.PURIX_USER_DIR = join(home, "purix-user");
    const rec = requestOrConsume(proj, { tool: "purix_index", checkpointKind: "mcp_index_full", componentId: null, args: { full: true }, summary: "Full indexing: re-index", message: "MCP Agent requests full codebase re-index. Approve?", client: "agent-x" }).record;
    if (savedUserDir === undefined) delete process.env.PURIX_USER_DIR; else process.env.PURIX_USER_DIR = savedUserDir;
    const { doc, text } = json(ApproveListDoc, ["approve", "--list"], proj);
    expect(doc.requests).toEqual([{ id: rec.id, state: "pending", tool: "purix_index", componentId: null, expiresAt: rec.expiresAt, summary: "Full indexing: re-index" }]);
    expect(doc.message).toBeNull();
    // The text form is byte-identical to what it printed before --json existed: two lines per request.
    expect(text.stdout).toBe(`${rec.id}  pending  purix_index  -  expires ${rec.expiresAt}\n    Full indexing: re-index\n`);
    const all = json(ApproveListDoc, ["approve", "--list", "--all"], proj);
    expect(all.doc.scope).toBe("all");
    // No id, no --show and no --register with --json: a bad call, nothing on stdout, exit 2.
    const bad = run(["approve", rec.id, "--json"], proj);
    expect({ status: bad.status, stdout: bad.stdout }).toEqual({ status: 2, stdout: "" });
  });
});

describe("lock --json (run last: it writes purix.lock.json)", () => {
  it("no state: state none, exit 1, the sentence on stderr, nothing written", () => {
    const { doc, r, text } = json(LockDoc, ["lock"], empty);
    expect(doc).toMatchObject({ state: "none", exitCode: 1, file: null });
    expect(r.stderr).toBe(text.stderr);
    expect(readdirSync(empty)).toEqual([]);
  });
  it("with a store: the file is written, and it is byte-identical to the one the text form writes", () => {
    const { doc } = json(LockDoc, ["lock"], proj);
    expect(doc).toMatchObject({ state: "written", file: "purix.lock.json", components: 1, files: 1, missing: [] });
    const fromJson = readFileSync(join(proj, "purix.lock.json"), "utf8");
    // json() already ran the text form first and the JSON form second, so the file on disk is the JSON run's. Run the text form once more and compare.
    expect(run(["lock"], proj).status).toBe(0);
    expect(readFileSync(join(proj, "purix.lock.json"), "utf8")).toBe(fromJson);
  });
});

describe("--help shows the flag on each command", () => {
  it("every command in this round lists --json", () => {
    for (const args of [["stats"], ["library"], ["audit"], ["audit-log", "verify"], ["audit-log", "trail"], ["diagnostics"], ["tier-status"], ["telemetry", "status"], ["evidence", "report"], ["lock"], ["approve"],
      ["lang", "list"], ["lang", "status"], ["tools", "list"], ["tools", "plan"], ["config"], ["config", "list"], ["config", "get"]]) {
      const r = run([...args, "--help"], empty);
      expect({ args, has: r.stdout.includes("--json") }).toEqual({ args, has: true });
    }
  });
});
