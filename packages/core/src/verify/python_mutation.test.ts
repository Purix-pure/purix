// R4-E2: the mutation check for Python. The generator is tested on the real interpreter (skipped where none answers); the pytest run goes through the
// tool broker with a one-line wrapper standing in for the installed pytest, and runs a REAL pytest (skipped where pytest is missing).
import "../test-support/isolated_home.js"; // S1.7: keep this first; it gives this file an empty home folder when run outside the repo runner
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { closeDb } from "../manifest/store.js";
import { safeRmSync } from "../platform/fs_retry.js";
import { placeFakeInstall } from "../tools/test_helpers.js";
import { getPythonBinary } from "./python_test_integrity.js";
import { applyMutant } from "./mutation.js";
import { generatePythonMutants, isPythonMutableSource, runPytestMutant } from "./python_mutation.js";
import { runMutationCheck, mutationNote } from "./mutation_run.js";

const python = getPythonBinary();
const noPython = python ? false : "no Python interpreter on this machine";
const which = (name: string): string | undefined => {
  const r = spawnSync("sh", ["-c", `command -v ${name}`], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : undefined;
};
const realPytest = process.platform === "win32" ? undefined : which("pytest");
const noPytest = realPytest ? false : "no pytest on this machine (or Windows: the wrapper is a shell script)";

describe("generatePythonMutants", { skip: noPython }, () => {
  const gen = (text: string, lines: number[], skip: number[] = []) => generatePythonMutants("m.py", text, lines, new Set(skip), python);
  const apply = (text: string, i: number, r: ReturnType<typeof gen>) => applyMutant(text, r.mutants[i]!);

  it("makes one mutant per changed line, by priority: a comparison before an arithmetic edit before a return", () => {
    const text = "def f(a, b):\n    if a < b:\n        return a + b\n    return 0\n";
    const r = gen(text, [2, 3, 4]);
    expect(r.invalid).toBe(0);
    expect(r.mutants.map((m) => [m.line, m.operator, m.description])).toEqual([
      [2, "relational", "< became <="],
      [3, "arithmetic", "+ became -"],
      [4, "return", "the returned value became None"],
    ]);
    expect(apply(text, 0, r)).toBe("def f(a, b):\n    if a <= b:\n        return a + b\n    return 0\n");
    expect(apply(text, 2, r)).toBe("def f(a, b):\n    if a < b:\n        return a + b\n    return None\n");
  });

  it("covers the logical, not, True/False and relational families, and leaves lines outside the change alone", () => {
    const text = "def f(a, b, c):\n    x = a and b\n    y = not c\n    z = True\n    return a == b\n";
    const r = gen(text, [2, 3, 4, 5]);
    expect(r.mutants.map((m) => m.description)).toEqual(["and became or", "a not was removed", "True became False", "== became !="]);
    expect(apply(text, 1, r)).toContain("y = c\n");
    expect(gen(text, [2, 3, 4, 5], [2, 4]).mutants.map((m) => m.line)).toEqual([3, 5]);
    expect(gen(text, []).mutants).toEqual([]);
  });

  it("does not touch string joins, logging lines, annotations or returns of None/True/False", () => {
    const text = [
      "import logging",
      "def f(a: int | None = None) -> bool:",
      '    s = "x" + "y"',
      '    t = "%s" % a',
      "    logging.info(a + 1)",
      "    print(a - 1)",
      "    return None",
      "",
    ].join("\n");
    const r = gen(text, [1, 2, 3, 4, 5, 6, 7]);
    expect(r.mutants).toEqual([]);
  });

  it("reads a parenthesised `not (...)` and multi-line expressions without breaking the file", () => {
    const text = "def f(a, b):\n    if not (a or b):\n        return (a +\n                b)\n    return 1\n";
    const r = gen(text, [2, 3, 5]);
    expect(r.invalid).toBe(0);
    expect(r.mutants.map((m) => m.description)).toEqual(["or became and", "+ became -", "the returned value became None"]);
    for (let i = 0; i < r.mutants.length; i++) expect(apply(text, i, r)).not.toBe(text);
  });

  it("offsets are right after non-ASCII text (a column in Python is a code point, in JavaScript a UTF-16 unit)", () => {
    const text = 'def f(a):\n    s = "é😀é"; return a > 1\n';
    const r = gen(text, [2]);
    expect(r.mutants).toHaveLength(1);
    expect(apply(text, 0, r)).toBe('def f(a):\n    s = "é😀é"; return a >= 1\n');
  });

  it("CRLF files keep their line endings and the same lines", () => {
    const text = "def f(a):\r\n    if a > 1:\r\n        return 2\r\n    return 3\r\n";
    const r = gen(text, [2]);
    expect(apply(text, 0, r)).toBe("def f(a):\r\n    if a >= 1:\r\n        return 2\r\n    return 3\r\n");
  });

  it("a file Python cannot parse gives no mutants and says so; no interpreter says so too", () => {
    const bad = gen("def f(:\n", [1]);
    expect(bad.mutants).toEqual([]);
    expect(bad.unreadable).toBe("Python could not parse the file");
    const none = generatePythonMutants("m.py", "x = 1 < 2\n", [1], new Set(), null);
    expect(none.unreadable).toBe("no Python interpreter was found");
    expect(generatePythonMutants("m.js", "x = 1 < 2\n", [1], new Set(), python).mutants).toEqual([]);
  });

  it("the same input always gives the same mutants", () => {
    const text = "def f(a, b):\n    return a + b > 3 and a - b < 1\n";
    expect(gen(text, [2])).toEqual(gen(text, [2]));
  });

  it("only .py is a Python source", () => {
    expect(isPythonMutableSource("a/b.py")).toBe(true);
    expect(isPythonMutableSource("a/b.pyi")).toBe(false);
    expect(isPythonMutableSource("a/b.ts")).toBe(false);
  });
});

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "purix-pymrun-")); });
afterEach(() => { closeDb(); safeRmSync(root); });

/** A project whose pytest is the machine's real pytest, reached through the tool broker (the installed binary is a one-line wrapper). */
function project(src: string, test: string): void {
  mkdirSync(join(root, "src"));
  mkdirSync(join(root, "tests"));
  writeFileSync(join(root, "src", "calc.py"), src);
  writeFileSync(join(root, "tests", "test_calc.py"), test);
  writeFileSync(join(root, "conftest.py"), "import sys, os\nsys.path.insert(0, os.path.join(os.path.dirname(__file__), 'src'))\n");
  const bin = placeFakeInstall(root, "pytest");
  writeFileSync(bin, `#!/bin/sh\nexec ${realPytest} "$@"\n`);
  chmodSync(bin, 0o755);
}
const SRC = "def f(x):\n    if x > 5:\n        return 1\n    return 0\n";
const TEST = "from calc import f\n\ndef test_low():\n    assert f(0) == 0\n\ndef test_high():\n    assert f(10) == 1\n";

describe("mutation check with real pytest", { skip: noPython || noPytest, timeout: 180_000 }, () => {
  it("the boundary edit survives tests that never look at it; the return edits are caught; the file is put back", () => {
    project(SRC, TEST);
    const r = runMutationCheck({ root, files: [{ path: "src/calc.py", changedLines: [1, 2, 3, 4] }], testFiles: [], pythonTestFiles: ["tests/test_calc.py"], initialRunMs: 3000 });
    expect(r.errored).toBe(0);
    expect(r.survived.map((s) => `${s.line}: ${s.description}`)).toEqual(["2: > became >="]);
    expect(r.killed).toBe(2);
    expect(r.tried).toBe(3);
    expect(readFileSync(join(root, "src", "calc.py"), "utf-8")).toBe(SRC);
    expect(mutationNote(r)).toContain("2 of 3 small edits");
  });

  it("two mutants of the same size in the same second are both really run (a stale .pyc would hide the second)", () => {
    // `+` -> `-` keeps the file size. A first run with bytecode writing on leaves a .pyc that Python would trust for the mutant.
    const src = "def f(x):\n    return x + 1\n";
    const test = "from calc import f\n\ndef test_f():\n    assert f(1) == 2\n";
    project(src, test);
    const first = spawnSync(realPytest!, ["-q", "-p", "no:cacheprovider", "tests/test_calc.py"], { cwd: root, encoding: "utf8", env: { ...process.env, PYTHONDONTWRITEBYTECODE: "" } });
    expect(first.status).toBe(0);
    expect(existsSync(join(root, "src", "__pycache__"))).toBe(true);
    const r = runMutationCheck({ root, files: [{ path: "src/calc.py", changedLines: [2] }], testFiles: [], pythonTestFiles: ["tests/test_calc.py"], initialRunMs: 3000 });
    expect(r.killed).toBe(1);
    expect(r.survived).toEqual([]);
    // Nothing was left behind by the mutant runs: no new bytecode and no cache folder of pytest's.
    expect(readdirSync(join(root, "src", "__pycache__")).length).toBe(1);
    expect(existsSync(join(root, ".pytest_cache"))).toBe(false);
    expect(existsSync(join(root, ".purix-no-pycache"))).toBe(false);
  });

  it("a mutant that makes the run crash is not counted as caught", () => {
    // The test file itself fails to import `calc` when the mutant is not importable: here a module-level division by zero.
    const src = "import math\nVALUE = 6 * 7\ndef f(x):\n    return VALUE\n";
    const test = "from calc import f\n\ndef test_f():\n    assert f(0) == 42\n";
    project(src, test);
    // "6 * 7" -> "6 / 7" does not crash; build a crash by hand through the outcome function instead.
    writeFileSync(join(root, "src", "calc.py"), "raise RuntimeError('boom')\n");
    const out = runPytestMutant(["tests/test_calc.py"], root, 60_000);
    expect(out.outcome.kind).toBe("errored");
  });

  it("an unreachable test (every test skipped) is not 'survived'", () => {
    project(SRC, "import pytest\nfrom calc import f\n\n@pytest.mark.skip\ndef test_low():\n    assert f(0) == 0\n");
    const out = runPytestMutant(["tests/test_calc.py"], root, 60_000);
    expect(out.outcome.kind).not.toBe("survived");
    expect(out.outcome.kind).not.toBe("killed");
  });

  it("without a pytest the whole check reads 'not checked' and changes nothing", () => {
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src", "calc.py"), SRC);
    const r = runMutationCheck({ root, files: [{ path: "src/calc.py", changedLines: [2] }], testFiles: [], pythonTestFiles: ["tests/test_calc.py"], initialRunMs: 1000 });
    expect(r.tried).toBe(0);
    expect(r.note).toContain("not checked: pytest is not installed");
    expect(mutationNote(r)).toContain("not done");
    expect(readFileSync(join(root, "src", "calc.py"), "utf-8")).toBe(SRC);
  });
});

describe("mutation check dispatch (no interpreter or pytest needed: seams stand in)", () => {
  it("a Python file with no pytest file selected is left alone, and a JavaScript test never judges a Python mutant", () => {
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src", "calc.py"), SRC);
    let called = 0;
    const r = runMutationCheck({
      root,
      files: [{ path: "src/calc.py", changedLines: [2] }],
      testFiles: ["src/a.test.js"],
      initialRunMs: 1000,
      run: () => { called++; return { outcome: { kind: "survived" }, ms: 1 }; },
      runPython: () => { called++; return { outcome: { kind: "survived" }, ms: 1 }; },
    });
    expect(called).toBe(0);
    expect(r.tried).toBe(0);
  });

  it("JavaScript and Python mutants share one budget, and a missing pytest does not stop the JavaScript ones", () => {
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src", "calc.py"), SRC);
    writeFileSync(join(root, "src", "a.js"), "function f(x) {\n  if (x > 5) return 1;\n  return 0;\n}\n");
    const py = (_t: string[], _r: string, _d?: number) => ({ outcome: { kind: "unavailable" as const, reason: "pytest is not installed" }, ms: 1 });
    const js = () => ({ outcome: { kind: "killed" as const, failing: ["x"] }, ms: 1 });
    const r = runMutationCheck({
      root,
      files: [{ path: "src/a.js", changedLines: [2, 3] }, { path: "src/calc.py", changedLines: [2, 4] }],
      testFiles: ["src/a.test.js"],
      pythonTestFiles: ["tests/test_calc.py"],
      initialRunMs: 1000,
      run: js,
      runPython: py,
      generatePython: (file, text, lines, skip) => generatePythonMutants(file, text, lines, skip, python),
    });
    if (python) {
      expect(r.killed).toBe(2);
      expect(r.notRun).toBe(2);
      expect(r.note).toContain("not checked: pytest is not installed");
    }
    expect(readFileSync(join(root, "src", "calc.py"), "utf-8")).toBe(SRC);
  });
});
