// R4-E2: the dependents re-check and the baseline rule. Real Mocha runs, no stubs for the test run (skipped, and said so, unless RUNNERS_NODE_MODULES
// points at a node_modules holding mocha, as in tests_baseline_runners.test.ts).
//
// The dependents are re-checked AFTER the change landed. So the project on disk already holds the changed code, and the question "did this test
// already fail before the change?" can only be answered from what the files held BEFORE (baselineFromBefore). The default therefore stays the old
// rule; the first test shows why a baseline made from the project as it is now would be wrong.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reVerifyDependents, baselineFromBefore } from "./impact.js";
import { makeVerificationCopy, linkNodeModules } from "../sandbox/sandbox.js";
import { closeDb } from "../manifest/store.js";
import { safeRmSync } from "../platform/fs_retry.js";
import { typescriptProvider } from "../language/providers/typescript.js";

let dir: string, stateDir: string, prevCwd: string;
// Only the compile step is stood in for (TypeScript need not be installed); the test run is the real one.
const realVerify = typescriptProvider.verify;

const LIB_OLD = "exports.add = (a, b) => a + b;\n";
const LIB_NEW = "exports.add = (a, b) => a - b;\n"; // the landed change: breaks the dependent's test
const DEP = "const { add } = require('./lib');\nexports.three = () => add(1, 2);\n";
const TEST = "const assert = require('node:assert');\nconst { three } = require('./dep');\nit('three is three', () => { assert.strictEqual(three(), 3); });\n";
const runners = process.env["RUNNERS_NODE_MODULES"];
const skip = runners && existsSync(join(runners, ".bin", "mocha")) ? false : "set RUNNERS_NODE_MODULES to a node_modules holding mocha";

beforeEach(() => {
  typescriptProvider.verify = () => ({ status: "pass", isolation: "none" });
  prevCwd = process.cwd();
  stateDir = mkdtempSync(join(tmpdir(), "purix-cascade-state-"));
  process.chdir(stateDir);
  dir = mkdtempSync(join(tmpdir(), "purix-cascade-base-"));
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "p", dependencies: {}, devDependencies: { mocha: "*" } }));
  if (runners) linkNodeModules(runners, join(dir, "node_modules"));
  else symlinkSync("/nonexistent", join(dir, "node_modules"), "junction"); // a dangling link on purpose: no runners installed
  writeFileSync(join(dir, "src", "dep.js"), DEP);
  writeFileSync(join(dir, "src", "dep.test.js"), TEST);
});
afterEach(() => {
  typescriptProvider.verify = realVerify;
  closeDb();
  process.chdir(prevCwd);
  safeRmSync(dir);
  safeRmSync(stateDir);
});

const dependent = [{ component_id: "dep", files: ["src/dep.js"] }];
const land = (lib: string) => writeFileSync(join(dir, "src", "lib.js"), lib);

describe("dependents re-check: the default is the old rule", { skip, timeout: 180_000 }, () => {
  it("a dependent broken by the landed change FAILS, naming the test", () => {
    land(LIB_NEW);
    const [r] = reVerifyDependents(dependent, dir);
    expect(r!.status).toBe("fail");
    expect(r!.reason).toContain("three is three");
  });

  it("WHY it stays: a baseline copied from the project as it is now holds the changed code, so it would forgive the very breakage the re-check exists to find", () => {
    land(LIB_NEW);
    const naive = () => makeVerificationCopy(dir); // what "apply the baseline rule" does if nothing else is done
    const [r] = reVerifyDependents(dependent, dir, { baseline: naive });
    expect(r!.status).toBe("pass"); // wrong: the dependent IS broken
    expect(r!.preExistingFailures).toEqual(["three is three"]); // and it is called "already failing"
  });
});

describe("dependents re-check with the code from before the change (baselineFromBefore)", { skip, timeout: 180_000 }, () => {
  it("a breakage the change caused still FAILS: the test passed on the old code", () => {
    land(LIB_NEW);
    const [r] = reVerifyDependents(dependent, dir, { baseline: baselineFromBefore(dir, [{ path: "src/lib.js", content: LIB_OLD }]) });
    expect(r!.status).toBe("fail");
    expect(r!.reason).toContain("three is three");
    expect(r!.reason).toContain("this change broke them");
  });

  it("a test that was already failing before the change is not blamed on it, and is named", () => {
    // The change is harmless to the dependent; the dependent's test was failing before (its own bug).
    writeFileSync(join(dir, "src", "dep.js"), "exports.three = () => 4;\n");
    land("exports.add = (a, b) => a + b;\n// the landed change touched only a comment\n");
    const [r] = reVerifyDependents(dependent, dir, { baseline: baselineFromBefore(dir, [{ path: "src/lib.js", content: LIB_OLD }]) });
    expect(r!.status).toBe("pass");
    expect(r!.preExistingFailures).toEqual(["three is three"]);
    // The old rule, on the same project, calls it a failure of the dependent.
    const [old] = reVerifyDependents(dependent, dir);
    expect(old!.status).toBe("fail");
  });

  it("a file the change ADDED is removed from the baseline copy; a file it changed is put back", () => {
    land(LIB_NEW);
    writeFileSync(join(dir, "src", "added.js"), "exports.x = 1;\n");
    const copy = baselineFromBefore(dir, [{ path: "src/lib.js", content: LIB_OLD }, { path: "src/added.js", content: null }])();
    try {
      expect(existsSync(join(copy.dir, "src", "added.js"))).toBe(false);
      expect(readFileSync(join(copy.dir, "src", "lib.js"), "utf8")).toBe(LIB_OLD);
      expect(readFileSync(join(dir, "src", "lib.js"), "utf8")).toBe(LIB_NEW); // the real project is untouched
      expect(existsSync(join(dir, "src", "added.js"))).toBe(true);
    } finally {
      copy.dispose();
    }
  });

  it("a path that leaves the project is refused, and nothing is written outside the copy", () => {
    const outside = join(tmpdir(), `purix-escape-${process.pid}.txt`);
    expect(() => baselineFromBefore(dir, [{ path: "../" + outside.split("/").pop(), content: "x" }])()).toThrow(/outside the project/);
    expect(() => baselineFromBefore(dir, [{ path: outside, content: "x" }])()).toThrow(/outside the project/);
    expect(existsSync(outside)).toBe(false);
  });

  it("when the baseline cannot be made, nothing is forgiven: the failure stands", () => {
    land(LIB_NEW);
    const [r] = reVerifyDependents(dependent, dir, { baseline: () => { throw new Error("no space left"); } });
    expect(r!.status).toBe("fail");
  });
});
