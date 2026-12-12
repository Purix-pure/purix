// S4.14: a plain JavaScript project with no runner Purix runs (ava, tap, tape, uvu, QUnit, or no tests at all) is "no tests, not tested".
// It is never a pass (status no_tests, every changed file listed as not tested) and never a refusal (the old status "fail").
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTestsWithQuarantine } from "./tests";
import { safeRmSync } from "../platform/fs_retry.js";

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "purix-s414-")); mkdirSync(join(dir, "lib")); writeFileSync(join(dir, "lib", "a.js"), "module.exports = 1;\n"); });
afterEach(() => safeRmSync(dir));
const pkg = (o: object) => writeFileSync(join(dir, "package.json"), JSON.stringify(o));

describe("a project with no runner Purix runs", () => {
  it("plain JS, no tests at all: not tested, naming the file; not a refusal", () => {
    pkg({ name: "plain" });
    const r = runTestsWithQuarantine("c", ["lib/a.js"], dir);
    expect(r.status).toBe("no_tests");
    expect(r.reason).toContain("Purix runs was found");
    expect(r.reason).toContain("no test covers lib/a.js");
    expect(r.discovery?.uncovered).toEqual(["lib/a.js"]);
  });
  it("tests exist but use ava: not tested, says ava, and says the tests did not run", () => {
    pkg({ name: "p", devDependencies: { ava: "6" }, scripts: { test: "ava" } });
    mkdirSync(join(dir, "test"));
    writeFileSync(join(dir, "test", "a.js"), "const a = require('../lib/a');\n");
    const r = runTestsWithQuarantine("c", ["lib/a.js"], dir);
    expect(r.status).toBe("no_tests");
    expect(r.reason).toContain("This project's tests use ava");
    expect(r.reason).toContain("1 test file found for lib/a.js did not run");
    expect(r.discovery).toMatchObject({ tests: [], uncovered: ["lib/a.js"] });
  });
  it("names tape or uvu from the test script when it is not a dependency", () => {
    pkg({ name: "p", scripts: { test: "node lint.js && tape test/*.js" } });
    expect(runTestsWithQuarantine("c", ["lib/a.js"], dir).reason).toContain("use tape");
    pkg({ name: "p", scripts: { test: "uvu -r esm test" } });
    expect(runTestsWithQuarantine("c", ["lib/a.js"], dir).reason).toContain("use uvu");
  });
  it("a word that only contains a runner name does not name it", () => {
    pkg({ name: "p", scripts: { test: "node check-tapestry.js" } });
    expect(runTestsWithQuarantine("c", ["lib/a.js"], dir).reason).not.toContain("This project's tests use");
  });
  it("a changed TEST file in such a project is still listed as not tested (it was not run either)", () => {
    pkg({ name: "p", devDependencies: { tap: "18" } });
    mkdirSync(join(dir, "test"));
    writeFileSync(join(dir, "test", "a.test.js"), "require('tap');\n");
    const r = runTestsWithQuarantine("c", ["test/a.test.js"], dir);
    expect(r.status).toBe("no_tests");
    expect(r.discovery?.uncovered).toEqual(["test/a.test.js"]);
  });
  it("a project WITH a supported runner is unchanged: still found and run (a test that cannot start is a failure, not 'not tested')", () => {
    pkg({ name: "p", devDependencies: { mocha: "10" } });
    const r = runTestsWithQuarantine("c", ["lib/a.js"], dir);
    expect(r.reason ?? "").not.toContain("No test runner that Purix runs");
  });
});
