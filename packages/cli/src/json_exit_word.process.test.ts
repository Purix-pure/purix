// WP-3.2: every enveloped `--json` document carries `exitCode` and `exitWord`, and `exitWord` is EXIT_WORDS[exitCode].
//
// Two parts, both table-driven:
//   1. STATIC. Every document schema exported by cli/json_schemas.ts (found by iterating the module's exports, so a schema another change adds is covered
//      without editing this file) has `exitCode` and `exitWord` in its shape. A schema that lost either field fails here.
//   2. PROCESS. One real CLI process per row of the table below, one or more rows for each family of commands. The document on stdout must carry both fields,
//      `exitCode` must equal the process's exit status, and `exitWord` must equal EXIT_WORDS[exitCode]. Rows with a non-zero exit are included on purpose.
//
// Covered by the process part: check, doctor, digest, provider list, provider status (the five whose schemas live in json_output.process.test.ts), and stats,
// stats --calls, library, audit, audit-log verify, audit-log trail, diagnostics, tier-status, telemetry status, evidence report, lock, lang list, lang status,
// tools list, tools plan, config get, config list, secret status. NOT covered because they print no enveloped document: `status --json` (the manifest entries
// as a bare JSON array) and any command without `--json`. A command another change adds is covered by part 1 (its schema) but needs a row here for part 2.
import { before, after, describe, it } from "node:test";
import { expect } from "expect";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeRmSync } from "@purix/core/platform/fs_retry";
import { EXIT_WORDS } from "@purix/core/cli-io/exit_codes";
import * as schemas from "./cli/json_schemas.js";

const tsxLoader = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;

describe("every exported --json document schema has exitCode and exitWord", () => {
  const docs = Object.entries(schemas).filter(([, v]) => {
    const shape = (v as { shape?: Record<string, unknown> }).shape;
    return shape !== undefined && "schema" in shape && "version" in shape;
  });

  it("finds the document schemas (there is at least one, and ObservabilityReportSchema is not one)", () => {
    expect(docs.length).toBeGreaterThanOrEqual(17);
    expect(docs.map(([name]) => name)).not.toContain("ObservabilityReportSchema");
  });

  for (const [name, schema] of docs) {
    it(`${name}: exitCode and exitWord are in the shape`, () => {
      const shape = (schema as unknown as { shape: Record<string, unknown> }).shape;
      expect(Object.keys(shape)).toEqual(expect.arrayContaining(["schema", "version", "exitCode", "exitWord"]));
    });
  }
});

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

before(() => {
  base = mkdtempSync(join(tmpdir(), "purix-exitword-"));
  home = join(base, "home");
  empty = join(base, "empty");
  proj = join(base, "proj");
  for (const d of [home, empty, proj]) mkdirSync(d);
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

type Row = { family: string; args: string[]; where: "empty" | "proj"; env?: Record<string, string>; expectCode?: number };
const ROWS: Row[] = [
  // check, doctor, digest, provider: the five whose schemas are not in json_schemas.ts
  { family: "check", args: ["check"], where: "empty", expectCode: 0 },
  { family: "check", args: ["check", "--strict"], where: "empty", expectCode: 1 },
  { family: "doctor", args: ["doctor"], where: "empty", expectCode: 0 },
  { family: "digest", args: ["digest"], where: "empty", expectCode: 0 },
  { family: "provider", args: ["provider", "list"], where: "empty", expectCode: 0 },
  { family: "provider", args: ["provider", "status"], where: "proj", expectCode: 0 },
  // observability
  { family: "stats", args: ["stats"], where: "proj", expectCode: 0 },
  { family: "stats", args: ["stats", "--calls"], where: "empty", expectCode: 0 },
  { family: "library", args: ["library"], where: "proj", expectCode: 0 },
  { family: "audit", args: ["audit"], where: "proj", expectCode: 0 },
  { family: "audit-log", args: ["audit-log", "verify"], where: "proj" },
  { family: "audit-log", args: ["audit-log", "verify", "--expect-head", `sha256:${"a".repeat(64)}`], where: "proj", expectCode: 1 },
  { family: "audit-log", args: ["audit-log", "trail"], where: "proj", env: { NODE_ENV: "test", PURIX_DEV_TIER: "pro" }, expectCode: 0 },
  { family: "diagnostics", args: ["diagnostics"], where: "empty", expectCode: 0 },
  // tier, telemetry, evidence, lock
  { family: "tier", args: ["tier-status"], where: "empty", expectCode: 0 },
  { family: "telemetry", args: ["telemetry", "status"], where: "empty", expectCode: 0 },
  { family: "evidence", args: ["evidence", "report"], where: "proj", expectCode: 0 },
  { family: "evidence", args: ["evidence", "report"], where: "empty", expectCode: 2 },
  { family: "lock", args: ["lock"], where: "proj", expectCode: 0 },
  // lang, tools, config, secret
  { family: "lang", args: ["lang", "list"], where: "empty", expectCode: 0 },
  { family: "lang", args: ["lang", "status", "typescript"], where: "empty", expectCode: 0 },
  { family: "lang", args: ["lang", "status", "nope"], where: "empty", expectCode: 1 },
  { family: "tools", args: ["tools", "list"], where: "empty", expectCode: 0 },
  { family: "tools", args: ["tools", "plan", "--for", "python"], where: "empty", expectCode: 0 },
  { family: "config", args: ["config", "list"], where: "proj", expectCode: 0 },
  { family: "config", args: ["config", "get", "no-such-key"], where: "proj", expectCode: 0 },
  { family: "secret", args: ["secret", "status"], where: "empty", expectCode: 0 },
];

describe("process: the document's exitWord is EXIT_WORDS[exitCode] and exitCode is the exit status", () => {
  for (const row of ROWS) {
    it(`${row.family}: purix ${row.args.join(" ")} --json (${row.where})`, () => {
      const r = run([...row.args, "--json"], row.where === "empty" ? empty : proj, row.env ?? {});
      const doc = JSON.parse(r.stdout) as Record<string, unknown>;
      expect(typeof doc.exitCode).toBe("number");
      expect(typeof doc.exitWord).toBe("string");
      expect(r.status).toBe(doc.exitCode);
      expect(doc.exitWord).toBe(EXIT_WORDS[doc.exitCode as keyof typeof EXIT_WORDS]);
      if (row.expectCode !== undefined) expect(doc.exitCode).toBe(row.expectCode);
    });
  }
});
