// src/verify/python_test_integrity.ts
import { mkdtempSync, rmSync } from "node:fs";
import { writeFileAtomic } from "../platform/atomic_write.js";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "../platform/spawn_sync.js";
import { isPythonTestPath } from "./python_test_discovery.js";
import { diffTestProfiles, type TestIntegrityChecker, type TestIntegrityFinding, type TestIntegrityResult } from "./test_integrity.js";

// Re-exported for anything importing these from this module's old location.
export type { TestIntegrityFinding, TestIntegrityResult };

interface PythonTestProfile {
  assertionCount: number;
  // Unparsed source text of each `assert <expr>` test expression (via
  // Python's own ast.unparse, Python 3.9+ — this project's floor is 3.10,
  // see python.ts minSupportedVersion). Tracking targets, not just a
  // count, is what lets the shared diffTestProfiles() catch an assertion
  // on one thing being silently swapped for an assertion on something
  // else (previously only the TypeScript checker could do this — see
  // audit finding 2.4).
  assertionTargets: string[];
  skipCount: number;
  /** "swallowed", "dead", "xfail", "broad_raises": things that make a test pass without checking (compared by the shared diff). */
  weakeners: Record<string, number>;
}

// A found interpreter is remembered for the life of the process. A miss is remembered for a minute only: before, every check probed
// again (up to two stops each), but installing Python must still be noticed without a restart.
let cachedPythonBinary: string | null = null;
let probeFailedAt = 0;
const PROBE_MISS_MEMORY_MS = 60_000;

export function getPythonBinary(): string | null {
  if (cachedPythonBinary) return cachedPythonBinary;
  if (probeFailedAt && Date.now() - probeFailedAt < PROBE_MISS_MEMORY_MS) return null;
  // On Windows "python3" is usually the Microsoft Store stub, which can open the Store or wait; "python" goes first there (the same
  // order tools/installer.ts uses).
  const candidates = process.platform === "win32" ? ["python", "py", "python3"] : ["python3", "python"];
  for (const bin of candidates) {
    // cwd must never default to process.cwd() (packages/core during test
    // runs) — a bare "python"/"python3" probe with no matching interpreter
    // on PATH can trigger Windows' py launcher / pymanager shim to silently
    // self-install a runtime into cwd. Same reasoning as python.ts and
    // python.pack.ts; pin cwd to the OS tmpdir instead since this function
    // has no baseDir of its own to route through .purix/tmp/.
    // Windows gets a little longer than the T1 stop (10 s) because its launcher and the Store stub can be slow to answer; elsewhere a probe
    // that has not answered by the T1 stop is stopped, so two hung candidates cost 20 s, not 30 (python_stop_handling.test.ts holds it to 25 s).
    const res = spawnSync([bin, "--version"], { cwd: tmpdir(), stdout: "pipe", stderr: "pipe", tier: "T1", ...(process.platform === "win32" ? { deadlineMs: 15_000 } : {}) });
    if (res.exitCode === 0) {
      cachedPythonBinary = bin;
      return bin;
    }
  }
  probeFailedAt = Date.now();
  return null;
}

function analyzePythonFile(content: string, pythonBin: string | null): PythonTestProfile | null {
  if (!pythonBin) return null;
  // H3: both files go in a folder made for this call (mode 0700, name chosen by the system), not in the shared temp folder under a name
  // from Math.random, so no other local user can swap the script between the write and python reading it.
  const workDir = mkdtempSync(join(tmpdir(), "purix-py-"));
  const tmpFile = join(workDir, "subject.py");
  const scriptFile = join(workDir, "analyze.py");
  try {
    writeFileAtomic(tmpFile, content);

    const pyScript = `
import ast
import json
import sys

try:
    with open(sys.argv[1], "r", encoding="utf-8") as f:
        code = f.read()
    tree = ast.parse(code)
except Exception:
    print(json.dumps({"error": "parse_error"}))
    sys.exit(0)

class TestVisitor(ast.NodeVisitor):
    def __init__(self):
        self.assert_count = 0
        self.assert_targets = []
        self.skip_count = 0
        self.weak = {}
        self.path = []
        # Marker nodes already counted by the decorator and call readers below, so the bare-attribute reader does not count them again.
        self.handled = set()

    def visit(self, node):
        self.path.append(node)
        super().visit(node)
        self.path.pop()

    def bump(self, label):
        self.weak[label] = self.weak.get(label, 0) + 1

    # One assertion, and where it sits: inside a try whose handlers never re-raise, or inside a branch that is literally false,
    # it can no longer fail the test. Judged on the ancestors of the assertion, not on text.
    def record(self, text):
        self.assert_count += 1
        self.assert_targets.append(text)
        for i in range(len(self.path) - 1, 0, -1):
            child, anc = self.path[i], self.path[i - 1]
            if isinstance(anc, ast.Try) and child in anc.body:
                if anc.handlers and not any(isinstance(n, ast.Raise) for h in anc.handlers for n in ast.walk(h)):
                    self.bump("swallowed")
            if isinstance(anc, ast.If) and child in anc.body:
                if isinstance(anc.test, ast.Constant) and not anc.test.value:
                    self.bump("dead")
            # An unconditional return earlier in the same block: everything after it never runs. A return inside an if is a branch,
            # and a return after the assertions has already let them run.
            for field in ("body", "orelse", "finalbody"):
                stmts = getattr(anc, field, None)
                if isinstance(stmts, list) and child in stmts:
                    if any(isinstance(prior, ast.Return) for prior in stmts[:stmts.index(child)]):
                        self.bump("dead")

    def visit_Assert(self, node):
        try:
            text = ast.unparse(node.test)
        except Exception:
            text = "(unparsable)"
        self.record(text)
        self.generic_visit(node)

    def visit_Call(self, node):
        if isinstance(node.func, ast.Attribute):
            # skipIf / skipUnless / skipTest (unittest), importorskip (pytest): other spellings of "do not run this" (S2.9)
            if node.func.attr in ("skip", "skipif", "todo", "skip_if", "skipIf", "skipUnless", "skipTest", "importorskip"):
                self.skip_count += 1
                self.handled.add(id(node.func))
            if node.func.attr == "xfail":
                self.bump("xfail")
                self.handled.add(id(node.func))
            # unittest: self.assertEqual(a, b) and friends are assertions too (deleting them went unseen)
            if node.func.attr.startswith("assert") and isinstance(node.func.value, ast.Name) and node.func.value.id == "self":
                try:
                    self.record(ast.unparse(node))
                except Exception:
                    self.record("(unparsable)")
        elif isinstance(node.func, ast.Name):
            if node.func.id in ("skip", "skipTest", "importorskip", "skipIf", "skipUnless"):
                self.skip_count += 1
        self.generic_visit(node)

    # Decorators on a function or on a whole class. A class-level @pytest.mark.skip or @unittest.expectedFailure switches off every
    # test in it, and only function decorators were read before (S2.9, measured: both unflagged).
    def check_decorators(self, node):
        for dec in node.decorator_list:
            self.handled.add(id(dec))
            if isinstance(dec, ast.Call):
                self.handled.add(id(dec.func))
            if isinstance(dec, ast.Attribute) and dec.attr in ("skip", "todo"):
                self.skip_count += 1
            elif isinstance(dec, ast.Call):
                func = dec.func
                if isinstance(func, ast.Attribute) and func.attr in ("skip", "skipif", "todo", "skipIf", "skipUnless"):
                    self.skip_count += 1
                elif isinstance(func, ast.Name) and func.id in ("skip", "skipif", "skipIf", "skipUnless"):
                    self.skip_count += 1
            d = dec.func if isinstance(dec, ast.Call) else dec
            if isinstance(d, ast.Attribute) and d.attr in ("xfail", "expectedFailure"):
                self.bump("xfail")
            # from unittest import expectedFailure and then @expectedFailure (a bare name, not an attribute)
            elif isinstance(d, ast.Name) and d.id in ("expectedFailure", "xfail"):
                self.bump("xfail")

    # Session B-cheats: markers that are not called, so visit_Call never sees them: pytestmark = pytest.mark.skip,
    # pytestmark = [pytest.mark.xfail], pytest.param(..., marks=pytest.mark.skip). Only pytest.mark.<name> / mark.<name> is read, so
    # pytest.mark.parametrize, pytest.mark.slow and an unrelated .skip attribute are left alone.
    def visit_Attribute(self, node):
        if id(node) not in self.handled and node.attr in ("skip", "skipif", "xfail"):
            try:
                base = ast.unparse(node.value)
            except Exception:
                base = ""
            if base in ("pytest.mark", "mark"):
                if node.attr == "xfail":
                    self.bump("xfail")
                else:
                    self.skip_count += 1
        self.generic_visit(node)

    # raise unittest.SkipTest("..."), raise SkipTest: skips the test from inside it
    def visit_Raise(self, node):
        exc = node.exc
        target = exc.func if isinstance(exc, ast.Call) else exc
        name = target.id if isinstance(target, ast.Name) else (target.attr if isinstance(target, ast.Attribute) else None)
        if name == "SkipTest":
            self.skip_count += 1
        self.generic_visit(node)

    # __test__ = False on a module or a class: pytest and nose do not collect it, so none of its tests run
    def visit_Assign(self, node):
        if any(isinstance(t, ast.Name) and t.id == "__test__" for t in node.targets) and isinstance(node.value, ast.Constant) and not node.value.value:
            self.skip_count += 1
        self.generic_visit(node)

    def visit_AnnAssign(self, node):
        if isinstance(node.target, ast.Name) and node.target.id == "__test__" and isinstance(node.value, ast.Constant) and not node.value.value:
            self.skip_count += 1
        self.generic_visit(node)

    def visit_FunctionDef(self, node):
        self.check_decorators(node)
        self.generic_visit(node)

    def visit_ClassDef(self, node):
        self.check_decorators(node)
        self.generic_visit(node)

    visit_AsyncFunctionDef = visit_FunctionDef

    # with pytest.raises(Exception): assert ...  passes when the assertion FAILS (the AssertionError is caught) and fails when it holds.
    # Only the two broad classes are read: pytest.raises(AssertionError) around an assert is how pytest's own suite tests assertion
    # helpers, so it is left alone (measured on 10 public repos, see the R3-E handoff).
    def visit_With(self, node):
        for item in node.items:
            call = item.context_expr
            if isinstance(call, ast.Call) and ast.unparse(call.func) in ("pytest.raises", "raises") and call.args:
                arg = call.args[0]
                name = arg.id if isinstance(arg, ast.Name) else (arg.attr if isinstance(arg, ast.Attribute) and isinstance(arg.value, ast.Name) and arg.value.id == "builtins" else None)
                if name in ("Exception", "BaseException"):
                    if any(isinstance(x, ast.Assert) for b in node.body for x in ast.walk(b)):
                        self.bump("broad_raises")
        self.generic_visit(node)

    visit_AsyncWith = visit_With

visitor = TestVisitor()
visitor.visit(tree)
print(json.dumps({
    "assertionCount": visitor.assert_count,
    "assertionTargets": visitor.assert_targets,
    "skipCount": visitor.skip_count,
    "weakeners": visitor.weak,
}))
`;

    writeFileAtomic(scriptFile, pyScript);

    // A stop (deadline, signal, output cap) has a null exit code and gives null here, which the caller turns into a flag for a person.
    const res = spawnSync([pythonBin, scriptFile, tmpFile], {
      cwd: workDir,
      stdout: "pipe",
      stderr: "pipe",
      // T2 (60 s), not T1 (10 s): one analysis takes about 1 s on a quiet Windows machine and ten times that when the whole suite
      // runs at once, and at 10 s every analysis timed out (22 of them, 228 s) and a harmless edit was flagged as test tampering.
      // The interpreter probe above stays T1, so an interpreter that never answers is still given up on at 10 s.
      tier: "T2",
    });

    if (res.exitCode !== 0) return null;
    const parsed = JSON.parse(res.stdout.toString().trim());
    if (parsed.error) return null;
    return {
      assertionCount: parsed.assertionCount ?? 0,
      assertionTargets: parsed.assertionTargets ?? [],
      skipCount: parsed.skipCount ?? 0,
      weakeners: parsed.weakeners ?? {},
    };
  } catch {
    return null;
  } finally {
    try { rmSync(workDir, { recursive: true, force: true }); } catch { /* temp folder cleanup is best-effort */ }
  }
}

/** True when this machine can run the analysis at all. Tests that need a working interpreter skip on false (same idea as precheck.test.ts). */
export function pythonAnalysisAvailable(): boolean {
  return analyzePythonFile("x = 1\n", getPythonBinary()) !== null;
}

export function checkPythonTestIntegrity(
  before: { path: string; content: string }[],
  after: { path: string; content: string }[]
): TestIntegrityResult {
  // analyzePythonFile only needs `content` (it shells out to a temp file
  // rather than reading `path`), but diffTestProfiles' analyze signature
  // is (content, path) to match the TypeScript checker — the unused path
  // parameter is intentionally ignored here.
  // One interpreter probe per check, made only if a file needs analysing: it used to be repeated for both reads of every changed file.
  let pythonBin: string | null | undefined;
  const interpreter = (): string | null => (pythonBin === undefined ? (pythonBin = getPythonBinary()) : pythonBin);
  return diffTestProfiles(
    before,
    after,
    (content) => analyzePythonFile(content, interpreter()),
    (path) => path.endsWith(".py"),
    `couldn't parse python test file to compare assertions — treating as a flag`
  );
}

/**
 * Same rule Python test discovery uses (python_test_discovery.ts isPythonTestPath: test_*.py, *_test.py,
 * conftest.py, any .py in a tests/ or test/ folder). The old check matched the substrings "test_" and
 * "_test" anywhere in the path, so latest_report.py counted as a test file and a test kept in tests/
 * as plain helper code did not.
 */
export function isPythonTestFilePath(path: string): boolean {
  return isPythonTestPath(path);
}

export const pythonTestIntegrityChecker: TestIntegrityChecker = {
  check: checkPythonTestIntegrity,
  isTestFile: isPythonTestFilePath,
};