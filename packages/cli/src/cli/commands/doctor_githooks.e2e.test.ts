// `purix doctor` and `purix git-hooks` through the real CLI as a child process (Linux). Run with the real `git`. What this does not prove:
// Windows or macOS, a live agent, or bubblewrap starting (none is installed where this was written, so isolation reads "not isolated").
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeRmSync } from "@purix/core/platform/fs_retry";

const tsxLoader = createRequire(import.meta.url).resolve("tsx");

describe("purix doctor and purix git-hooks (real CLI)", () => {
  let root: string;
  let work: string;
  const run = (args: string[], cwd = work) => {
    const env: NodeJS.ProcessEnv = {
      ...process.env, HOME: join(root, "home"), USERPROFILE: join(root, "home"), PURIX_USER_DIR: join(root, "userdir"),
      PURIX_DEP_LOOKUP: "", CI: "", PURIX_DUPLICATION_CHECK: "",
    };
    const r = spawnSync(process.execPath, ["--import", pathToFileURL(tsxLoader).href, join(import.meta.dirname, "..", "..", "cli.ts"), ...args], { cwd, env, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"], timeout: 90_000 });
    return { status: r.status, out: `${r.stdout}${r.stderr}`, stdout: r.stdout };
  };
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "purix-doctor-e2e-"));
    work = join(root, "work");
    mkdirSync(join(root, "home"), { recursive: true });
    mkdirSync(work, { recursive: true });
  });
  afterEach(() => safeRmSync(root));

  it("doctor in an empty folder works, says there is no project, exits 0 and creates nothing", () => {
    const r = run(["doctor"]);
    expect(r.status).toBe(0);
    expect(r.out).toMatch(/No project folder here/);
    expect(r.out).toMatch(/Not isolated|Not checked/);
    expect(readdirSync(work)).toEqual([]);
  });

  it("doctor --json is valid JSON with every fact in one of the four states", () => {
    const j = JSON.parse(run(["doctor", "--json"]).stdout) as { facts: { id: string; state: string }[] };
    expect(j.facts.length).toBeGreaterThan(8);
    for (const f of j.facts) expect(["on", "off", "not-checked", "not-isolated"]).toContain(f.state);
    expect(j.facts.find((f) => f.id === "package-existence")!.state).toBe("off");
  });

  it("git-hooks install in a repository, doctor then shows them on, uninstall removes them", () => {
    spawnSync("git", ["init", "-q"], { cwd: work });
    const inst = run(["git-hooks", "install"]);
    expect(inst.status).toBe(0);
    expect(inst.out).toContain("pre-commit");
    expect(existsSync(join(work, ".git", "hooks", "pre-push"))).toBe(true);
    expect(readFileSync(join(work, ".git", "hooks", "pre-commit"), "utf8")).toContain("purix-managed git hook");
    expect(run(["git-hooks", "status"]).out).toContain("pre-commit, pre-push");
    const j = JSON.parse(run(["doctor", "--json"]).stdout) as { facts: { id: string; state: string }[] };
    expect(j.facts.find((f) => f.id === "git-hooks")!.state).toBe("on");
    expect(run(["git-hooks", "uninstall"]).status).toBe(0);
    expect(existsSync(join(work, ".git", "hooks", "pre-commit"))).toBe(false);
    expect(existsSync(join(work, ".purix"))).toBe(false);
  });

  it("git-hooks install outside a repository exits 1 and writes nothing", () => {
    const r = run(["git-hooks", "install"]);
    expect(r.status).toBe(1);
    expect(r.out).toMatch(/not inside a git repository/i);
    expect(readdirSync(work)).toEqual([]);
  });
});
