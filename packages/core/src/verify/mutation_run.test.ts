// S4.2: running the mutants in the verification copy. The fake-runner cases pin the bookkeeping (what counts as caught, budgets, putting the
// file back); the real-tsx cases show the whole thing on a tiny node:test project: a weak test lets a boundary edit survive, a better one
// catches it.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, symlinkSync, linkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb } from "../manifest/store.js";
import { runMutationCheck, mutantDeadlineMs, mutationNote, mutationSetting, type MutationInput } from "./mutation_run.js";
import { runMutantTests, type MutantOutcome } from "./tests.js";
import { resolveRealNodeModules } from "../test-support/real_node_modules.js";
import { safeRmSync } from "../platform/fs_retry.js";
import { linkNodeModules } from "../sandbox/sandbox.js";

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "purix-mut-")); mkdirSync(join(root, "src")); });
afterEach(() => { closeDb(); safeRmSync(root); });

const SRC = "export function f(a: number) {\n  if (a < 10) return 1;\n  return a + 1;\n}\n";
const input = (over: Partial<MutationInput> = {}): MutationInput => ({
  root, files: [{ path: "src/a.ts", changedLines: [1, 2, 3] }], testFiles: ["src/a.test.ts"], initialRunMs: 100, ...over,
});
const outcomes = (...o: MutantOutcome[]) => { let i = 0; return () => ({ outcome: o[Math.min(i++, o.length - 1)]!, ms: 1 }); };

describe("runMutationCheck bookkeeping (fake runner)", () => {
  beforeEach(() => writeFileSync(join(root, "src", "a.ts"), SRC));

  it("counts only a named failing test as caught; survivors are named with their line", () => {
    const r = runMutationCheck(input({ run: outcomes({ kind: "killed", failing: ["t"] }, { kind: "survived" }) }));
    expect(r.tried).toBe(2);
    expect(r.killed).toBe(1);
    expect(r.survived).toHaveLength(1);
    expect(r.survived[0]).toMatchObject({ file: "src/a.ts", line: expect.any(Number), operator: expect.any(String) });
  });
  it("a crash and a timeout are neither caught nor surviving", () => {
    const r = runMutationCheck(input({ run: outcomes({ kind: "errored", detail: "x" }, { kind: "timeout" }) }));
    expect(r).toMatchObject({ tried: 2, killed: 0, errored: 1, timedOut: 1 });
    expect(r.survived).toEqual([]);
  });
  it("the file is put back exactly as it was, after each mutant and after a runner that throws", () => {
    let seen = "";
    const run = () => { seen = readFileSync(join(root, "src", "a.ts"), "utf-8"); throw new Error("boom"); };
    expect(() => runMutationCheck(input({ run: run as never }))).toThrow("boom");
    expect(seen).not.toBe(SRC); // the mutant really was in place while the tests ran
    expect(readFileSync(join(root, "src", "a.ts"), "utf-8")).toBe(SRC);
  });
  it("stops at the mutant limit and says how many it did not run", () => {
    const r = runMutationCheck(input({ budget: { maxMutants: 1 }, run: outcomes({ kind: "survived" }) }));
    expect(r.tried).toBe(1);
    expect(r.notRun).toBe(1); // lines 2 and 3 each have one mutant; line 1 has none
    expect(r.note).toContain("limit of 1 mutants");
  });
  it("stops starting mutants once the time budget is spent", () => {
    let t = 0;
    const r = runMutationCheck(input({ budget: { timeMs: 1000 }, now: () => (t += 600), run: outcomes({ kind: "survived" }) }));
    expect(r.tried).toBeLessThan(3);
    expect(r.notRun).toBeGreaterThan(0);
    expect(r.note).toContain("time limit");
  });
  it("no runner means NOT CHECKED, with the reason, and nothing tried", () => {
    const r = runMutationCheck(input({ run: outcomes({ kind: "unavailable", reason: "jest is not installed" }) }));
    expect(r.tried).toBe(0);
    expect(r.note).toBe("not checked: jest is not installed");
    expect(mutationNote(r)).toContain("not done");
  });
  it("no selected test means not checked", () => {
    expect(runMutationCheck(input({ testFiles: [] })).note).toContain("no test was selected");
  });
  it("lines no test ran are skipped (coverage already says so)", () => {
    const r = runMutationCheck(input({ files: [{ path: "src/a.ts", changedLines: [1, 2, 3], skipLines: [2, 3] }], run: outcomes({ kind: "survived" }) }));
    expect(r.tried).toBe(0);
  });
  it("refuses to write through a link, so a mutant can never reach the real project", () => {
    const outside = mkdtempSync(join(tmpdir(), "purix-mut-out-"));
    try {
      writeFileSync(join(outside, "real.ts"), SRC);
      safeRmSync(join(root, "src", "a.ts"));
      symlinkSync(join(outside, "real.ts"), join(root, "src", "a.ts"));
      const r = runMutationCheck(input({ run: outcomes({ kind: "survived" }) }));
      expect(r.tried).toBe(0);
      expect(r.note).toContain("is a link");
      expect(readFileSync(join(outside, "real.ts"), "utf-8")).toBe(SRC);
      // a second name for the same file is refused too
      safeRmSync(join(root, "src", "a.ts"));
      linkSync(join(outside, "real.ts"), join(root, "src", "a.ts"));
      expect(runMutationCheck(input({ run: outcomes({ kind: "survived" }) })).note).toContain("more than one name");
      expect(readFileSync(join(outside, "real.ts"), "utf-8")).toBe(SRC);
    } finally { safeRmSync(outside); }
  });
  it("uses Stryker's time limit: the normal run times 1.5, plus 5 seconds", () => {
    expect(mutantDeadlineMs(2000)).toBe(8000);
  });
  it("the note names survivors and says an unnoticed edit may change nothing; silent when there is nothing to say", () => {
    const r = runMutationCheck(input({ run: outcomes({ kind: "survived" }) }));
    const note = mutationNote(r)!;
    expect(note).toContain("src/a.ts:");
    expect(note).toContain("changes nothing observable");
    expect(note).toContain("nothing is blocked");
    expect(mutationNote(undefined)).toBeUndefined();
  });
  it("is off unless PURIX_MUTATION_CHECK says report", () => {
    const before = process.env["PURIX_MUTATION_CHECK"];
    try {
      delete process.env["PURIX_MUTATION_CHECK"];
      expect(mutationSetting()).toBe("off");
      process.env["PURIX_MUTATION_CHECK"] = "report";
      expect(mutationSetting()).toBe("report");
      process.env["PURIX_MUTATION_CHECK"] = "banana";
      expect(mutationSetting()).toBe("off");
    } finally { if (before === undefined) delete process.env["PURIX_MUTATION_CHECK"]; else process.env["PURIX_MUTATION_CHECK"] = before; }
  });
});

const realModules = resolveRealNodeModules("tsx");
const skip = realModules ? false : "no node_modules with tsx found";

describe("runMutationCheck on a real node:test project (real tsx)", { skip }, () => {
  const PRICE = "export function discount(total: number): number {\n  if (total >= 100) return total - 10;\n  return total;\n}\n";
  const head = `import { test } from "node:test";\nimport assert from "node:assert/strict";\nimport { discount } from "./price.ts";\n`;
  function project(testBody: string): void {
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "p", type: "module" }));
    writeFileSync(join(root, "src", "price.ts"), PRICE);
    writeFileSync(join(root, "src", "price.test.ts"), head + testBody);
    if (realModules && !existsSync(join(root, "node_modules"))) linkNodeModules(realModules, join(root, "node_modules"));
  }
  const check = () => runMutationCheck({ root, files: [{ path: "src/price.ts", changedLines: [1, 2, 3] }], testFiles: ["src/price.test.ts"], initialRunMs: 1500 });

  it("a test that never looks at the boundary lets the boundary edit survive; the return edit is caught", () => {
    project('test("small totals are unchanged", () => { assert.equal(discount(50), 50); });\n');
    const r = check();
    expect(r.errored).toBe(0);
    expect(r.survived.map((s) => `${s.line}:${s.description}`)).toEqual(["2:>= became >"]);
    expect(r.killed).toBe(1);
    expect(readFileSync(join(root, "src", "price.ts"), "utf-8")).toBe(PRICE);
  });
  it("a test on the boundary catches it: nothing survives", () => {
    project('test("small totals are unchanged", () => { assert.equal(discount(50), 50); });\ntest("100 gets the discount", () => { assert.equal(discount(100), 90); });\n');
    const r = check();
    expect(r.survived).toEqual([]);
    expect(r.killed).toBe(2);
  });
  it("runMutantTests reports one run: survived with the unmutated code, killed with a broken one, errored when the file does not load", () => {
    project('test("ok", () => { assert.equal(discount(50), 50); });\n');
    expect(runMutantTests(["src/price.test.ts"], root).outcome).toEqual({ kind: "survived" });
    writeFileSync(join(root, "src", "price.ts"), PRICE.replace("return total;", "return 0;"));
    expect(runMutantTests(["src/price.test.ts"], root).outcome).toMatchObject({ kind: "killed", failing: ["ok"] });
    writeFileSync(join(root, "src", "price.ts"), "export const discount = (;\n");
    expect(runMutantTests(["src/price.test.ts"], root).outcome.kind).toBe("errored"); // a mutant that does not load is NOT counted as caught
  });
});
