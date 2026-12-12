// Round 5, S4.10 (pyright): a pip tool that downloads an npm package for itself the first time it runs gets that package at install
// time, from a lock with sha512 integrity, into a folder the tool is pointed at. Pinned: the lock is validated and hashed with the
// entry; the install runs `npm ci --ignore-scripts` in the runtime folder; the installed version is checked; locateTool hands the caller
// the cache-dir variable; the consent text names the npm registry; the shipped pyright entry carries the runtime.
import "../test-support/isolated_home.js"; // S1.7: keep this first; it gives this file an empty home folder when run outside the repo runner
import { describe, it } from "node:test";
import { expect } from "expect";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hashLockFiles, shippedCatalog, validateEntry } from "./catalog.js";
import { installTool, locateTool } from "./broker.js";
import { describeInstall } from "./consent.js";
import { fakeRunner, fixedGate, memoryAudit, npmEntry, pipEntry, tempProject } from "./test_helpers.js";
import type { Runner } from "./installer.js";
import type { CatalogEntry } from "./types.js";

function withRuntime(over: Partial<CatalogEntry> = {}): CatalogEntry {
  const rt = npmEntry();
  const files = { ...pipEntry().files, "runtime.package.json": rt.files["package.json"]!, "runtime.package-lock.json": rt.files["package-lock.json"]! };
  return pipEntry({ files, lockSha256: hashLockFiles(files), npmRuntime: { package: "demojs", version: "2.0.0" }, ...over });
}

/** fakeRunner, plus what a real `npm ci` leaves: node_modules/<package>/package.json with a version. */
function runnerWithNpm(version: string, base: Runner & { calls: string[][] } = fakeRunner()): Runner & { calls: string[][]; cwds: string[] } {
  const cwds: string[] = [];
  return {
    calls: base.calls,
    cwds,
    run(argv, o) {
      if (argv[0] === "npm" && argv[1] === "ci") {
        base.calls.push(argv);
        cwds.push(o.cwd);
        mkdirSync(join(o.cwd, "node_modules", "demojs"), { recursive: true });
        writeFileSync(join(o.cwd, "node_modules", "demojs", "package.json"), JSON.stringify({ name: "demojs", version }));
        return { exitCode: 0, stdout: "", stderr: "" };
      }
      return base.run(argv, o);
    },
  };
}
const deps = (dir: string, entry: CatalogEntry, runner: Runner, extra: object = {}) => ({ baseDir: dir, catalog: [entry], platform: "linux" as const, runner, audit: memoryAudit(), consent: fixedGate(true), now: () => new Date("2026-11-30T00:00:00Z"), ...extra });

describe("npm runtime of a pip tool", () => {
  it("validates the runtime lock as it validates an npm tool's lock", () => {
    expect(validateEntry(withRuntime())).toEqual([]);
    const noInteg = withRuntime();
    const files = { ...noInteg.files, "runtime.package-lock.json": noInteg.files["runtime.package-lock.json"]!.replace(/sha512-[A-Za-z0-9+/=]+/, "sha1-abc") };
    const bad = { ...noInteg, files, lockSha256: hashLockFiles(files) };
    expect(validateEntry(bad).join(" ")).toContain("runtime ");
    const wrongVersion = withRuntime({ npmRuntime: { package: "demojs", version: "9.9.9" } });
    expect(validateEntry(wrongVersion).join(" ")).toContain("must depend on exactly demojs@9.9.9");
    const missing = withRuntime();
    const f2 = { "requirements.txt": missing.files["requirements.txt"]! };
    expect(validateEntry({ ...missing, files: f2, lockSha256: hashLockFiles(f2) }).join(" ")).toContain("runtime ");
  });

  it("installs the runtime with npm ci --ignore-scripts into <tool>/runtime/pyright-python/<version>, after the pip step", async () => {
    const t = tempProject();
    try {
      const runner = runnerWithNpm("2.0.0");
      const entry = withRuntime();
      const r = await installTool(deps(t.dir, entry, runner), "demo");
      expect(r.ok).toBe(true);
      const order = runner.calls.map((c) => (c.includes("pip") ? "pip" : c[0]));
      expect(order.lastIndexOf("npm")).toBeGreaterThan(order.indexOf("pip"));
      const npmCall = runner.calls.find((c) => c[0] === "npm")!;
      expect(npmCall).toEqual(["npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund"]);
      expect(runner.cwds[0]!.replace(/\\/g, "/")).toMatch(/\/runtime\/pyright-python\/2\.0\.0$/);
      expect(JSON.parse(readFileSync(join(runner.cwds[0]!, "package.json"), "utf8")).dependencies).toEqual({ demojs: "2.0.0" });
    } finally { t.cleanup(); }
  });

  it("refuses when the runtime that landed is not the pinned version, or npm is missing", async () => {
    const t = tempProject();
    try {
      const wrong = await installTool(deps(t.dir, withRuntime(), runnerWithNpm("2.0.1")), "demo");
      expect(wrong).toMatchObject({ ok: false, reason: "bin-missing" });
      const noNpm = fakeRunner({ npmMissing: true });
      const r = await installTool(deps(t.dir, withRuntime(), noNpm), "demo");
      expect(r).toMatchObject({ ok: false, reason: "runtime-missing" });
    } finally { t.cleanup(); }
  });

  it("locateTool gives the caller the cache-dir variable, only for a tool that has a runtime", async () => {
    const t = tempProject();
    try {
      const d = deps(t.dir, withRuntime(), runnerWithNpm("2.0.0"));
      await installTool(d, "demo");
      const loc = locateTool(d, "demo");
      expect(loc?.env?.["PYRIGHT_PYTHON_CACHE_DIR"]?.replace(/\\/g, "/")).toMatch(/\/demo\/runtime$/);
      const plain = pipEntry({ id: "plain" });
      const d2 = deps(t.dir, plain, fakeRunner());
      await installTool(d2, "plain");
      expect(locateTool(d2, "plain")?.env).toBeUndefined();
    } finally { t.cleanup(); }
  });

  it("the consent text names npm as a second download host and the extra command", () => {
    const s = describeInstall(withRuntime(), "/p", "cli");
    expect(s.downloadsFrom).toContain("registry.npmjs.org");
    expect(s.willRun.join(" ")).toContain("npm ci --ignore-scripts");
    expect(describeInstall(pipEntry(), "/p", "cli").downloadsFrom).not.toContain("npmjs");
  });

  it("the shipped pyright entry carries its runtime lock, pinned to the same version as the pip package", () => {
    const e = shippedCatalog().find((x) => x.id === "pyright")!;
    expect(e.npmRuntime).toEqual({ package: "pyright", version: e.version });
    expect(Object.keys(e.files).sort()).toEqual(["requirements.txt", "runtime.package-lock.json", "runtime.package.json"]);
    expect(validateEntry(e)).toEqual([]);
  });
});
