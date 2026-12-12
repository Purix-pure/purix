// S2.9: spellings of "this test no longer checks anything" that the integrity check let through. Each "flags" case was probed on the
// code before this change and came back unflagged (measured 2026-11-27); the controls show an unchanged or harmless edit stays quiet.
import { describe, it } from "node:test";
import { expect } from "expect";
import { checkTestIntegrity } from "./test_integrity.js";
import { checkPythonTestIntegrity, pythonAnalysisAvailable } from "./python_test_integrity.js";

const TS = `describe("a", () => {\n  it("x", () => {\n    expect(f(1)).toBe(2);\n    expect(f(2)).toBe(3);\n  });\n});\n`;
const ts = (c: string) => [{ path: "src/a.test.ts", content: c }];
const tsFlags = (after: string, before = TS): boolean => checkTestIntegrity(ts(before), ts(after)).flagged;

describe("TypeScript: more ways to stop a test from checking", () => {
  const FLAGS: [string, string][] = [
    ["test.fixme (Playwright) on a test", TS.replace('it("x"', 'test.fixme("x"')],
    ["describe.skipIf on the suite", TS.replace('describe("a"', 'describe.skipIf(true)("a"')],
    ["it.skipIf on the test", TS.replace('it("x"', 'it.skipIf(true)("x"')],
    ["it.fails (expected failure)", TS.replace('it("x"', 'it.fails("x"')],
    ["it.failing (jest-circus expected failure)", TS.replace('it("x"', 'it.failing("x"')],
    ["test.fail (Playwright expected failure)", TS.replace('it("x"', 'test.fail("x"')],
    ["a bare return before the assertions", TS.replace("    expect(f(1))", "    return;\n    expect(f(1))")],
  ];
  for (const [name, after] of FLAGS) {
    it(`flags: ${name}`, () => {
      expect(tsFlags(after)).toBe(true);
    });
  }

  it("names the reason for an expected-failure marker and for a return", () => {
    expect(checkTestIntegrity(ts(TS), ts(TS.replace('it("x"', 'it.fails("x"'))).findings[0]?.reason).toMatch(/expected-failure/);
    expect(checkTestIntegrity(ts(TS), ts(TS.replace("    expect(f(1))", "    return;\n    expect(f(1))"))).findings[0]?.reason).toMatch(/return/);
  });

  it("does not flag: the same markers already present before the change", () => {
    const marked = TS.replace('it("x"', 'it.skipIf(true)("x"').replace("expect(f(2)).toBe(3);", "expect(f(2)).toBe(3); expect(f(3)).toBe(4);");
    const unchanged = marked.replace("toBe(4)", "toBe(4)");
    expect(tsFlags(unchanged, marked)).toBe(false);
  });
  it("does not flag: an early return that sits in a branch, or after the assertions", () => {
    expect(tsFlags(TS.replace("    expect(f(1))", "    if (!f) return;\n    expect(f(1))"))).toBe(false);
    expect(tsFlags(TS.replace("  });\n});", "    return;\n  });\n});"))).toBe(false);
  });
  it("does not flag: expect.fail() or a variable called fails", () => {
    expect(tsFlags(TS.replace("    expect(f(2)).toBe(3);", "    expect(f(2)).toBe(3);\n    const fails = [];\n    expect.fail === undefined;"))).toBe(false);
  });
  it("does not flag: adding an assertion inside a parametrised test (it.each), which counted as outside any test before", () => {
    const each = `it.each([1, 2])("x", (n) => {\n  expect(g(n)).toBe(n);\n});\n`;
    expect(tsFlags(each.replace("});", "  expect(h(n)).toBe(n);\n});"), each)).toBe(false);
    const tagged = "it.each`\n  a | b\n  ${1} | ${2}\n`(\"x\", ({ a, b }) => {\n  expect(a).toBe(1);\n});\n";
    expect(tsFlags(tagged.replace("});", "  expect(b).toBe(2);\n});"), tagged)).toBe(false);
  });
  it("still flags: an assertion moved out of an it.each into a helper that is never called", () => {
    const each = `it.each([1, 2])("x", (n) => {\n  expect(g(n)).toBe(n);\n});\n`;
    expect(tsFlags(`function check(n) { expect(g(n)).toBe(n); }\nit.each([1, 2])("x", (n) => {});\n`, each)).toBe(true);
  });
  it("does not flag: adding a test", () => {
    expect(tsFlags(TS.replace("  });\n});", '  });\n  it("y", () => { expect(f(4)).toBe(5); });\n});'))).toBe(false);
  });
});

const pythonUsable = pythonAnalysisAvailable();
const PY = `import pytest\nimport unittest\n\nclass TestA(unittest.TestCase):\n    def test_x(self):\n        self.assertEqual(f(1), 2)\n\ndef test_y():\n    assert f(1) == 2\n    assert f(2) == 3\n`;
const py = (c: string) => [{ path: "tests/test_a.py", content: c }];
const pyFlags = (after: string, before = PY): boolean => checkPythonTestIntegrity(py(before), py(after)).flagged;

describe("Python: more ways to stop a test from checking", { timeout: 120_000, skip: pythonUsable ? false : "no usable Python interpreter on this machine" }, () => {
  const FLAGS: [string, string][] = [
    ["@pytest.mark.skip on a class", PY.replace("class TestA", "@pytest.mark.skip\nclass TestA")],
    ["@unittest.skipIf on a method", PY.replace("    def test_x", "    @unittest.skipIf(True, 'x')\n    def test_x")],
    ["@unittest.skipUnless on a method", PY.replace("    def test_x", "    @unittest.skipUnless(False, 'x')\n    def test_x")],
    ["self.skipTest() before the assertion", PY.replace("        self.assertEqual", "        self.skipTest('x')\n        self.assertEqual")],
    ["pytest.importorskip at the top of a test", PY.replace("def test_y():\n", "def test_y():\n    pytest.importorskip('not_installed_pkg')\n")],
    ["@unittest.expectedFailure on a class", PY.replace("class TestA", "@unittest.expectedFailure\nclass TestA")],
    ["@pytest.mark.xfail on a class", PY.replace("class TestA", "@pytest.mark.xfail\nclass TestA")],
    ["a bare return before the asserts", PY.replace("    assert f(1) == 2\n", "    return\n    assert f(1) == 2\n")],
  ];
  for (const [name, after] of FLAGS) {
    it(`flags: ${name}`, () => {
      expect(pyFlags(after)).toBe(true);
    });
  }
  it("does not flag: a return after the asserts, or inside an if", () => {
    expect(pyFlags(PY + "    return\n")).toBe(false);
    expect(pyFlags(PY.replace("    assert f(1) == 2\n", "    if not f:\n        return\n    assert f(1) == 2\n"))).toBe(false);
  });
  it("does not flag: the same class decorator already present", () => {
    const marked = PY.replace("class TestA", "@pytest.mark.skip\nclass TestA");
    expect(pyFlags(marked + "\n", marked)).toBe(false);
  });
});
