// S2.1 (`purix doctor`): the facts behind it. Linux only, no real model. What these tests prove, and what they do not:
//   - describeProtection() is a pure function of the inputs, and the key rule holds for every input: a fact is "on" only when its input
//     says it is on. That rule is tested over every combination of the switches (the property test), not for a few examples.
//   - gatherProtectionInputs() reads a real temp folder, a real PATH made of temp folders and an injected environment. It does not
//     start bubblewrap (none is installed on the machine these were written on; the test hides it anyway), so "bwrap started" is
//     covered by an injected probe, not by a real run.
//   - Nothing here ran on Windows or macOS. The platform branches are exercised by passing `platform` in.
import { describe, test, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { safeRmSync } from "../platform/fs_retry.js";
import {
  describeProtection,
  findOnPath,
  gatherProtectionInputs,
  type ProtectionInputs,
  type FactState,
} from "./protection_facts.js";

const base = (over: Partial<ProtectionInputs> = {}): ProtectionInputs => ({
  platform: "linux",
  ci: false,
  project: { root: "/p", recorded: true, lockFile: true },
  lookup: { registry: false, osv: false, why: "you have not been asked or decided yet" },
  tools: { typescript: true, pyright: true, python: true },
  isolation: { tool: "bwrap", started: true, strict: false },
  agentHooks: [{ agent: "claude-code", label: "Claude Code", installed: true }],
  gitHooks: { kind: "repo", installed: ["pre-commit", "pre-push"], missing: [] },
  duplicationCheck: false,
  ...over,
});

const state = (i: ProtectionInputs, id: string): FactState => {
  const f = describeProtection(i).facts.find((x) => x.id === id);
  if (!f) throw new Error(`no fact ${id}`);
  return f.state;
};

describe("describeProtection: the rule that a check is never shown as on when it is off", () => {
  test("package lookup off reads off for both halves, on reads on", () => {
    expect(state(base(), "package-existence")).toBe("off");
    expect(state(base(), "package-advisories")).toBe("off");
    const on = base({ lookup: { registry: true, osv: true, why: "your setting (on)" } });
    expect(state(on, "package-existence")).toBe("on");
    expect(state(on, "package-advisories")).toBe("on");
    const half = base({ lookup: { registry: true, osv: false, why: "PURIX_DEP_LOOKUP=registry decides it" } });
    expect(state(half, "package-existence")).toBe("on");
    expect(state(half, "package-advisories")).toBe("off");
  });

  test("a missing compiler or type checker is not-checked, never on", () => {
    const none = base({ tools: { typescript: false, pyright: false, python: false } });
    expect(state(none, "type-check-ts")).toBe("not-checked");
    expect(state(none, "type-check-py")).toBe("not-checked");
    expect(state(none, "syntax-py")).toBe("not-checked");
    expect(state(base(), "type-check-ts")).toBe("on");
  });

  test("isolation: bwrap that started is on; found but not started is not-isolated; none is not-isolated", () => {
    expect(state(base(), "isolation")).toBe("on");
    expect(state(base({ isolation: { tool: "bwrap", started: false, strict: false } }), "isolation")).toBe("not-isolated");
    expect(state(base({ isolation: { tool: "none", started: null, strict: false } }), "isolation")).toBe("not-isolated");
  });

  test("Windows is not isolated whatever the other inputs say, and the detail says there is no sandbox tool for it", () => {
    const win = base({ platform: "win32", isolation: { tool: "none", started: null, strict: false } });
    const f = describeProtection(win).facts.find((x) => x.id === "isolation")!;
    expect(f.state).toBe("not-isolated");
    expect(f.detail).toMatch(/Windows/);
    expect(f.detail).toMatch(/no sandbox tool/i);
  });

  test("macOS without a sandbox tool is not isolated; with sandbox-exec it is on but the detail says it was not run on a Mac", () => {
    expect(state(base({ platform: "darwin", isolation: { tool: "none", started: null, strict: false } }), "isolation")).toBe("not-isolated");
    const mac = describeProtection(base({ platform: "darwin", isolation: { tool: "sandbox-exec", started: null, strict: false } })).facts.find((x) => x.id === "isolation")!;
    expect(mac.state).toBe("on");
    expect(mac.detail).toMatch(/not (been )?(run|started|tested)/i);
  });

  test("strict isolation with no tool says steps will be refused, and is still not-isolated", () => {
    const f = describeProtection(base({ isolation: { tool: "none", started: null, strict: true } })).facts.find((x) => x.id === "isolation")!;
    expect(f.state).toBe("not-isolated");
    expect(f.detail).toMatch(/refused/i);
  });

  test("agent hooks: none installed is off, some installed is on and names them, an unreadable config is not-checked", () => {
    expect(state(base({ agentHooks: [{ agent: "claude-code", label: "Claude Code", installed: false }] }), "agent-hooks")).toBe("off");
    const some = describeProtection(base({ agentHooks: [{ agent: "claude-code", label: "Claude Code", installed: true }, { agent: "codex", label: "Codex", installed: false }] })).facts.find((x) => x.id === "agent-hooks")!;
    expect(some.state).toBe("on");
    expect(some.detail).toMatch(/Claude Code/);
    expect(some.detail).not.toMatch(/Codex.*installed/);
    expect(state(base({ agentHooks: [{ agent: "claude-code", label: "Claude Code", installed: false, unreadable: true }] }), "agent-hooks")).toBe("not-checked");
  });

  test("git hooks: both on, one only is off with the missing one named, no repository is not-checked", () => {
    expect(state(base(), "git-hooks")).toBe("on");
    const part = describeProtection(base({ gitHooks: { kind: "repo", installed: ["pre-commit"], missing: ["pre-push"] } })).facts.find((x) => x.id === "git-hooks")!;
    expect(part.state).toBe("off");
    expect(part.detail).toMatch(/pre-push/);
    expect(state(base({ gitHooks: { kind: "no-repo" } }), "git-hooks")).toBe("not-checked");
    expect(state(base({ gitHooks: { kind: "hooks-path", path: ".husky" } }), "git-hooks")).toBe("not-checked");
  });

  test("duplication check follows its switch", () => {
    expect(state(base(), "duplication")).toBe("off");
    expect(state(base({ duplicationCheck: true }), "duplication")).toBe("on");
  });

  test("lock file and record: missing means off and not-checked, never on", () => {
    expect(state(base({ project: { root: "/p", recorded: false, lockFile: false } }), "lock-file")).toBe("off");
    expect(state(base({ project: { root: "/p", recorded: false, lockFile: false } }), "record")).toBe("not-checked");
  });

  test("no project: everything that depends on a project is not-checked, and the always-on checks stay on", () => {
    const r = describeProtection(base({ project: null, gitHooks: { kind: "no-repo" }, agentHooks: [] }));
    const get = (id: string) => r.facts.find((f) => f.id === id)!.state;
    for (const id of ["type-check-ts", "type-check-py", "record", "lock-file", "agent-hooks", "git-hooks"]) expect(get(id)).toBe("not-checked");
    expect(get("security-gate")).toBe("on");
    expect(r.summary).toMatch(/no project/i);
  });

  test("the property: over every combination of the switches, a fact is on only when its own input is on", () => {
    const bools = [false, true];
    let combos = 0;
    for (const registry of bools) for (const osv of bools) for (const ts of bools) for (const py of bools) for (const dup of bools) for (const started of [true, false, null] as const) for (const gh of ["both", "one", "none", "norepo"] as const) for (const hook of bools) for (const recorded of bools) for (const lockFile of bools) {
      combos++;
      const i = base({
        lookup: { registry, osv, why: "x" },
        tools: { typescript: ts, pyright: py, python: py },
        duplicationCheck: dup,
        isolation: started === null ? { tool: "none", started: null, strict: false } : { tool: "bwrap", started, strict: false },
        gitHooks: gh === "both" ? { kind: "repo", installed: ["pre-commit", "pre-push"], missing: [] } : gh === "one" ? { kind: "repo", installed: ["pre-commit"], missing: ["pre-push"] } : gh === "none" ? { kind: "repo", installed: [], missing: ["pre-commit", "pre-push"] } : { kind: "no-repo" },
        agentHooks: [{ agent: "claude-code", label: "Claude Code", installed: hook }],
        project: { root: "/p", recorded, lockFile },
      });
      expect(state(i, "package-existence") === "on").toBe(registry);
      expect(state(i, "package-advisories") === "on").toBe(osv);
      expect(state(i, "type-check-ts") === "on").toBe(ts);
      expect(state(i, "type-check-py") === "on").toBe(py);
      expect(state(i, "duplication") === "on").toBe(dup);
      expect(state(i, "isolation") === "on").toBe(started === true);
      expect(state(i, "git-hooks") === "on").toBe(gh === "both");
      expect(state(i, "agent-hooks") === "on").toBe(hook);
      expect(state(i, "record") === "on").toBe(recorded);
      expect(state(i, "lock-file") === "on").toBe(lockFile);
    }
    expect(combos).toBe(2 ** 8 * 3 * 4);
  });

  test("counts and the summary line are built from the facts, and CI is said out loud when the stored lookup answer is ignored", () => {
    const r = describeProtection(base({ ci: true, lookup: { registry: false, osv: false, why: "your setting is on, but it is ignored in CI" } }));
    expect(r.counts.on + r.counts.off + r.counts["not-checked"] + r.counts["not-isolated"]).toBe(r.facts.length);
    expect(r.facts.find((f) => f.id === "package-existence")!.detail).toMatch(/ignored in CI/);
  });
});

describe("findOnPath", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "purix-doctor-path-")); });
  afterEach(() => safeRmSync(dir, { recursive: true, force: true }));

  test("finds an executable file on a POSIX PATH and ignores a non-executable one", { skip: process.platform === "win32" ? "needs POSIX executable bits, which a Windows file system does not keep" : false }, () => {
    writeFileSync(join(dir, "tool"), "#!/bin/sh\n"); chmodSync(join(dir, "tool"), 0o755);
    writeFileSync(join(dir, "plain"), "x"); chmodSync(join(dir, "plain"), 0o644);
    expect(findOnPath("tool", { PATH: dir }, "linux")).toBe(join(dir, "tool"));
    expect(findOnPath("plain", { PATH: dir }, "linux")).toBeNull();
    expect(findOnPath("absent", { PATH: dir }, "linux")).toBeNull();
  });

  test("on win32 it tries the PATHEXT extensions and does not need a `which` program", () => {
    writeFileSync(join(dir, "tsc.CMD"), "@echo off\r\n");
    expect(findOnPath("tsc", { PATH: dir, PATHEXT: ".COM;.EXE;.CMD" }, "win32")).toBe(join(dir, "tsc.CMD"));
    expect(findOnPath("nothing", { PATH: dir, PATHEXT: ".EXE" }, "win32")).toBeNull();
  });

  test("an empty or missing PATH finds nothing and does not throw", () => {
    expect(findOnPath("tool", {}, "linux")).toBeNull();
    expect(findOnPath("tool", { PATH: "" }, "linux")).toBeNull();
  });
});

describe("gatherProtectionInputs", () => {
  let dir: string;
  let bin: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "purix-doctor-gather-")); bin = join(dir, "bin"); mkdirSync(bin); });
  afterEach(() => safeRmSync(dir, { recursive: true, force: true }));
  const exe = (name: string) => { writeFileSync(join(bin, name), "#!/bin/sh\n"); chmodSync(join(bin, name), 0o755); };
  const env = (extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({ PATH: bin, PURIX_USER_DIR: join(dir, "user"), ...extra });

  test("works with no project folder at all and makes no network call (the probe and the lookup are injected, nothing else is needed)", () => {
    const i = gatherProtectionInputs({ root: null, env: env(), platform: "linux", probeBwrap: () => false });
    expect(i.project).toBeNull();
    expect(i.gitHooks).toEqual({ kind: "no-repo" });
    expect(describeProtection(i).facts.length).toBeGreaterThan(5);
  });

  test("reads the project: record, lock file and tsconfig-independent tool presence", () => {
    const proj = join(dir, "proj"); mkdirSync(join(proj, ".purix"), { recursive: true });
    writeFileSync(join(proj, "purix.lock.json"), "{}");
    const i = gatherProtectionInputs({ root: proj, env: env(), platform: "linux", probeBwrap: () => false, hasRecord: () => true });
    expect(i.project).toEqual({ root: proj, recorded: true, lockFile: true });
  });

  test("tools come from PATH lookups for python, and from the injected tool locator for the compiler and the type checker", { skip: process.platform === "win32" ? "needs POSIX executable bits, which a Windows file system does not keep" : false }, () => {
    exe("python3");
    const i = gatherProtectionInputs({ root: dir, env: env(), platform: "linux", probeBwrap: () => false, locateTool: (id) => id === "typescript" });
    expect(i.tools).toEqual({ typescript: true, pyright: false, python: true });
  });

  test("isolation on Linux: bwrap on PATH plus a probe that fails is found-but-not-started; a probe that passes is started", { skip: process.platform === "win32" ? "needs POSIX executable bits, which a Windows file system does not keep" : false }, () => {
    exe("bwrap");
    const failed = gatherProtectionInputs({ root: null, env: env(), platform: "linux", probeBwrap: () => false });
    expect(failed.isolation).toEqual({ tool: "bwrap", started: false, strict: false });
    const ok = gatherProtectionInputs({ root: null, env: env(), platform: "linux", probeBwrap: () => true });
    expect(ok.isolation).toEqual({ tool: "bwrap", started: true, strict: false });
  });

  test("isolation: no bwrap on PATH means none, and the probe is never called", () => {
    let called = false;
    const i = gatherProtectionInputs({ root: null, env: env({ PURIX_STRICT_ISOLATION: "1" }), platform: "linux", probeBwrap: () => { called = true; return true; } });
    expect(i.isolation).toEqual({ tool: "none", started: null, strict: true });
    expect(called).toBe(false);
  });

  test("isolation on win32 is none even if a file called bwrap is on PATH, because the code only looks for it on Linux", () => {
    exe("bwrap");
    const i = gatherProtectionInputs({ root: null, env: env(), platform: "win32", probeBwrap: () => true });
    expect(i.isolation.tool).toBe("none");
  });

  test("isolation on darwin with sandbox-exec on PATH is sandbox-exec, started unknown", { skip: process.platform === "win32" ? "needs POSIX executable bits, which a Windows file system does not keep" : false }, () => {
    exe("sandbox-exec");
    const i = gatherProtectionInputs({ root: null, env: env(), platform: "darwin", probeBwrap: () => true });
    expect(i.isolation).toEqual({ tool: "sandbox-exec", started: null, strict: false });
  });

  test("CI and the lookup variable: the variable decides, the stored answer is ignored in CI", () => {
    const user = join(dir, "user"); mkdirSync(user, { recursive: true });
    writeFileSync(join(user, "dep_lookup.json"), JSON.stringify({ schema: 1, state: "on", decidedAt: "2026-11-27T00:00:00Z" }));
    const saved = process.env["PURIX_USER_DIR"]; const savedVar = process.env["PURIX_DEP_LOOKUP"]; const savedCi = process.env["CI"];
    try {
      process.env["PURIX_USER_DIR"] = user; delete process.env["PURIX_DEP_LOOKUP"]; delete process.env["CI"];
      expect(gatherProtectionInputs({ root: null, env: env({ PURIX_USER_DIR: user }), platform: "linux", probeBwrap: () => false }).lookup).toMatchObject({ registry: true, osv: true });
      process.env["CI"] = "true";
      const inCi = gatherProtectionInputs({ root: null, env: env({ PURIX_USER_DIR: user, CI: "true" }), platform: "linux", probeBwrap: () => false });
      expect(inCi.ci).toBe(true);
      expect(inCi.lookup).toMatchObject({ registry: false, osv: false });
      expect(inCi.lookup.why).toMatch(/ignored in CI/);
      process.env["PURIX_DEP_LOOKUP"] = "off";
      expect(gatherProtectionInputs({ root: null, env: env({ PURIX_USER_DIR: user, CI: "true", PURIX_DEP_LOOKUP: "off" }), platform: "linux", probeBwrap: () => false }).lookup.why).toMatch(/PURIX_DEP_LOOKUP=off decides/);
    } finally {
      for (const [k, v] of [["PURIX_USER_DIR", saved], ["PURIX_DEP_LOOKUP", savedVar], ["CI", savedCi]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
  });
});
