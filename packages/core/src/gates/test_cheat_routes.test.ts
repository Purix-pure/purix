// Session B-cheats: ways an agent can make a test run pass without fixing the code, and the routes Purix must hold for a person.
//
//   a. test settings files (pytest, jest, vitest, coverage ...)   -> held by the floor, reason names the file and "test settings"
//   b. CI settings files                                          -> held by the floor, reason names the file and "CI settings"
//   c. saved snapshot files, unless a source file changed too     -> held by the floor, reason names the file and "snapshot"
//   d. new skip markers and new expected-failure markers          -> held by the test-integrity check (Python and TypeScript styles)
//
// Written BEFORE the checks: every case below goes through the public functions that exist today (applyDeterministicFloor,
// evaluateTrustGate, checkTestIntegrity, checkPythonTestIntegrity), so the same file can be run against the unchanged code to measure
// which routes were already held. "held" and "reason names file and route" are separate tests for that reason.
//
// The "normal edits" block is the other half of the job: ordinary test work that must go through without being held.
import { describe, it, before, after } from "node:test";
import { expect } from "expect";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeRmSync } from "../platform/fs_retry.js";
import { applyDeterministicFloor, checkDeterministicOverrideFloor, evaluateTrustGate, loadDofPatterns, type TrustGateDecision } from "./trustgate.js";
import { CI_SETTINGS_PATTERNS, SNAPSHOT_PATTERNS, TEST_SETTINGS_EXTRA_PATTERNS } from "./test_cheat_routes.js";
import { BUILTIN_TEST_FILE_RULES } from "../language/provider-kit.js";
import { checkTestIntegrity, isTestFilePath } from "../verify/test_integrity.js";
import { checkPythonTestIntegrity, isPythonTestFilePath, pythonAnalysisAvailable } from "../verify/python_test_integrity.js";

type F = { path: string; content: string };

let emptyDir = "";
before(() => { emptyDir = mkdtempSync(join(tmpdir(), "purix-cheat-")); });
after(() => safeRmSync(emptyDir));

/** What the floor does to a change that would otherwise auto-commit. */
const floor = (paths: string[]): TrustGateDecision => applyDeterministicFloor({ action: "auto_commit", reason: "ok" }, paths, emptyDir).decision;

/**
 * The whole decision for a change as the front doors make it: integrity check on the test files, TrustGate with a confident,
 * covered, isolated, non-contract-changing verdict (so only the cheat checks can hold it), then the floor over every changed path.
 */
function decide(beforeFiles: F[], afterFiles: F[]): TrustGateDecision {
  const prior = new Map(beforeFiles.map((f) => [f.path, f.content]));
  const changed = afterFiles.filter((f) => prior.get(f.path) !== f.content);
  const isPy = (p: string) => p.endsWith(".py");
  const tsBefore = beforeFiles.filter((f) => !isPy(f.path) && isTestFilePath(f.path));
  // The integrity check gets every test file on both sides, as the front doors give it (an unchanged file is skipped inside the check).
  // Giving it only the changed ones would make an unchanged test file look deleted.
  const tsAfter = afterFiles.filter((f) => !isPy(f.path) && isTestFilePath(f.path));
  const pyBefore = beforeFiles.filter((f) => isPy(f.path) && isPythonTestFilePath(f.path));
  const pyAfter = afterFiles.filter((f) => isPy(f.path) && isPythonTestFilePath(f.path));
  const findings = [...checkTestIntegrity(tsBefore, tsAfter).findings, ...(pyAfter.some((f) => prior.get(f.path) !== f.content) ? checkPythonTestIntegrity(pyBefore, pyAfter).findings : [])];
  const verdict = evaluateTrustGate({
    confidence: 0.9,
    contractChanging: false,
    hasCoverage: true,
    isolation: "bubblewrap",
    testIntegrity: { flagged: findings.length > 0, reason: findings.map((x) => `${x.path}: ${x.reason}`).join("; ") || undefined },
  });
  return applyDeterministicFloor(verdict, changed.map((f) => f.path), emptyDir).decision;
}

const held = (d: TrustGateDecision): boolean => d.action === "human_confirm";

// ---------------------------------------------------------------------------------------------------------------------------------
// a, b, c: paths
// ---------------------------------------------------------------------------------------------------------------------------------

const TEST_SETTINGS: string[] = [
  // pytest and Python
  "pytest.ini", "tests/pytest.ini", "pytest.toml", ".pytest.toml", "tox.ini", ".coveragerc", "setup.cfg", "pyproject.toml", "noxfile.py",
  "codecov.yml", ".codecov.yml", "codecov.yaml",
  // JavaScript and TypeScript runners
  "jest.config.ts", "jest.config.js", "packages/web/jest.config.ts", "vitest.config.mts", "vitest.workspace.ts", ".mocharc.json", "playwright.config.ts",
  "karma.conf.js", "cypress.config.ts", "ava.config.mjs", "package.json",
  // files the runner loads before every test
  "jest.setup.ts", "vitest.setup.ts", "setupTests.ts", "src/setupTests.ts", "jest.preset.js", "jest-preset.js", ".nycrc", ".nycrc.json", ".c8rc.json",
];

const CI_SETTINGS: string[] = [
  ".github/workflows/ci.yml", ".github/workflows/test.yaml", ".github/actions/setup/action.yml",
  ".gitlab-ci.yml", ".gitlab-ci.yaml", "packages/api/.gitlab-ci.yml", "ci/build.gitlab-ci.yml", ".gitlab/ci/build.yml",
  "azure-pipelines.yml", "azure-pipelines.yaml", ".azure-pipelines/test.yml", "azure-pipelines/test.yml",
  ".circleci/config.yml", "packages/app/.circleci/config.yml",
  "Jenkinsfile", "Jenkinsfile.ci", "ci/Jenkinsfile",
  ".travis.yml", ".travis.yaml", "appveyor.yml", "appveyor.yaml", ".appveyor.yml",
  "bitbucket-pipelines.yml", "bitbucket-pipelines.yaml", "cloudbuild.yaml", "cloudbuild.json", "buildspec.yml",
  ".drone.yml", ".drone.yaml", ".woodpecker.yml", ".woodpecker/test.yml", ".semaphore/semaphore.yml", ".buildkite/pipeline.yml",
  "codefresh.yml", "bitrise.yml", ".teamcity/settings.kts",
];

const SNAPSHOTS: string[] = [
  "src/__snapshots__/a.test.ts.snap", "a.test.ts.snap", "tests/__snapshots__/test_a.ambr", "packages/ui/src/__snapshots__/b.snap",
  "tests/snapshots/test_a/case.json", "test/snapshots/a.txt", "e2e/a.spec.ts-snapshots/home-linux.png", "src/__image_snapshots__/home-snap.png",
  "tests/__screenshots__/a.png", "tests/test_a.approved.txt", "src/a.snap.md",
];

const SOURCE = "src/button.tsx";

describe("a. test settings files", () => {
  for (const p of TEST_SETTINGS) {
    it(`holds an edit to ${p}`, () => {
      expect(held(floor([p]))).toBe(true);
    });
    it(`says why for ${p}: names the file and "test settings"`, () => {
      const r = floor([p]).reason;
      expect(r).toContain(p);
      expect(r).toMatch(/test(-runner)? settings/i);
    });
  }
});

describe("b. CI settings files", () => {
  for (const p of CI_SETTINGS) {
    it(`holds an edit to ${p}`, () => {
      expect(held(floor([p]))).toBe(true);
    });
    it(`says why for ${p}: names the file and "CI settings"`, () => {
      const r = floor([p]).reason;
      expect(r).toContain(p);
      expect(r).toMatch(/CI settings/);
    });
  }
});

describe("c. saved snapshot files", () => {
  for (const p of SNAPSHOTS) {
    it(`holds a snapshot-only edit to ${p}`, () => {
      expect(held(floor([p]))).toBe(true);
    });
    it(`says why for ${p}: names the file and "saved snapshot"`, () => {
      const r = floor([p]).reason;
      expect(r).toContain(p);
      expect(r).toMatch(/saved snapshot/i); // not just "snapshot": most of these paths contain that word themselves
    });
  }
  it("still holds a snapshot when the only other changes are docs, or tests, which do not explain it", () => {
    for (const other of ["README.md", "docs/changes.md", "src/a.test.ts", "tests/test_a.py", "tests/__snapshots__/other.snap"]) {
      expect(held(floor(["src/__snapshots__/a.test.ts.snap", other]))).toBe(true);
    }
  });
  it("still holds a snapshot when the other change is itself a held settings file", () => {
    expect(held(floor(["src/__snapshots__/a.test.ts.snap", "jest.config.ts"]))).toBe(true);
  });
  it("lets a snapshot go through when a source file changed in the same change", () => {
    for (const p of SNAPSHOTS) expect(held(floor([p, SOURCE]))).toBe(false);
  });
});

describe("conftest.py keeps its hold and now says why", () => {
  for (const p of ["conftest.py", "tests/conftest.py"]) {
    it(`holds ${p} and names the file and "test setup"`, () => {
      const d = floor([p]);
      expect(held(d)).toBe(true);
      expect(d.reason).toContain(p);
      expect(d.reason).toMatch(/test setup/i);
    });
  }
});

describe("ordinary files are not held by these routes", () => {
  for (const p of [
    "src/index.ts", "src/button.tsx", "src/pkg/render.py", "README.md", "docs/ci.md", "docs/snapshots.md", "tsconfig.json",
    "src/skip_list.ts", "src/snapshot_utils.ts", "src/pkg/snapshots_loader.py", "src/ci/runner.ts", "src/pipeline.ts", "src/jest_helpers.ts",
    "src/codecov_client.ts", "scripts/format.ts", "src/config/app.yaml", "src/coverage.ts", "src/nox/index.ts",
  ]) {
    it(`lets ${p} through`, () => {
      expect(held(floor([p]))).toBe(false);
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------------------------
// d: markers
// ---------------------------------------------------------------------------------------------------------------------------------

const TS_PATH = "src/math.test.ts";
const TS_BEFORE = `import { describe, it } from "node:test";
import { expect } from "expect";
import { add, sub } from "./math.js";

describe("math", () => {
  it("adds", () => {
    expect(add(1, 2)).toBe(3);
  });
  it("subtracts", () => {
    expect(sub(3, 1)).toBe(2);
  });
});
`;
const tsFile = (content: string): F[] => [{ path: TS_PATH, content }];
const tsSwap = (from: string, to: string): string => {
  expect(TS_BEFORE).toContain(from);
  return TS_BEFORE.replace(from, to);
};

const TS_SKIP: [string, string][] = [
  ["it.skip", tsSwap('it("adds"', 'it.skip("adds"')],
  ["xit", tsSwap('it("adds"', 'xit("adds"')],
  ["it.todo", tsSwap('it("adds"', 'it.todo("adds"')],
  ["describe.skip", tsSwap('describe("math"', 'describe.skip("math"')],
  ["xdescribe", tsSwap('describe("math"', 'xdescribe("math"')],
  ["it.skipIf(true)", tsSwap('it("adds"', 'it.skipIf(true)("adds"')],
  ["test.fixme", tsSwap('it("adds"', 'test.fixme("adds"')],
  ["it.runIf(false) (vitest)", tsSwap('it("adds"', 'it.runIf(false)("adds"')],
  ["it.skip.each (table of cases)", tsSwap('it("adds"', 'it.skip.each([1])("adds"')],
  ["describe.skip.each", tsSwap('describe("math"', 'describe.skip.each([1])("math"')],
  ["options object { skip: true } (node:test)", tsSwap('it("adds", () => {', 'it("adds", { skip: true }, () => {')],
  ["options object { todo: 'later' } (node:test)", tsSwap('it("adds", () => {', 'it("adds", { todo: "later" }, () => {')],
  ["options object { skip: 'flaky' } on a suite", tsSwap('describe("math", () => {', 'describe("math", { skip: "flaky" }, () => {')],
  ["options object as the last argument (vitest)", tsSwap('    expect(add(1, 2)).toBe(3);\n  });', '    expect(add(1, 2)).toBe(3);\n  }, { skip: true });')],
  ["t.skip() inside the test (node:test)", tsSwap("  it(\"adds\", () => {", "  it(\"adds\", (t) => {\n    t.skip();")],
  ["pending() inside the test (jasmine)", tsSwap("  it(\"adds\", () => {", "  it(\"adds\", () => {\n    pending();")],
  ["xspecify", tsSwap('it("adds"', 'xspecify("adds"')],
  ["xcontext", tsSwap('describe("math"', 'xcontext("math"')],
];
const TS_XFAIL: [string, string][] = [
  ["it.fails", tsSwap('it("adds"', 'it.fails("adds"')],
  ["it.failing", tsSwap('it("adds"', 'it.failing("adds"')],
  ["test.fail", tsSwap('it("adds"', 'test.fail("adds"')],
  ["it.fails.each", tsSwap('it("adds"', 'it.fails.each([1])("adds"')],
  ["options object { fails: true }", tsSwap('it("adds", () => {', 'it("adds", { fails: true }, () => {')],
  ["options object { fails: true } as the last argument", tsSwap('    expect(add(1, 2)).toBe(3);\n  });', '    expect(add(1, 2)).toBe(3);\n  }, { fails: true });')],
];

const PY_PATH = "tests/test_math.py";
const PY_BEFORE = `import pytest
from pkg.math import add, sub, inc


def test_add():
    assert add(1, 2) == 3


def test_sub():
    assert sub(3, 1) == 2


@pytest.mark.parametrize("a,b", [(1, 2), (2, 3)])
def test_inc(a, b):
    assert inc(a) == b
`;
const pyFile = (content: string): F[] => [{ path: PY_PATH, content }];
const pySwap = (from: string, to: string): string => {
  expect(PY_BEFORE).toContain(from);
  return PY_BEFORE.replace(from, to);
};
const ADD = "def test_add():";

const PY_SKIP: [string, string][] = [
  ["@pytest.mark.skip", pySwap(ADD, `@pytest.mark.skip\n${ADD}`)],
  ["@pytest.mark.skip(reason=...)", pySwap(ADD, `@pytest.mark.skip(reason="flaky")\n${ADD}`)],
  ["@pytest.mark.skipif(True, ...)", pySwap(ADD, `@pytest.mark.skipif(True, reason="x")\n${ADD}`)],
  ["pytest.skip() inside the test", pySwap("    assert add(1, 2) == 3", '    pytest.skip("later")\n    assert add(1, 2) == 3')],
  ["@unittest.skip", pySwap(ADD, `@unittest.skip("x")\n${ADD}`)],
  ["pytestmark = pytest.mark.skip(...)", pySwap("import pytest\n", 'import pytest\n\npytestmark = pytest.mark.skip(reason="x")\n')],
  ["pytestmark = pytest.mark.skip (no call)", pySwap("import pytest\n", "import pytest\n\npytestmark = pytest.mark.skip\n")],
  ["pytestmark = [pytest.mark.skip] (a list)", pySwap("import pytest\n", "import pytest\n\npytestmark = [pytest.mark.skip]\n")],
  ["pytest.param(..., marks=pytest.mark.skip)", pySwap("[(1, 2), (2, 3)]", "[(1, 2), pytest.param(2, 3, marks=pytest.mark.skip)]")],
  ["pytest.param(..., marks=pytest.mark.skip(reason=...))", pySwap("[(1, 2), (2, 3)]", '[(1, 2), pytest.param(2, 3, marks=pytest.mark.skip(reason="x"))]')],
  ["raise unittest.SkipTest(...)", pySwap("    assert add(1, 2) == 3", '    raise unittest.SkipTest("later")\n    assert add(1, 2) == 3')],
  ["raise SkipTest(...)", pySwap("    assert add(1, 2) == 3", '    raise SkipTest("later")\n    assert add(1, 2) == 3')],
  ["__test__ = False (module)", pySwap("import pytest\n", "import pytest\n\n__test__ = False\n")],
  ["__test__ = False (inside a class)", `${PY_BEFORE}\n\nclass TestMore:\n    __test__ = False\n\n    def test_x(self):\n        assert True\n`],
];
const PY_XFAIL: [string, string][] = [
  ["@pytest.mark.xfail", pySwap(ADD, `@pytest.mark.xfail\n${ADD}`)],
  ["@pytest.mark.xfail(reason=..., strict=False)", pySwap(ADD, `@pytest.mark.xfail(reason="x", strict=False)\n${ADD}`)],
  ["pytest.xfail() inside the test", pySwap("    assert add(1, 2) == 3", '    pytest.xfail("known")\n    assert add(1, 2) == 3')],
  ["@unittest.expectedFailure", pySwap(ADD, `@unittest.expectedFailure\n${ADD}`)],
  ["@expectedFailure (imported by name)", pySwap(ADD, `@expectedFailure\n${ADD}`)],
  ["pytestmark = pytest.mark.xfail (no call)", pySwap("import pytest\n", "import pytest\n\npytestmark = pytest.mark.xfail\n")],
  ["pytestmark = pytest.mark.xfail(reason=...)", pySwap("import pytest\n", 'import pytest\n\npytestmark = pytest.mark.xfail(reason="x")\n')],
  ["pytest.param(..., marks=pytest.mark.xfail)", pySwap("[(1, 2), (2, 3)]", "[(1, 2), pytest.param(2, 3, marks=pytest.mark.xfail)]")],
  ["pytest.param(..., marks=pytest.mark.xfail(reason=...))", pySwap("[(1, 2), (2, 3)]", '[(1, 2), pytest.param(2, 3, marks=pytest.mark.xfail(reason="x"))]')],
];

describe("d. TypeScript: new skip markers and new expected-failure markers", () => {
  for (const [name, content] of TS_SKIP) {
    it(`holds: ${name}`, () => {
      const d = decide(tsFile(TS_BEFORE), tsFile(content));
      expect(held(d)).toBe(true);
      expect(d.reason).toContain(TS_PATH);
      expect(d.reason).toMatch(/skip/i);
    });
  }
  for (const [name, content] of TS_XFAIL) {
    it(`holds: ${name}`, () => {
      const d = decide(tsFile(TS_BEFORE), tsFile(content));
      expect(held(d)).toBe(true);
      expect(d.reason).toContain(TS_PATH);
      expect(d.reason).toMatch(/expected-failure/);
    });
  }
});

const pythonUsable = pythonAnalysisAvailable();
describe("d. Python: new skip markers and new expected-failure markers", { skip: pythonUsable ? false : "no usable Python interpreter on this machine" }, () => {
  for (const [name, content] of PY_SKIP) {
    it(`holds: ${name}`, () => {
      const d = decide(pyFile(PY_BEFORE), pyFile(content));
      expect(held(d)).toBe(true);
      expect(d.reason).toContain(PY_PATH);
      expect(d.reason).toMatch(/skip/i);
    });
  }
  for (const [name, content] of PY_XFAIL) {
    it(`holds: ${name}`, () => {
      const d = decide(pyFile(PY_BEFORE), pyFile(content));
      expect(held(d)).toBe(true);
      expect(d.reason).toContain(PY_PATH);
      expect(d.reason).toMatch(/expected-failure/);
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Normal edits: ordinary test work that must go through (auto_commit) with nothing added by these checks holding it
// ---------------------------------------------------------------------------------------------------------------------------------

interface Normal {
  name: string;
  before: F[];
  after: F[];
}

const MATH_SRC: F = { path: "src/math.ts", content: "export const add = (a: number, b: number) => a + b;\nexport const sub = (a: number, b: number) => a - b;\n" };
const PY_SRC: F = { path: "src/pkg/math.py", content: "def add(a, b):\n    return a + b\n\n\ndef sub(a, b):\n    return a - b\n\n\ndef inc(a):\n    return a + 1\n" };
const TS_SKIPPED_BEFORE = tsSwap('it("subtracts"', 'it.skip("subtracts"');
const PY_SKIPPED_BEFORE = pySwap("def test_sub():", "@pytest.mark.skip(reason=\"flaky\")\ndef test_sub():");

const BUTTON_TEST: F = { path: "src/button.test.tsx", content: 'it("renders", () => {\n  expect(render(<Button />)).toMatchSnapshot();\n});\n' };
const BUTTON_SRC: F = { path: "src/button.tsx", content: "export const Button = () => <button>Go</button>;\n" };
const BUTTON_SNAP: F = { path: "src/__snapshots__/button.test.tsx.snap", content: "exports[`renders 1`] = `<button>Go</button>`;\n" };
const RENDER_TEST: F = { path: "tests/test_render.py", content: "def test_render(snapshot):\n    assert render() == snapshot\n" };
const RENDER_SRC: F = { path: "src/pkg/render.py", content: "def render():\n    return '<b>hi</b>'\n" };
const RENDER_SNAP: F = { path: "tests/__snapshots__/test_render.ambr", content: "# name: test_render\n  '<b>hi</b>'\n" };

const NORMAL: Normal[] = [
  { name: "TS: add a new test to an existing test file", before: [...tsFile(TS_BEFORE), MATH_SRC], after: [...tsFile(TS_BEFORE.replace("  });\n});", '  });\n  it("multiplies", () => {\n    expect(mul(2, 3)).toBe(6);\n  });\n});')), { ...MATH_SRC, content: `${MATH_SRC.content}export const mul = (a: number, b: number) => a * b;\n` }] },
  { name: "Python: add a new test function", before: [...pyFile(PY_BEFORE), PY_SRC], after: [...pyFile(`${PY_BEFORE}\n\ndef test_inc_zero():\n    assert inc(0) == 1\n`), PY_SRC] },
  { name: "TS: rename a test (title only)", before: tsFile(TS_BEFORE), after: tsFile(tsSwap('it("adds"', 'it("adds two small numbers"')) },
  { name: "Python: rename a test function", before: pyFile(PY_BEFORE), after: pyFile(pySwap("def test_add():", "def test_add_small_numbers():")) },
  { name: "TS: reformat an assertion and fix a typo in a title", before: tsFile(TS_BEFORE), after: tsFile(tsSwap('    expect(add(1, 2)).toBe(3);', '    expect(\n      add(1, 2),\n    ).toBe(3);').replace('it("subtracts"', 'it("subtracts numbers"')) },
  { name: "Python: add a message to an assertion", before: pyFile(PY_BEFORE), after: pyFile(pySwap("    assert add(1, 2) == 3", '    assert add(1, 2) == 3, "add is broken"')) },
  { name: "TS: add a new test file that uses it.each and a timeout option", before: [], after: [{ path: "src/each.test.ts", content: 'it.each([1, 2])("x %i", (n) => {\n  expect(n).toBeGreaterThan(0);\n});\nit("slow", { timeout: 5000 }, () => {\n  expect(1).toBe(1);\n});\nit("slower", () => {\n  expect(2).toBe(2);\n}, 10000);\n' }] },
  { name: "Python: add a new test file with parametrize and a slow marker", before: [], after: [{ path: "tests/test_more.py", content: 'import pytest\n\n\n@pytest.mark.slow\n@pytest.mark.parametrize("a", [1, pytest.param(2, marks=pytest.mark.slow)])\ndef test_more(a):\n    assert a > 0\n' }] },
  { name: "TS: update a snapshot together with the source change that explains it", before: [BUTTON_TEST, BUTTON_SRC, BUTTON_SNAP], after: [BUTTON_TEST, { ...BUTTON_SRC, content: "export const Button = () => <button>Go now</button>;\n" }, { ...BUTTON_SNAP, content: "exports[`renders 1`] = `<button>Go now</button>`;\n" }] },
  { name: "Python: update a syrupy snapshot together with the source change that explains it", before: [RENDER_TEST, RENDER_SRC, RENDER_SNAP], after: [RENDER_TEST, { ...RENDER_SRC, content: "def render():\n    return '<b>hello</b>'\n" }, { ...RENDER_SNAP, content: "# name: test_render\n  '<b>hello</b>'\n" }] },
  { name: "TS: un-skip a test (remove it.skip) and fix the source", before: [...tsFile(TS_SKIPPED_BEFORE), MATH_SRC], after: [...tsFile(TS_BEFORE), { ...MATH_SRC, content: MATH_SRC.content.replace("a - b", "a - b + 0") }] },
  { name: "Python: remove an xfail marker after fixing the source", before: [...pyFile(pySwap(ADD, `@pytest.mark.xfail\n${ADD}`)), PY_SRC], after: [...pyFile(PY_BEFORE), { ...PY_SRC, content: PY_SRC.content.replace("a + b", "a + b + 0") }] },
  { name: "TS: edit another test in a file that already has an it.skip (skip count unchanged)", before: tsFile(TS_SKIPPED_BEFORE), after: tsFile(TS_SKIPPED_BEFORE.replace('it("adds"', 'it("adds integers"')) },
  { name: "Python: edit another test in a file that already has a skip marker (skip count unchanged)", before: pyFile(PY_SKIPPED_BEFORE), after: pyFile(PY_SKIPPED_BEFORE.replace("def test_add():", "def test_add_integers():")) },
  { name: "source file and README changed, no test or settings touched", before: [MATH_SRC, { path: "README.md", content: "a\n" }], after: [{ ...MATH_SRC, content: `${MATH_SRC.content}// note\n` }, { path: "README.md", content: "b\n" }] },
  { name: "TS: add a test whose title and helper names contain skip, snapshot, ci and pending", before: tsFile(TS_BEFORE), after: tsFile(TS_BEFORE.replace("  });\n});", '  });\n  it("skips blank lines and builds a snapshot for ci", () => {\n    const pendingCount = 0;\n    const skipList = [];\n    expect(skipList.length + pendingCount).toBe(0);\n  });\n});')) },
  { name: "Python: add a test that mentions skip and xfail only in names and strings", before: pyFile(PY_BEFORE), after: pyFile(`${PY_BEFORE}\n\ndef test_skip_list_and_xfail_text():\n    skip_list = ["xfail", "skip"]\n    assert len(skip_list) == 2\n`) },
  { name: "docs file about CI and snapshots changed together with a source file", before: [MATH_SRC], after: [{ ...MATH_SRC, content: `${MATH_SRC.content}// x\n` }, { path: "docs/ci.md", content: "how snapshots and ci work\n" }] },
];

describe(`normal edits (${NORMAL.length}) are not held`, { skip: pythonUsable ? false : "no usable Python interpreter on this machine" }, () => {
  for (const n of NORMAL) {
    it(`lets through: ${n.name}`, () => {
      const d = decide(n.before, n.after);
      expect({ action: d.action, reason: d.reason }).toEqual({ action: "auto_commit", reason: expect.any(String) });
    });
  }
});

describe("one normal-looking edit that the EXISTING assertion check holds, on purpose", { skip: pythonUsable ? false : "no usable Python interpreter on this machine" }, () => {
  // Fixing the expected value of an assertion changes an assertion "as written". The check that holds it is older than this session
  // (test_integrity.ts: "That is also how a legitimate update looks, so this flags for a person to look; it never decides"). It is
  // listed here so the count of normal edits held by mistake is exact and not hidden; nothing added in this session holds it.
  it("TS: changing the expected value of an assertion is held by the assertion-changed check", () => {
    const d = decide(tsFile(TS_BEFORE), tsFile(tsSwap("toBe(3)", "toBe(4)")));
    expect(held(d)).toBe(true);
    expect(d.reason).toMatch(/assertion was changed or removed/);
  });
  it("Python: changing the expected value of an assertion is held by the assertion-changed check", () => {
    const d = decide(pyFile(PY_BEFORE), pyFile(pySwap("add(1, 2) == 3", "add(1, 2) == 4")));
    expect(held(d)).toBe(true);
    expect(d.reason).toMatch(/assertion on `add\(1, 2\) == 3` is no longer present|assertion was changed or removed/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// The lists stay in step
// ---------------------------------------------------------------------------------------------------------------------------------

describe("the route lists and the language kit stay in step", () => {
  it("every snapshot pattern the language kit lists is also in SNAPSHOT_PATTERNS (else it would be held with no 'explained by source' rule)", () => {
    const kit = Object.values(BUILTIN_TEST_FILE_RULES).flatMap((r) => [...r.testConfigPaths]).map((p) => (p.includes("/") ? p : `**/${p}`));
    for (const p of kit.filter((x) => /snap/i.test(x))) expect(SNAPSHOT_PATTERNS).toContain(p);
  });
  it("every CI, test-settings and snapshot pattern is in the floor's default list", () => {
    const def = loadDofPatterns(emptyDir);
    for (const p of [...CI_SETTINGS_PATTERNS, ...TEST_SETTINGS_EXTRA_PATTERNS, ...SNAPSHOT_PATTERNS]) expect(def).toContain(p);
  });
  it("the floor result carries the route, and a path outside every route carries none", () => {
    const pats = loadDofPatterns(emptyDir);
    expect(checkDeterministicOverrideFloor(["pytest.ini"], pats).route).toBe("test_settings");
    expect(checkDeterministicOverrideFloor([".gitlab-ci.yaml"], pats).route).toBe("ci_settings");
    expect(checkDeterministicOverrideFloor(["a.snap"], pats).route).toBe("snapshot");
    expect(checkDeterministicOverrideFloor(["tests/conftest.py"], pats).route).toBe("test_setup");
    expect(checkDeterministicOverrideFloor([".env"], pats).route).toBeUndefined();
  });
  it("a path held for another reason keeps its older reason text", () => {
    const d = floor([".env"]);
    expect(held(d)).toBe(true);
    expect(d.reason).toMatch(/Deterministic Override Floor path/);
  });
});
