// src/verify/tests_frameworks.test.ts
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTestsWithQuarantine } from "./tests";
import { safeRmSync } from "../platform/fs_retry.js";

describe("verify/tests framework detection and execution", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "purix-fw-test-"));
  });

  afterEach(() => {
    safeRmSync(tmpDir);
  });

  it("an unsupported runner is NOT TESTED, never a pass and never a refusal (S4.14), and the changed file is named", () => {
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ name: "unsupported-proj", dependencies: {} }));
    mkdirSync(join(tmpDir, "src"), { recursive: true });
    const testFile = "src/foo.test.ts";
    writeFileSync(join(tmpDir, testFile), "console.log('not a framework');");

    const result = runTestsWithQuarantine("comp-1", [testFile], tmpDir);
    expect(result.status).toBe("no_tests");
    expect(result.reason).toMatch(/^No test runner that Purix runs was found/);
    expect(result.discovery?.tests).toEqual([]);
    expect(result.discovery?.uncovered).toEqual([testFile]);
  });
});
