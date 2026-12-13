// S4.2 on real Jest, Vitest and Mocha (node:test is covered in mutation_run.test.ts): a weak test lets the boundary edit survive, the
// return-value edit is caught, and the file is put back. Skipped unless RUNNERS_NODE_MODULES points at a node_modules holding the three.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb } from "../manifest/store.js";
import { runMutationCheck } from "./mutation_run.js";
import { safeRmSync } from "../platform/fs_retry.js";
import { linkNodeModules } from "../sandbox/sandbox.js";

const runners = process.env["RUNNERS_NODE_MODULES"];
const has = (n: string) => Boolean(runners && existsSync(join(runners, ".bin", n)));
const SRC = "function f(x) {\n  if (x > 5) return 1;\n  return 0;\n}\nmodule.exports = { f };\n";
const ESM = "export function f(x) {\n  if (x > 5) return 1;\n  return 0;\n}\n";
const CASES = {
  jest: { pkg: { name: "p", devDependencies: { jest: "*" } }, src: SRC, test: `const { f } = require("./a");\ntest("zero", () => { expect(f(0)).toBe(0); });\n` },
  vitest: { pkg: { name: "p", type: "module", devDependencies: { vitest: "*" } }, src: ESM, test: `import { test, expect } from "vitest";\nimport { f } from "./a.js";\ntest("zero", () => { expect(f(0)).toBe(0); });\n` },
  mocha: { pkg: { name: "p", devDependencies: { mocha: "*" } }, src: SRC, test: `const assert = require("node:assert");\nconst { f } = require("./a");\nit("zero", () => { assert.equal(f(0), 0); });\n` },
} as const;

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "purix-mrun-")); });
afterEach(() => { closeDb(); safeRmSync(root); });

for (const fw of ["jest", "vitest", "mocha"] as const) {
  describe(`mutation check with real ${fw}`, { skip: has(fw) ? false : "set RUNNERS_NODE_MODULES to a node_modules holding jest, vitest and mocha", timeout: 180_000 }, () => {
    it("the boundary edit survives a test that never looks at it; the return edit is caught; the file is restored", () => {
      const c = CASES[fw];
      mkdirSync(join(root, "src"));
      writeFileSync(join(root, "package.json"), JSON.stringify(c.pkg));
      writeFileSync(join(root, "src", "a.js"), c.src);
      writeFileSync(join(root, "src", "a.test.js"), c.test);
      linkNodeModules(runners!, join(root, "node_modules"));
      const r = runMutationCheck({ root, files: [{ path: "src/a.js", changedLines: [1, 2, 3, 4] }], testFiles: ["src/a.test.js"], initialRunMs: 3000 });
      expect(r.errored).toBe(0);
      expect(r.survived.map((s) => s.description)).toEqual(["> became >="]);
      expect(r.killed).toBe(1);
      expect(readFileSync(join(root, "src", "a.js"), "utf-8")).toBe(c.src);
    });
  });
}
