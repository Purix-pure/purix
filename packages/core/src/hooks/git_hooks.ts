// src/hooks/git_hooks.ts
//
// S6.1: git `pre-commit` and `pre-push` hooks that run `purix check`, so Purix works with no coding agent at all. Core returns data; the CLI
// (`purix git-hooks`) prints it. Not to be confused with hooks/install.ts, which wires the edit-blocking hook into coding agents.
//
// Facts this was built on (git 2.43.0 on Linux, observed with real repositories while writing it, and the githooks documentation):
//   - Hooks live in `git rev-parse --git-path hooks`. That answer already follows core.hooksPath, is relative to the folder git was run in,
//     and is the repository's shared hooks folder from a linked worktree (so one install covers every worktree).
//   - A hook without the executable bit is ignored (git prints a hint and runs nothing).
//   - A hook whose first line ends in CR ("#!/bin/sh\r") fails with "cannot exec ... No such file or directory" and the commit is blocked.
//     So the script is always written as LF bytes, and a CRLF copy of our own script (a Windows editor) is still recognised as ours.
//   - The documentation says pre-commit "can be bypassed with the --no-verify option"; `git push --no-verify` skips pre-push (push docs).
//     The script says so in its own comment so nobody believes the hook is a wall.
//
// Rules: an existing hook that is not ours is never overwritten, merged or appended to (git-annex takes the same line); it is left as it is
// and the exact line to add by hand is returned. Our own files are recognised by a marker line, can be upgraded in place, and are removed by
// `uninstall`, which touches nothing else. When core.hooksPath is set git does not read .git/hooks at all, so nothing is installed and the
// person is told where git does look.
//
// Decisions with no measurement behind them (my judgement): the hooks run `purix check` without --strict (strict counts "nothing governed
// yet" and "pending" as failures, which suits CI, not a developer's every commit; `--strict` is an install option); and a missing `purix`
// program prints a notice and lets git go on, because these hooks are one person's local convenience, `--no-verify` is always available,
// and blocking every commit over a missing program would only teach people to delete the hook. CI is where enforcement belongs.
//
// NOT run: on Windows (Git for Windows runs hooks with its bundled sh; `command -v purix` finding npm's extensionless shim is read from
// npm's behaviour, not tried), or on macOS.
import { chmodSync, existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "../platform/atomic_write.js";
import { safeRmSync } from "../platform/fs_retry.js";
import { spawnSync } from "../platform/spawn_sync.js";

export const GIT_HOOK_NAMES = ["pre-commit", "pre-push"] as const;
export type GitHookName = (typeof GIT_HOOK_NAMES)[number];

/** First comment line of every script we write. Presence of it (after the shebang) is what makes a hook "ours". */
export const GIT_HOOK_MARKER = "# purix-managed git hook";

export interface GitHookScriptOptions {
  /** Run `purix check --strict`. Off by default; see the decision note at the top of this file. */
  strict?: boolean;
}

export function renderGitHook(name: GitHookName, opts: GitHookScriptOptions = {}): string {
  const skip = name === "pre-commit" ? "git commit --no-verify" : "git push --no-verify";
  const check = opts.strict === true ? "check --strict" : "check";
  const lines = [
    "#!/bin/sh",
    `${GIT_HOOK_MARKER} (${name}). Written by \`purix git-hooks install\`; \`purix git-hooks uninstall\` removes it.`,
    `# It runs \`purix ${check}\` and stops git if that finds a problem. \`${skip}\` skips it.`,
    "# If purix cannot be found it says so and lets git carry on: a missing program never blocks your work. CI is where this is enforced.",
    'if [ -x "./node_modules/.bin/purix" ]; then',
    '  PURIX="./node_modules/.bin/purix"',
    "elif command -v purix >/dev/null 2>&1; then",
    '  PURIX="purix"',
    "else",
    `  echo "purix: not found on PATH, so the ${name} check was skipped." >&2`,
    "  exit 0",
    "fi",
    `exec "$PURIX" ${check}`,
  ];
  return lines.join("\n") + "\n";
}

export type GitHookFileState = "absent" | "ours" | "ours-outdated" | "foreign";

const normalizeEol = (s: string): string => s.replace(/\r\n/g, "\n");

/** What a hook file is. CRLF-tolerant, so a copy saved by a Windows editor is still ours. `content` null = no file. */
export function classifyGitHook(content: string | null, name: GitHookName): GitHookFileState {
  if (content === null) return "absent";
  const text = normalizeEol(content);
  const second = text.split("\n")[1] ?? "";
  if (!text.startsWith("#!/bin/sh\n") || !second.startsWith(GIT_HOOK_MARKER)) return "foreign";
  const same = text === renderGitHook(name) || text === renderGitHook(name, { strict: true });
  return same ? "ours" : "ours-outdated";
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Where the hooks live
// ---------------------------------------------------------------------------------------------------------------------------------

export interface GitRun {
  status: number | null;
  out: string;
  /** git itself could not be started. */
  notFound?: boolean;
}
/** Runs `git -C <root> <args>`. Injected in tests. */
export type GitRunner = (args: string[]) => GitRun;

export type GitHooksLocation =
  | { kind: "ok"; dir: string }
  | { kind: "no-repo" }
  | { kind: "hooks-path"; path: string }
  | { kind: "unreadable"; reason: string };

export interface LocateOptions {
  platform?: NodeJS.Platform;
  run?: GitRunner;
}

function realRunner(root: string): GitRunner {
  return (args) => {
    const r = spawnSync(["git", "-C", root, ...args], { stdout: "pipe", stderr: "pipe", tier: "T1" });
    return { status: r.exitCode, out: `${r.stdout.toString()}${r.stderr.toString()}`, ...(r.stopped === "not_found" ? { notFound: true } : {}) };
  };
}

export function locateGitHooks(root: string, opts: LocateOptions = {}): GitHooksLocation {
  const platform = opts.platform ?? process.platform;
  const run = opts.run ?? realRunner(root);
  const p = platform === "win32" ? path.win32 : path.posix;
  const located = run(["rev-parse", "--git-path", "hooks"]);
  if (located.notFound === true) return { kind: "unreadable", reason: "git was not found on PATH" };
  if (located.status !== 0) {
    // 128 is git's "fatal" exit. The one fatal this call can hit that is not "not a repository" is a damaged one, and its text says so.
    return /not a git repository/i.test(located.out) || located.status === 128 ? { kind: "no-repo" } : { kind: "unreadable", reason: located.out.trim() || `git exited ${String(located.status)}` };
  }
  const answer = located.out.split(/\r?\n/)[0]?.trim() ?? "";
  if (answer === "") return { kind: "unreadable", reason: "git gave no hooks folder" };
  const configured = run(["config", "--get", "core.hooksPath"]);
  if (configured.status === 0 && configured.out.trim() !== "") return { kind: "hooks-path", path: configured.out.split(/\r?\n/)[0]!.trim() };
  return { kind: "ok", dir: p.resolve(root, answer) };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Reading, installing, removing
// ---------------------------------------------------------------------------------------------------------------------------------

export type GitHooksSummary =
  | { kind: "repo"; installed: string[]; missing: string[] }
  | { kind: "no-repo" }
  | { kind: "hooks-path"; path: string }
  | { kind: "unreadable"; reason: string };

function readIfExists(file: string): string | null {
  try {
    return readFileSync(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

/** True when git would run the file: on Windows existence is enough (git runs it through its own shell), elsewhere the executable bit decides. */
function runnable(file: string, platform: NodeJS.Platform): boolean {
  if (platform === "win32") return existsSync(file);
  try {
    return (statSync(file).mode & 0o111) !== 0;
  } catch {
    return false;
  }
}

export function readGitHooksSummary(root: string, opts: LocateOptions = {}): GitHooksSummary {
  const where = locateGitHooks(root, opts);
  if (where.kind !== "ok") return where;
  const platform = opts.platform ?? process.platform;
  const installed: string[] = [];
  const missing: string[] = [];
  for (const name of GIT_HOOK_NAMES) {
    const file = path.join(where.dir, name);
    let state: GitHookFileState;
    try {
      state = classifyGitHook(readIfExists(file), name);
    } catch (e) {
      return { kind: "unreadable", reason: `${file}: ${(e as Error).message}` };
    }
    // A foreign hook means the person already has one: `purix check` is not in it, so it is not ours to count.
    (state === "ours" && runnable(file, platform) ? installed : missing).push(name);
  }
  return { kind: "repo", installed, missing };
}

export type GitHookOutcome = "installed" | "already-installed" | "upgraded" | "left-alone" | "removed" | "not-installed" | "error";

export interface GitHookResult {
  name: GitHookName;
  path: string;
  outcome: GitHookOutcome;
  message: string;
  /** For "left-alone": the line to add to the existing hook by hand. */
  manual?: string;
}

export interface GitHooksReport {
  /** True when every hook ended in the wanted state (installed, already installed, upgraded, removed or not there). */
  ok: boolean;
  hooks: GitHookResult[];
  /** Set when nothing could be done at all (not a repository, core.hooksPath, git missing). */
  problem?: string;
}

export interface InstallOptions extends LocateOptions, GitHookScriptOptions {}

function refusal(where: Exclude<GitHooksLocation, { kind: "ok" }>): string {
  if (where.kind === "no-repo") return "This folder is not inside a git repository, so there is nowhere to put the hooks.";
  if (where.kind === "hooks-path") return `core.hooksPath is set to ${where.path}, so git does not read .git/hooks and a hook put there would never run. Nothing was written. Add \`purix check\` to the hooks in ${where.path} yourself, or unset core.hooksPath.`;
  return `The git hooks folder could not be found: ${where.reason}`;
}

export function installGitHooks(root: string, opts: InstallOptions = {}): GitHooksReport {
  const where = locateGitHooks(root, opts);
  if (where.kind !== "ok") return { ok: false, hooks: [], problem: refusal(where) };
  const platform = opts.platform ?? process.platform;
  const hooks: GitHookResult[] = [];
  for (const name of GIT_HOOK_NAMES) {
    const file = path.join(where.dir, name);
    const script = renderGitHook(name, opts);
    let existing: string | null;
    try {
      existing = readIfExists(file);
    } catch (e) {
      hooks.push({ name, path: file, outcome: "error", message: `Could not read it: ${(e as Error).message}` });
      continue;
    }
    const state = classifyGitHook(existing, name);
    const fixMode = state === "ours" && !runnable(file, platform);
    if (state === "foreign") {
      hooks.push({
        name,
        path: file,
        outcome: "left-alone",
        message: `${name} already exists and is not Purix's, so it was not touched.`,
        manual: `Add this line to ${file}:  purix check || exit $?`,
      });
      continue;
    }
    if (state === "ours" && !fixMode && normalizeEol(existing ?? "") === script) {
      hooks.push({ name, path: file, outcome: "already-installed", message: `${name} already runs purix check.` });
      continue;
    }
    try {
      // LF bytes always: a CR after the shebang makes git fail with "cannot exec" and blocks the commit. exactMode sets 755 whatever the umask.
      writeFileAtomic(file, script, { mode: 0o755, exactMode: true });
      if (platform !== "win32") chmodSync(file, 0o755);
      hooks.push({ name, path: file, outcome: state === "absent" ? "installed" : "upgraded", message: state === "absent" ? `${name} now runs purix check.` : `${name} was ours and has been brought up to date.` });
    } catch (e) {
      hooks.push({ name, path: file, outcome: "error", message: `Could not write it: ${(e as Error).message}` });
    }
  }
  return { ok: hooks.every((h) => h.outcome !== "left-alone" && h.outcome !== "error"), hooks };
}

export function uninstallGitHooks(root: string, opts: LocateOptions = {}): GitHooksReport {
  const where = locateGitHooks(root, opts);
  if (where.kind !== "ok") return { ok: false, hooks: [], problem: refusal(where) };
  const hooks: GitHookResult[] = [];
  for (const name of GIT_HOOK_NAMES) {
    const file = path.join(where.dir, name);
    let existing: string | null;
    try {
      existing = readIfExists(file);
    } catch (e) {
      hooks.push({ name, path: file, outcome: "error", message: `Could not read it: ${(e as Error).message}` });
      continue;
    }
    const state = classifyGitHook(existing, name);
    if (state === "absent") hooks.push({ name, path: file, outcome: "not-installed", message: `${name} was not installed.` });
    else if (state === "foreign") hooks.push({ name, path: file, outcome: "left-alone", message: `${name} is not Purix's, so it was left as it is.` });
    else {
      try {
        safeRmSync(file, { force: true });
        hooks.push({ name, path: file, outcome: "removed", message: `${name} removed.` });
      } catch (e) {
        hooks.push({ name, path: file, outcome: "error", message: `Could not remove it: ${(e as Error).message}` });
      }
    }
  }
  return { ok: hooks.every((h) => h.outcome !== "error"), hooks };
}
