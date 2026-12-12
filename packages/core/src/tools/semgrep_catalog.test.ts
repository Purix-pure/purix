// S4.10: Semgrep in the tool catalog. NO REAL DOWNLOAD OR RUN happens here: the install goes through the stand-in runner used by every
// other broker test, so what is proven is the catalog data, the hash gate and the install command line, not that Semgrep itself works.
import "../test-support/isolated_home.js"; // S1.7: keep this first; it gives this file an empty home folder when run outside the repo runner
import { describe, it } from "node:test";
import { expect } from "expect";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Runner } from "./installer.js";
import { installEntry, preflight } from "./installer.js";
import { hashLockFiles, shippedCatalog, validateEntry } from "./catalog.js";
import { fakeRunner, tempProject } from "./test_helpers.js";

const semgrep = () => shippedCatalog().find((e) => e.id === "semgrep")!;
const NOW = new Date("2026-11-28T00:00:00Z");

describe("semgrep catalog entry", () => {
  it("is valid, exactly pinned, fully hashed, and its lock text still matches its hash", () => {
    const e = semgrep();
    expect(validateEntry(e)).toEqual([]);
    expect(e.version).toBe("1.186.0");
    expect(e.lockSha256).toBe(hashLockFiles(e.files));
    const lock = e.files["requirements.txt"]!;
    const lines = lock.split("\n").filter((l) => /^[A-Za-z0-9]/.test(l));
    expect(lines.length).toBeGreaterThan(30);
    expect(lines.every((l) => /^[A-Za-z0-9._-]+==\S+/.test(l))).toBe(true);
    expect(lock).not.toMatch(/--hash=(?!sha256:)/);
    expect(lock).toMatch(/^semgrep==1\.186\.0 /m);
  });
  it("passes the release-age gate today and is refused on Windows (Semgrep has no native Windows build)", () => {
    expect(preflight(semgrep(), { platform: "linux", now: NOW, minReleaseAgeDays: 7 })).toBeNull();
    const r = preflight(semgrep(), { platform: "win32", now: NOW, minReleaseAgeDays: 7 });
    expect(r && !r.ok && r.reason).toBe("unsupported-platform");
  });
  it("installs with hash checking and without build scripts or dependency resolution (stand-in runner)", () => {
    const p = tempProject();
    try {
      // The shared stand-in only leaves a binary named "demo"; this one leaves what a real Semgrep install would: venv/bin/semgrep.
      const base = fakeRunner();
      const runner: Runner & { calls: string[][] } = {
        calls: base.calls,
        run(argv, o) {
          const res = base.run(argv, o);
          if (argv.includes("pip")) {
            const venv = dirname(dirname(argv[0]!));
            for (const [sub, file] of [["bin", "semgrep"], ["Scripts", "semgrep.exe"]] as const) { mkdirSync(join(venv, sub), { recursive: true }); writeFileSync(join(venv, sub, file), ""); }
          }
          return res;
        },
      };
      const r = installEntry(semgrep(), { baseDir: p.dir, platform: "linux", now: NOW, runner, minReleaseAgeDays: 7 });
      expect(r.ok).toBe(true);
      const pip = runner.calls.find((c) => c.includes("pip"))!.join(" ");
      expect(pip).toContain("--require-hashes");
      expect(pip).toContain("--no-deps");
    } finally {
      p.cleanup();
    }
  });
  it("is offered for a code-scan need in python and typescript, and for no other capability", () => {
    const e = semgrep();
    expect(e.capabilities).toEqual(["code-scan"]);
    expect(e.languages.sort()).toEqual(["python", "typescript"]);
  });
});
