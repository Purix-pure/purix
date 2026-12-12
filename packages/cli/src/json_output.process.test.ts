// WP-3.1: each --json command is run as a real process. stdout must be exactly one JSON document that carries the common envelope, the
// diagnostics must not be on stdout, and the exit code must be the documented one. The schemas here describe what docs/CLI_JSON.md lists.
// (They validate the output; they are not what builds it. See the handoff.)
import { describe, it } from "node:test";
import { expect } from "expect";
import { z } from "zod";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeRmSync } from "@purix/core/platform/fs_retry";
import { EXIT, EXIT_WORDS } from "@purix/core/cli-io/exit_codes";

const require = createRequire(import.meta.url);
const tsxLoader = require.resolve("tsx");

function run(args: string[], cwd: string, home: string, extraEnv: Record<string, string> = {}): { status: number | null; stdout: string; stderr: string } {
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home, PURIX_USER_DIR: join(home, "purix-user"), APPDATA: join(home, "AppData", "Roaming"), LOCALAPPDATA: join(home, "AppData", "Local"), ...extraEnv };
  for (const k of ["PURIX_LLM_PROVIDER", "OPENAI_API_KEY"]) if (!(k in extraEnv)) delete env[k];
  const r = spawnSync(process.execPath, ["--import", pathToFileURL(tsxLoader).href, join(import.meta.dirname, "cli.ts"), ...args], { cwd, env, encoding: "utf8", timeout: 60_000 });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

const Envelope = z.object({ schema: z.string().or(z.literal(1)), version: z.number().int().positive(), exitCode: z.number().int(), exitWord: z.string() });
const Doctor = Envelope.extend({ schema: z.literal("purix.doctor"), folder: z.string(), project: z.string().nullable(), facts: z.array(z.object({ label: z.string(), state: z.string() }).passthrough()), summary: z.string() });
const Digest = Envelope.extend({ schema: z.literal("purix.digest"), state: z.enum(["none", "unreadable"]), message: z.string() });
const Check = Envelope.extend({ schema: z.literal(1), outcome: z.string(), strict: z.boolean(), sections: z.array(z.unknown()), summary: z.string() });
const ProviderList = Envelope.extend({ schema: z.literal("purix.provider.list"), active: z.string().nullable(), providers: z.array(z.object({ id: z.string(), label: z.string(), keyEnvVar: z.string(), active: z.boolean() })).min(1) });
const ProviderStatus = Envelope.extend({ schema: z.literal("purix.provider.status"), active: z.string().nullable(), label: z.string().nullable(), chosenBy: z.string().nullable(), models: z.object({ low: z.string(), high: z.string() }).nullable(), key: z.object({ envVar: z.string(), source: z.string().nullable(), conflict: z.boolean() }).nullable(), error: z.string().nullable() });

/** stdout must be one JSON document and nothing else: it parses, and re-serialising it gives back the same text. */
function oneDocument(stdout: string): unknown {
  const doc = JSON.parse(stdout);
  expect(`${JSON.stringify(doc, null, 2)}\n`).toBe(stdout);
  return doc;
}

function withDirs(fn: (dir: string, home: string) => void): void {
  const base = mkdtempSync(join(tmpdir(), "purix-json-"));
  const dir = join(base, "proj");
  const home = join(base, "home");
  require("node:fs").mkdirSync(dir);
  require("node:fs").mkdirSync(home);
  try { fn(dir, home); } finally { safeRmSync(base); }
}

describe("WP-3.1 --json commands run as processes", () => {
  it("doctor --json: one document with the envelope, exit 0, nothing created", () => withDirs((dir, home) => {
    const r = run(["doctor", "--json"], dir, home);
    expect(r.status).toBe(EXIT.OK);
    const d = Doctor.parse(oneDocument(r.stdout));
    expect(d.exitCode).toBe(0);
    expect(d.exitWord).toBe(EXIT_WORDS[0]);
    expect(readdirSync(dir)).toEqual([]);
  }));

  it("digest --json in a folder with no state: one document saying so, exit 0 (it was prose before)", () => withDirs((dir, home) => {
    const r = run(["digest", "--json"], dir, home);
    expect(r.status).toBe(EXIT.OK);
    const d = Digest.parse(oneDocument(r.stdout));
    expect(d.state).toBe("none");
    expect(readdirSync(dir)).toEqual([]);
  }));

  it("digest --json with a bad --days: exit 2, and stdout is empty (the explanation is on stderr)", () => withDirs((dir, home) => {
    const r = run(["digest", "--days", "0", "--json"], dir, home);
    expect(r.status).toBe(EXIT.USAGE);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("--days");
  }));

  it("check --json: the report as before (schema stays the number 1) plus version and exitWord", () => withDirs((dir, home) => {
    const r = run(["check", "--json"], dir, home);
    expect(r.status).toBe(EXIT.OK);
    const c = Check.parse(oneDocument(r.stdout));
    expect(c.exitCode).toBe(0);
    expect(c.exitWord).toBe("ok");
  }));

  it("provider list --json: one document, the registry, exit 0; the active one is marked", () => withDirs((dir, home) => {
    const r = run(["provider", "list", "--json"], dir, home, { PURIX_LLM_PROVIDER: "openai" });
    expect(r.status).toBe(EXIT.OK);
    const p = ProviderList.parse(oneDocument(r.stdout));
    expect(p.active).toBe("openai");
    expect(p.providers.filter((x) => x.active).map((x) => x.id)).toEqual(["openai"]);
    expect(readdirSync(dir)).toEqual([]);
  }));

  it("provider status --json: names where the key came from and never prints it", () => withDirs((dir, home) => {
    const r = run(["provider", "status", "--json"], dir, home, { PURIX_LLM_PROVIDER: "openai", OPENAI_API_KEY: "sk-SECRET-VALUE-123" });
    expect(r.status).toBe(EXIT.OK);
    expect(r.stdout + r.stderr).not.toContain("SECRET-VALUE");
    const p = ProviderStatus.parse(oneDocument(r.stdout));
    expect(p.active).toBe("openai");
    expect(p.key).toMatchObject({ envVar: "OPENAI_API_KEY", source: "environment", conflict: false });
  }));

  it("provider status --json with nothing configured: active null, exit 0 (as the text form)", () => withDirs((dir, home) => {
    const r = run(["provider", "status", "--json"], dir, home);
    expect(r.status).toBe(EXIT.OK);
    expect(ProviderStatus.parse(oneDocument(r.stdout)).active).toBeNull();
  }));

  it("--help shows the flag on each command", () => withDirs((dir, home) => {
    for (const args of [["doctor"], ["digest"], ["check"], ["provider", "list"], ["provider", "status"], ["status"]]) {
      const r = run([...args, "--help"], dir, home);
      expect(r.stdout).toContain("--json");
    }
  }));
});
