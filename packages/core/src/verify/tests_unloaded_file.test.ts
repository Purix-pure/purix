// A Vitest or Jest test file that fails to load has no tests in the report. It must appear as a failing entry, or the other
// files' passes stand for the whole run and a change can break it unseen.
import { describe, it } from "node:test";
import { expect } from "expect";
import { parseJestJson, parseVitestJson } from "./tests";

const report = (files: unknown[]) => JSON.stringify({ testResults: files });
const ok = { name: "/tmp/x/test/b.test.ts", status: "passed", assertionResults: [{ fullName: "b", status: "passed" }] };
const broken = { name: "/tmp/x/test/a.test.ts", status: "failed", assertionResults: [], message: "broken_reference is not defined" };

describe("a test file that did not load", () => {
  for (const [runner, parse] of [["vitest", parseVitestJson], ["jest", parseJestJson]] as const) {
    it(`${runner}: is a failing entry named after the file`, () => {
      expect(parse(report([ok, broken]), ["test/a.test.ts", "test/b.test.ts"])).toEqual([
        { name: "b", passed: true },
        { name: "test/a.test.ts", passed: false },
      ]);
    });
  }
  it("is not added when no test was reported at all, so the run still reads as unreported", () => {
    expect(parseVitestJson(report([broken]), ["test/a.test.ts"])).toEqual([]);
  });
  it("does not count a file that declares no test", () => {
    const empty = { ...broken, message: "No test suite found in file /tmp/x/test/a.test.ts" };
    expect(parseVitestJson(report([ok, empty]), ["test/a.test.ts"])).toEqual([{ name: "b", passed: true }]);
  });
});
