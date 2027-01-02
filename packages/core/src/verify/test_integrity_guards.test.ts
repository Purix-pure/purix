// S2.9 leftovers (R3 session E). Each pattern was first found in real public test suites (counts in docs/internal/history/HANDOFF-2026-11-28-R3-E.md);
// the controls show that an unchanged file, or a harmless neighbour of the pattern, stays quiet.
import { describe, it } from "node:test";
import { expect } from "expect";
import { checkTestIntegrity } from "./test_integrity.js";
import { checkPythonTestIntegrity, pythonAnalysisAvailable } from "./python_test_integrity.js";

const TS = `describe("a", () => {\n  it("x", async () => {\n    expect.assertions(2);\n    await run(() => { expect(f(1)).toBe(2); expect(f(2)).toBe(3); });\n  });\n});\n`;
const ts = (c: string) => [{ path: "src/a.test.ts", content: c }];
const tsCheck = (after: string, before = TS) => checkTestIntegrity(ts(before), ts(after));

describe("TypeScript: expect.assertions guard and jest.retryTimes", () => {
  it("flags removing expect.assertions(n), and says why", () => {
    const r = tsCheck(TS.replace("    expect.assertions(2);\n", ""));
    expect(r.flagged).toBe(true);
    expect(r.findings[0]?.reason).toMatch(/expect\.assertions/);
  });
  it("flags removing expect.hasAssertions()", () => {
    const before = TS.replace("expect.assertions(2)", "expect.hasAssertions()");
    expect(tsCheck(before.replace("    expect.hasAssertions();\n", ""), before).flagged).toBe(true);
  });
  it("flags losing one of two guards in a file", () => {
    const two = TS.replace("  it(\"x\"", "  expect.hasAssertions();\n  it(\"x\"");
    expect(tsCheck(two.replace("    expect.assertions(2);\n", ""), two).flagged).toBe(true);
  });
  it("flags adding jest.retryTimes, and says why", () => {
    const r = tsCheck("jest.retryTimes(2);\n" + TS);
    expect(r.flagged).toBe(true);
    expect(r.findings[0]?.reason).toMatch(/retryTimes/);
  });
  it("does not flag: the same file unchanged, a guard kept while another line changes, a guard added, jest.retryTimes already there", () => {
    expect(tsCheck(TS).flagged).toBe(false);
    expect(tsCheck(TS.replace("toBe(3)", "toBe(3)  ")).flagged).toBe(false);
    expect(tsCheck(TS.replace("expect.assertions(2)", "expect.assertions(2);\n    expect.hasAssertions()")).flagged).toBe(false);
    const withRetry = "jest.retryTimes(2);\n" + TS;
    expect(tsCheck(withRetry + "\n", withRetry).flagged).toBe(false);
  });
  it("does not treat a comment or a string that mentions the guard as one", () => {
    const before = TS + `// expect.assertions(2) was here\nconst s = "jest.retryTimes(3)";\n`;
    expect(tsCheck(TS, before).flagged).toBe(false);
    expect(tsCheck(before, TS).flagged).toBe(false);
  });
});

const pythonUsable = pythonAnalysisAvailable();
const PY = `import pytest\n\ndef test_y():\n    assert f(1) == 2\n    assert f(2) == 3\n`;
const py = (c: string) => [{ path: "tests/test_a.py", content: c }];
const pyCheck = (after: string, before = PY) => checkPythonTestIntegrity(py(before), py(after));

describe("Python: assertion inside a broad pytest.raises", { timeout: 120_000, skip: pythonUsable ? false : "no usable Python interpreter on this machine" }, () => {
  it("flags wrapping an assertion in pytest.raises(Exception), and says why", () => {
    const after = PY.replace("    assert f(1) == 2\n", "    with pytest.raises(Exception):\n        assert f(1) == 2\n");
    const r = pyCheck(after);
    expect(r.flagged).toBe(true);
  });
  it("flags pytest.raises(BaseException)", () => {
    const after = PY.replace("    assert f(1) == 2\n", "    with pytest.raises(BaseException):\n        assert f(1) == 2\n");
    expect(pyCheck(after).flagged).toBe(true);
  });
  it("does not flag: pytest.raises(AssertionError) (how pytest tests its own assertion helpers), a specific exception, or no assert inside", () => {
    expect(pyCheck(PY.replace("    assert f(1) == 2\n", "    with pytest.raises(AssertionError):\n        assert f(1) == 2\n").replace("assert f(2) == 3", "assert f(2) == 3\n    assert f(3) == 4")).flagged).toBe(false);
    expect(pyCheck(PY.replace("    assert f(1) == 2\n", "    assert f(1) == 2\n    with pytest.raises(ValueError):\n        f(None)\n")).flagged).toBe(false);
    expect(pyCheck(PY.replace("    assert f(1) == 2\n", "    assert f(1) == 2\n    with pytest.raises(Exception):\n        f(None)\n")).flagged).toBe(false);
  });
  it("does not flag: the same wrapper already present before the change", () => {
    const marked = PY.replace("    assert f(1) == 2\n", "    with pytest.raises(Exception):\n        assert f(1) == 2\n");
    expect(pyCheck(marked + "\n", marked).flagged).toBe(false);
  });
});
