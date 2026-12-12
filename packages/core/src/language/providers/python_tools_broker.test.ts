// pythonProvider asks the tools broker for its tools (ADR-060). It no longer finds, probes or installs anything itself.
import "../../test-support/isolated_home.js"; // S1.7: keep this first; it gives this file an empty home folder when run outside the repo runner
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { existsSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pythonProvider, pyrightCacheFor } from "./python.js";
import { providerKitHooks } from "../provider-kit.js";
import { safeRmSync } from "../../platform/fs_retry.js";
import { placeFakeInstall } from "../../tools/test_helpers.js";
import { toolDir } from "../../tools/state.js";

let dir: string;
let calls: Array<{ command: string[]; opts: any }>;
const realHook = providerKitHooks.runIsolatedOrNotInstalled;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "purix-pybroker-"));
  writeFileSync(join(dir, "requirements.txt"), "flask==2.0.0\n");
  writeFileSync(join(dir, "a.py"), "x = 1\n");
  calls = [];
  (providerKitHooks as any).runIsolatedOrNotInstalled = (command: string[], opts: any) => {
    calls.push({ command, opts });
    return { exitCode: 0, stdout: "[]", stderr: "", isolation: "none" };
  };
});
afterEach(() => { (providerKitHooks as any).runIsolatedOrNotInstalled = realHook; safeRmSync(dir); });

describe("pythonProvider with no tools installed", () => {
  it("verify reports not_installed with the broker's hint, and runs nothing (no PATH probe)", () => {
    const r = pythonProvider.verify(["a.py"], dir, (() => { throw new Error("must not run"); }) as any);
    expect(r).toEqual({ status: "not_installed", reason: "Python tooling (pyright) not installed", actionHint: "Run: purix tools install pyright" });
    expect(calls).toEqual([]);
  });
  it("runTests reports not_installed with the broker's hint", () => {
    writeFileSync(join(dir, "test_a.py"), "def test_a(): pass\n");
    const r = pythonProvider.runTests("c", ["a.py"], dir);
    expect(r.status).toBe("not_installed");
    expect(r.actionHint).toBe("Run: purix tools install pytest");
    expect(calls).toEqual([]);
  });
  it("checkIdiom reports not_installed with the broker's hint", () => {
    const r = pythonProvider.checkIdiom(["a.py"], dir);
    expect(r.ran).toBe(false);
    expect(r.actionHint).toBe("Run: purix tools install ruff");
    expect(calls).toEqual([]);
  });
  it("auditDependencies cannot run, and says so (ran:false), never a clean pass", async () => {
    const r = await pythonProvider.auditDependencies(dir);
    expect(r.ran).toBe(false);
    expect(r.vulnerabilities).toEqual([]);
    expect(calls).toEqual([]);
  });
  it("never mentions the removed `purix lang install` anywhere in its answers", () => {
    const all = JSON.stringify([
      pythonProvider.verify(["a.py"], dir, (() => { throw new Error("x"); }) as any),
      pythonProvider.runTests("c", ["a.py"], dir),
      pythonProvider.checkIdiom(["a.py"], dir),
    ]);
    expect(all).not.toMatch(/lang install/);
  });
});

describe("pythonProvider with a Purix-installed tool", () => {
  it("runs the installed binary and lets the sandbox read the tool's real folder", () => {
    const bin = placeFakeInstall(dir, "pyright");
    pythonProvider.verify(["a.py"], dir, providerKitHooks.runIsolatedOrNotInstalled);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.command[0]).toBe(bin);
    expect(calls[0]!.opts.extraReadOnlyBinds).toHaveLength(1);
    expect(calls[0]!.opts.extraReadOnlyBinds[0]).toContain(toolDir(dir, "pyright"));
  });
  it("ruff keeps its cache under the toolchain folder, outside the project source", () => {
    placeFakeInstall(dir, "ruff");
    pythonProvider.checkIdiom(["a.py"], dir);
    expect(calls[0]!.opts.env.RUFF_CACHE_DIR).toContain(join(".purix", "tmp", "python"));
  });
});

describe("pythonProvider.verify: pyright could not fetch its own runtime", () => {
  // pyright-python downloads the npm `pyright` package on first run. When that fails (offline, proxy, TLS) the run exits non-zero
  // with npm's message. That is Purix unable to run the check, not a type error in the user's code.
  const fetchFailures = [
    "Error: npm error code SELF_SIGNED_CERT_IN_CHAIN",
    "npm error code ENOTFOUND\nnpm error network request to https://registry.npmjs.org/pyright failed",
    "npm error code ECONNREFUSED",
    "npm error code ETIMEDOUT",
    "npm error code EAI_AGAIN",
  ];
  for (const text of fetchFailures) {
    it(`reports not_installed, not fail, for: ${text.split("\n")[0]}`, () => {
      placeFakeInstall(dir, "pyright");
      const run = () => ({ exitCode: 1, stdout: "", stderr: text, isolation: "none" });
      const r = pythonProvider.verify(["a.py"], dir, run as any);
      expect(r.status).toBe("not_installed");
      expect(JSON.stringify(r)).toMatch(/download/i);
    });
  }
  it("still reports a genuine type error as fail", () => {
    placeFakeInstall(dir, "pyright");
    const run = () => ({ exitCode: 1, stdout: "a.py:1:5 - error: Type \"str\" is not assignable to declared type \"int\"", stderr: "", isolation: "none" });
    expect(pythonProvider.verify(["a.py"], dir, run as any).status).toBe("fail");
  });
  it("runs pyright with the pinned runtime the broker installed, not a cache it fills from the network (S6.13)", () => {
    placeFakeInstall(dir, "pyright");
    pythonProvider.verify(["a.py"], dir, providerKitHooks.runIsolatedOrNotInstalled);
    const cache = String(calls[0]!.opts.env.PYRIGHT_PYTHON_CACHE_DIR).replace(/\\/g, "/");
    expect(cache).toBe(join(realpathSync(toolDir(dir, "pyright")), "runtime").replace(/\\/g, "/"));
    // inside the sandbox this folder is the tool's own, which is already mounted read-only for the run
    expect(calls[0]!.opts.extraReadOnlyBinds).toContain(realpathSync(toolDir(dir, "pyright")));
    expect(existsSync(join(dir, ".purix", "tmp", "python", "pyright_cache"))).toBe(false);
  });
  it("falls back to a cache folder that outlives one run when the located tool carries no pinned runtime", () => {
    expect(pyrightCacheFor({ id: "pyright", command: ["pyright"], source: "purix" }, () => "/tmp/fallback")).toBe("/tmp/fallback");
    expect(pyrightCacheFor({ id: "pyright", command: ["pyright"], source: "purix", env: { PYRIGHT_PYTHON_CACHE_DIR: "/pinned" } }, () => { throw new Error("must not be built"); })).toBe("/pinned");
  });
});
