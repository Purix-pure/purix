// S6.1: git pre-commit and pre-push hooks that run `purix check`. These tests use REAL git (2.43 on Linux when written) in temp repositories:
// the hooks are installed, then `git commit` and `git push` are run, so "blocks", "lets through" and "--no-verify skips" are observed,
// not assumed. The `purix` they call is a small shell script standing in for the real program (exit code and arguments are recorded).
// NOT run: Windows, macOS, a real `purix` binary, Git for Windows' bundled shell. The Windows-specific rules (LF bytes, CRLF tolerated when
// reading, drive-letter paths) are covered only by unit tests that pass `platform: "win32"` in; see the handoff.
import { describe, test, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { spawnSync as nodeSpawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeRmSync } from "../platform/fs_retry.js";
import {
  GIT_HOOK_NAMES,
  classifyGitHook,
  installGitHooks,
  locateGitHooks,
  readGitHooksSummary,
  renderGitHook,
  uninstallGitHooks,
} from "./git_hooks.js";

const gitOk = nodeSpawn("git", ["--version"]).status === 0;
const T = gitOk ? test : test.skip;

function git(cwd: string, args: string[], env: NodeJS.ProcessEnv = process.env): { status: number | null; out: string } {
  // A timeout, so a hook that hangs fails the test instead of hanging the run.
  const r = nodeSpawn("git", args, { cwd, env, encoding: "utf8", timeout: 20_000, stdio: ["ignore", "pipe", "pipe"] });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

describe("renderGitHook and classifyGitHook", () => {
  test("the script is LF only, starts with a shebang, carries the marker, and names its hook", () => {
    for (const name of GIT_HOOK_NAMES) {
      const s = renderGitHook(name);
      expect(s.startsWith("#!/bin/sh\n")).toBe(true);
      expect(s).not.toContain("\r");
      expect(s).toContain("# purix-managed git hook");
      expect(s).toContain(name);
      expect(s).toContain(" check");
      expect(s).not.toContain("--strict");
    }
  });

  test("--strict is baked in only when asked", () => {
    expect(renderGitHook("pre-push", { strict: true })).toContain('check --strict');
  });

  test("the script never blocks a commit just because purix cannot be found, and says so", () => {
    const s = renderGitHook("pre-commit");
    expect(s).toMatch(/exit 0/);
    expect(s).toMatch(/not found/i);
  });

  test("classify: absent, ours, ours with CRLF (a Windows editor), ours but old, and foreign", () => {
    const mine = renderGitHook("pre-commit");
    expect(classifyGitHook(null, "pre-commit")).toBe("absent");
    expect(classifyGitHook(mine, "pre-commit")).toBe("ours");
    expect(classifyGitHook(mine.replace(/\n/g, "\r\n"), "pre-commit")).toBe("ours");
    expect(classifyGitHook(mine.replace("purix check", "purix check --old"), "pre-commit")).toBe("ours-outdated");
    expect(classifyGitHook("#!/bin/sh\nnpx lint-staged\n", "pre-commit")).toBe("foreign");
    expect(classifyGitHook("", "pre-commit")).toBe("foreign");
  });

  test("the strict script is not mistaken for an outdated one", () => {
    expect(classifyGitHook(renderGitHook("pre-push", { strict: true }), "pre-push")).toBe("ours");
  });
});

describe("locateGitHooks with an injected git (no process is started)", () => {
  const run = (answers: Record<string, { status: number; out: string }>) => (args: string[]) => answers[args.join(" ")] ?? { status: 1, out: "" };

  test("a Windows answer with a drive letter and forward slashes becomes a Windows path", () => {
    const r = locateGitHooks("C:\\Users\\me\\proj", {
      platform: "win32",
      run: run({ "rev-parse --git-path hooks": { status: 0, out: "C:/Users/me/proj/.git/hooks\n" }, "config --get core.hooksPath": { status: 1, out: "" } }),
    });
    expect(r).toEqual({ kind: "ok", dir: "C:\\Users\\me\\proj\\.git\\hooks" });
  });

  test("a relative answer is read relative to the project folder", () => {
    const r = locateGitHooks("/work/proj", {
      platform: "linux",
      run: run({ "rev-parse --git-path hooks": { status: 0, out: ".git/hooks\n" }, "config --get core.hooksPath": { status: 1, out: "" } }),
    });
    expect(r).toEqual({ kind: "ok", dir: "/work/proj/.git/hooks" });
  });

  test("core.hooksPath set means git does not read .git/hooks: refuse and say where", () => {
    const r = locateGitHooks("/work/proj", {
      platform: "linux",
      run: run({ "rev-parse --git-path hooks": { status: 0, out: ".husky\n" }, "config --get core.hooksPath": { status: 0, out: ".husky\n" } }),
    });
    expect(r).toEqual({ kind: "hooks-path", path: ".husky" });
  });

  test("not a repository, and git missing, are different answers", () => {
    expect(locateGitHooks("/x", { platform: "linux", run: () => ({ status: 128, out: "fatal: not a git repository" }) })).toEqual({ kind: "no-repo" });
    const missing = locateGitHooks("/x", { platform: "linux", run: () => ({ status: null, out: "", notFound: true }) });
    expect(missing.kind).toBe("unreadable");
  });
});

describe("with a real repository", () => {
  let dir: string;
  let repo: string;
  let bin: string;
  let log: string;
  let env: NodeJS.ProcessEnv;
  const hookPath = (name: string) => join(repo, ".git", "hooks", name);

  /** A stand-in `purix`: records its arguments and exits with the code in FAKE_PURIX_EXIT (default 0). */
  const fakePurix = (where: string): void => {
    mkdirSync(where, { recursive: true });
    writeFileSync(join(where, "purix"), `#!/bin/sh\necho "$@" >> "${log}"\nexit "\${FAKE_PURIX_EXIT:-0}"\n`);
    chmodSync(join(where, "purix"), 0o755);
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "purix-githooks-"));
    repo = join(dir, "repo");
    bin = join(dir, "bin");
    log = join(dir, "calls.log");
    mkdirSync(repo);
    git(repo, ["init", "-q"]);
    git(repo, ["config", "user.email", "t@example.com"]);
    git(repo, ["config", "user.name", "t"]);
    git(repo, ["config", "commit.gpgsign", "false"]);
    writeFileSync(join(repo, "a.txt"), "a\n");
    env = { ...process.env, PATH: `${bin}:${process.env["PATH"] ?? ""}` };
  });
  afterEach(() => safeRmSync(dir, { recursive: true, force: true }));

  T("install writes both hooks as executable LF files and the summary says both are installed", { skip: process.platform === "win32" ? "needs POSIX executable bits and a :-separated PATH" : false }, () => {
    const r = installGitHooks(repo);
    expect(r.ok).toBe(true);
    expect(r.hooks.map((h) => [h.name, h.outcome])).toEqual([["pre-commit", "installed"], ["pre-push", "installed"]]);
    for (const name of GIT_HOOK_NAMES) {
      const bytes = readFileSync(hookPath(name));
      expect(bytes.includes(0x0d)).toBe(false);
      expect((statSync(hookPath(name)).mode & 0o111) !== 0).toBe(true);
    }
    expect(readGitHooksSummary(repo)).toEqual({ kind: "repo", installed: ["pre-commit", "pre-push"], missing: [] });
  });

  T("autocrlf in the repository's config does not put a CR into the hook", () => {
    git(repo, ["config", "core.autocrlf", "true"]);
    installGitHooks(repo);
    expect(readFileSync(hookPath("pre-commit")).includes(0x0d)).toBe(false);
  });

  T("a commit is blocked when purix check fails, goes through when it passes, and --no-verify skips the hook", () => {
    fakePurix(bin);
    installGitHooks(repo);
    git(repo, ["add", "a.txt"]);
    const blocked = git(repo, ["commit", "-qm", "one"], { ...env, FAKE_PURIX_EXIT: "1" });
    expect(blocked.status).not.toBe(0);
    expect(git(repo, ["rev-parse", "--verify", "HEAD"]).status).not.toBe(0);
    expect(readFileSync(log, "utf8")).toContain("check");

    const skipped = git(repo, ["commit", "-qm", "one", "--no-verify"], { ...env, FAKE_PURIX_EXIT: "1" });
    expect(skipped.status).toBe(0);

    writeFileSync(join(repo, "b.txt"), "b\n");
    git(repo, ["add", "b.txt"]);
    const ok = git(repo, ["commit", "-qm", "two"], { ...env, FAKE_PURIX_EXIT: "0" });
    expect(ok.status).toBe(0);
  });

  T("with --strict the hook calls `purix check --strict`", () => {
    fakePurix(bin);
    installGitHooks(repo, { strict: true });
    git(repo, ["add", "a.txt"]);
    git(repo, ["commit", "-qm", "one"], env);
    expect(readFileSync(log, "utf8")).toContain("check --strict");
  });

  T("a push is blocked by pre-push when purix check fails", () => {
    fakePurix(bin);
    installGitHooks(repo);
    git(repo, ["add", "a.txt"]);
    expect(git(repo, ["commit", "-qm", "one", "--no-verify"], env).status).toBe(0);
    const remote = join(dir, "remote.git");
    expect(git(dir, ["init", "-q", "--bare", remote]).status).toBe(0);
    git(repo, ["remote", "add", "origin", remote]);
    const branch = git(repo, ["rev-parse", "--abbrev-ref", "HEAD"]).out.trim();
    const blocked = git(repo, ["push", "-q", "origin", branch], { ...env, FAKE_PURIX_EXIT: "1" });
    expect(blocked.status).not.toBe(0);
    expect(git(remote, ["rev-parse", "--verify", branch]).status).not.toBe(0);
    const ok = git(repo, ["push", "-q", "origin", branch], { ...env, FAKE_PURIX_EXIT: "0" });
    expect(ok.status).toBe(0);
  });

  T("the project's own node_modules/.bin/purix is preferred over PATH", () => {
    fakePurix(join(repo, "node_modules", ".bin"));
    installGitHooks(repo);
    git(repo, ["add", "a.txt"]);
    const r = git(repo, ["commit", "-qm", "one"], { ...process.env, FAKE_PURIX_EXIT: "1", PATH: `${bin}:${process.env["PATH"] ?? ""}` });
    expect(r.status).not.toBe(0);
    expect(readFileSync(log, "utf8")).toContain("check");
  });

  T("when purix cannot be found the commit still goes through, with a visible notice", { skip: process.platform === "win32" ? "needs POSIX executable bits and a :-separated PATH" : false }, () => {
    installGitHooks(repo);
    git(repo, ["add", "a.txt"]);
    const r = git(repo, ["commit", "-qm", "one"], env);
    expect(r.status).toBe(0);
    expect(r.out).toMatch(/purix/i);
    expect(r.out).toMatch(/not found|skipped/i);
  });

  T("an existing hook that is not ours is never overwritten: its bytes stay the same and the other hook is still installed", () => {
    mkdirSync(join(repo, ".git", "hooks"), { recursive: true });
    const theirs = "#!/bin/sh\nnpx lint-staged\r\n";
    writeFileSync(hookPath("pre-commit"), theirs);
    chmodSync(hookPath("pre-commit"), 0o755);
    const r = installGitHooks(repo);
    expect(r.ok).toBe(false);
    const pc = r.hooks.find((h) => h.name === "pre-commit")!;
    expect(pc.outcome).toBe("left-alone");
    expect(pc.manual).toMatch(/purix check/);
    expect(readFileSync(hookPath("pre-commit"), "utf8")).toBe(theirs);
    expect(r.hooks.find((h) => h.name === "pre-push")!.outcome).toBe("installed");
    expect(readGitHooksSummary(repo)).toEqual({ kind: "repo", installed: ["pre-push"], missing: ["pre-commit"] });
  });

  T("installing twice changes nothing; an older version of our own script is upgraded", () => {
    installGitHooks(repo);
    const first = readFileSync(hookPath("pre-push"), "utf8");
    const again = installGitHooks(repo);
    expect(again.hooks.map((h) => h.outcome)).toEqual(["already-installed", "already-installed"]);
    expect(readFileSync(hookPath("pre-push"), "utf8")).toBe(first);
    writeFileSync(hookPath("pre-push"), first.replace("purix check", "purix check --old"));
    expect(installGitHooks(repo).hooks.find((h) => h.name === "pre-push")!.outcome).toBe("upgraded");
    expect(readFileSync(hookPath("pre-push"), "utf8")).toBe(first);
  });

  T("a hook of ours that lost its executable bit is not counted as installed, because git ignores it, and install repairs it", { skip: process.platform === "win32" ? "needs POSIX executable bits and a :-separated PATH" : false }, () => {
    installGitHooks(repo);
    chmodSync(hookPath("pre-commit"), 0o644);
    expect(readGitHooksSummary(repo)).toEqual({ kind: "repo", installed: ["pre-push"], missing: ["pre-commit"] });
    const r = installGitHooks(repo);
    expect(r.hooks.find((h) => h.name === "pre-commit")!.outcome).toBe("upgraded");
    expect((statSync(hookPath("pre-commit")).mode & 0o111) !== 0).toBe(true);
  });

  T("uninstall removes our hooks only: a foreign hook stays, a missing one is fine", () => {
    installGitHooks(repo);
    const theirs = "#!/bin/sh\necho theirs\n";
    writeFileSync(hookPath("pre-commit"), theirs);
    chmodSync(hookPath("pre-commit"), 0o755);
    const r = uninstallGitHooks(repo);
    expect(r.hooks.find((h) => h.name === "pre-push")!.outcome).toBe("removed");
    expect(r.hooks.find((h) => h.name === "pre-commit")!.outcome).toBe("left-alone");
    expect(existsSync(hookPath("pre-push"))).toBe(false);
    expect(readFileSync(hookPath("pre-commit"), "utf8")).toBe(theirs);
    const again = uninstallGitHooks(repo);
    expect(again.hooks.find((h) => h.name === "pre-push")!.outcome).toBe("not-installed");
  });

  T("core.hooksPath set: nothing is written anywhere, and the answer names the path", () => {
    git(repo, ["config", "core.hooksPath", ".githooks"]);
    const r = installGitHooks(repo);
    expect(r.ok).toBe(false);
    expect(r.problem).toMatch(/core\.hooksPath/);
    expect(r.problem).toMatch(/\.githooks/);
    expect(existsSync(hookPath("pre-commit"))).toBe(false);
    expect(existsSync(join(repo, ".githooks"))).toBe(false);
    expect(readGitHooksSummary(repo)).toEqual({ kind: "hooks-path", path: ".githooks" });
  });

  T("a folder that is not a repository: install says so and writes nothing", () => {
    const plain = join(dir, "plain");
    mkdirSync(plain);
    const r = installGitHooks(plain);
    expect(r.ok).toBe(false);
    expect(r.problem).toMatch(/not.*git repository/i);
    expect(readGitHooksSummary(plain)).toEqual({ kind: "no-repo" });
    expect(existsSync(join(plain, ".git"))).toBe(false);
  });

  T("from a linked worktree the hooks go to the shared folder, so they apply to every worktree of the repository", () => {
    git(repo, ["add", "a.txt"]);
    git(repo, ["commit", "-qm", "one"]);
    const wt = join(dir, "wt");
    expect(git(repo, ["worktree", "add", "-q", wt, "-b", "side"]).status).toBe(0);
    const r = installGitHooks(wt);
    expect(r.ok).toBe(true);
    expect(existsSync(hookPath("pre-commit"))).toBe(true);
    expect(readGitHooksSummary(repo)).toEqual({ kind: "repo", installed: ["pre-commit", "pre-push"], missing: [] });
  });
});
