// S4.3, the part the ADR left open: the baseline compare reads Jest, Vitest and Mocha reports, not only node:test. Each case runs the real
// runner on a tiny project. A failure that passes on the unmodified code BLOCKS and is named as this change's; one that fails there too is
// forgiven and named. Skipped (and said so) unless RUNNERS_NODE_MODULES points at a node_modules holding jest, vitest and mocha, because the
// repo itself installs none of them.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb } from "../manifest/store";
import { runTestsWithQuarantine } from "./tests";
import { makeVerificationCopy } from "../sandbox/sandbox.js";
import { safeRmSync } from "../platform/fs_retry.js";
import { linkNodeModules } from "../sandbox/sandbox.js";

const runners = process.env["RUNNERS_NODE_MODULES"];
const has = (n: string) => Boolean(runners && existsSync(join(runners, ".bin", n)));
type Fw = "jest" | "vitest" | "mocha";

const FILES: Record<Fw, { pkg: object; src: (v: number) => string; test: (extra: string) => string }> = {
  jest: {
    pkg: { name: "p", devDependencies: { jest: "*" } },
    src: (v) => `module.exports.a = ${v};\n`,
    test: (x) => `const { a } = require("./a");\ntest("a is one", () => { expect(a).toBe(1); });\n${x}`,
  },
  vitest: {
    pkg: { name: "p", type: "module", devDependencies: { vitest: "*" } },
    src: (v) => `export const a = ${v};\n`,
    test: (x) => `import { test, expect } from "vitest";\nimport { a } from "./a.js";\ntest("a is one", () => { expect(a).toBe(1); });\n${x}`,
  },
  mocha: {
    pkg: { name: "p", devDependencies: { mocha: "*" } },
    src: (v) => `module.exports.a = ${v};\n`,
    test: (x) => `const assert = require("node:assert");\nconst { a } = require("./a");\nit("a is one", () => { assert.equal(a, 1); });\n${x}`,
  },
};
const ALWAYS_FAILS: Record<Fw, string> = {
  jest: `test("already broken", () => { expect(1).toBe(2); });\n`,
  vitest: `test("already broken", () => { expect(1).toBe(2); });\n`,
  mocha: `it("already broken", () => { require("node:assert").equal(1, 2); });\n`,
};

let cwd: string, dir: string, base: string, logs: string[], realLog: typeof console.log, realWarn: typeof console.warn;
beforeEach(() => { cwd = process.cwd(); base = mkdtempSync(join(tmpdir(), "purix-rbase-")); dir = mkdtempSync(join(tmpdir(), "purix-rchg-")); logs = []; realLog = console.log; realWarn = console.warn; console.log = (...a: unknown[]) => { logs.push(a.join(" ")); }; console.warn = () => {}; });
afterEach(() => { console.log = realLog; console.warn = realWarn; closeDb(); process.chdir(cwd); safeRmSync(dir); safeRmSync(base); });

function build(root: string, fw: Fw, aValue: number, testExtra: string): void {
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify(FILES[fw].pkg));
  writeFileSync(join(root, "src", "a.js"), FILES[fw].src(aValue));
  writeFileSync(join(root, "src", "a.test.js"), FILES[fw].test(testExtra));
  linkNodeModules(runners!, join(root, "node_modules"));
}

for (const fw of ["jest", "vitest", "mocha"] as const) {
  describe(`baseline compare with real ${fw}`, { skip: has(fw) ? false : "set RUNNERS_NODE_MODULES to a node_modules holding jest, vitest and mocha", timeout: 180_000 }, () => {
    it("BLOCKS a test this change broke (it passes on the unmodified code), and names it", () => {
      build(base, fw, 1, ""); build(dir, fw, 2, ""); process.chdir(dir);
      const r = runTestsWithQuarantine(`c-${fw}-reg`, ["src/a.js"], dir, { baseline: () => makeVerificationCopy(base) });
      expect(r.status).toBe("fail");
      expect(r.reason).toContain("a is one");
      expect(r.reason).toContain("this change broke them");
      expect(r.preExistingFailures).toBeUndefined();
    });
    it("forgives a test that already fails on the unmodified code, names it, and still passes the rest", () => {
      build(base, fw, 1, ALWAYS_FAILS[fw]); build(dir, fw, 1, ALWAYS_FAILS[fw]); process.chdir(dir);
      const r = runTestsWithQuarantine(`c-${fw}-pre`, ["src/a.js"], dir, { baseline: () => makeVerificationCopy(base) });
      expect(r.status).toBe("pass");
      expect(r.preExistingFailures).toEqual(["already broken"]);
      expect(logs.join("\n")).toContain("failed on the unmodified code too");
    });
    it("a broken test the change ALSO adds next to an already-broken one still blocks (only the old one is forgiven)", () => {
      build(base, fw, 1, ALWAYS_FAILS[fw]);
      build(dir, fw, 2, ALWAYS_FAILS[fw]); process.chdir(dir);
      const r = runTestsWithQuarantine(`c-${fw}-mix`, ["src/a.js"], dir, { baseline: () => makeVerificationCopy(base) });
      expect(r.status).toBe("fail");
      expect(r.reason).toContain("a is one");
      expect(r.reason).not.toContain("already broken");
    });
  });
}
