// WP-1.2: `purix provider status` and `purix doctor` say so when a configured model id has no capability record. Real CLI as a child
// process (Linux), fake key, no model call (neither command makes one). What it does not prove: Windows or macOS.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeRmSync } from "@purix/core/platform/fs_retry";

const tsxLoader = createRequire(import.meta.url).resolve("tsx");

describe("unknown model id warning (real CLI)", () => {
  let root: string, work: string;
  const run = (args: string[], extra: NodeJS.ProcessEnv) => {
    const env: NodeJS.ProcessEnv = {
      ...process.env, HOME: join(root, "home"), USERPROFILE: join(root, "home"), PURIX_USER_DIR: join(root, "userdir"),
      PURIX_DEP_LOOKUP: "", CI: "", PURIX_DUPLICATION_CHECK: "", PURIX_LLM_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "ak-test", ...extra,
    };
    const r = spawnSync(process.execPath, ["--import", pathToFileURL(tsxLoader).href, join(import.meta.dirname, "..", "..", "cli.ts"), ...args], { cwd: work, env, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"], timeout: 90_000 });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr };
  };
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "purix-modelwarn-"));
    work = join(root, "work");
    mkdirSync(join(root, "home"), { recursive: true });
    mkdirSync(work, { recursive: true });
  });
  afterEach(() => safeRmSync(root));

  it("provider status: default models are recorded, so there is no note", () => {
    const r = run(["provider", "status"], {});
    expect(r.status).toBe(0);
    expect(r.stdout).not.toContain("Note:");
    const j = JSON.parse(run(["provider", "status", "--json"], {}).stdout);
    expect(j.warnings).toEqual([]);
  });

  it("provider status: an unrecorded model id gets a note naming it, in text and in --json", () => {
    const env = { PURIX_ANTHROPIC_MODEL_LOW: "claude-unknown-9" };
    const t = run(["provider", "status"], env);
    expect(t.status).toBe(0);
    expect(t.stdout).toContain('Note: Purix has no capability record for model "claude-unknown-9" (anthropic)');
    const j = JSON.parse(run(["provider", "status", "--json"], env).stdout);
    expect(j.warnings.length).toBe(1);
    expect(j.warnings[0]).toContain("claude-unknown-9");
    expect(j.models.low).toBe("claude-unknown-9");
  });

  it("doctor: the same warning, and none when every model is recorded", () => {
    const warned = run(["doctor"], { PURIX_ANTHROPIC_MODEL_HIGH: "claude-unknown-9" });
    expect(warned.status).toBe(0);
    expect(warned.stdout).toContain('Note: Purix has no capability record for model "claude-unknown-9"');
    expect(JSON.parse(run(["doctor", "--json"], { PURIX_ANTHROPIC_MODEL_HIGH: "claude-unknown-9" }).stdout).modelWarnings.length).toBe(1);
    const clean = run(["doctor"], {});
    expect(clean.stdout).not.toContain("capability record");
    expect(JSON.parse(run(["doctor", "--json"], {}).stdout).modelWarnings).toEqual([]);
  });
});
