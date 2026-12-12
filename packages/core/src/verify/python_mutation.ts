// src/verify/python_mutation.ts
//
// R4-E2 (S4.2 for Python): the same check mutation.ts / mutation_run.ts make for JavaScript, for Python sources and pytest. Report-only, off unless
// switched on (purix.policy.json `"mutation_check": "report"` or PURIX_MUTATION_CHECK=report), never a gate.
//
// Same design as the JavaScript side, on purpose, so a person reads one kind of note:
//   * changed lines only, lines no test ran skipped by the caller, one mutant per line chosen by a fixed priority (relational, logical,
//     arithmetic, `not` / True / False, returned value), the same families as mutation.ts;
//   * lines that only log (print, logging, logger, log) are skipped;
//   * a mutant that does not parse is dropped here (it would make every test fail and read as "caught").
//
// Mutants are found with Python's own `ast` and `tokenize` (the interpreter that will run the tests parses the file, so there is no second
// grammar to get wrong). The helper script only READS the file (ast.parse); it never imports or runs it.
//
// Where it is different, and why:
//   * pytest is found through the tool broker like every other tool (no PATH search), and every run is given PYTHONDONTWRITEBYTECODE=1 and a
//     PYTHONPYCACHEPREFIX that points at a folder that does not exist. Reason: Python reuses a cached .pyc when the source's modification time
//     (whole seconds) and size are unchanged, and a mutant such as `<` -> `>` keeps the size. Two mutants written in the same second would
//     otherwise run the first one's bytecode, or the unmutated bytecode from the passing run. A missing prefix folder means nothing is read.
//   * `-x` stops at the first failing test (the verdict "caught" does not need the rest), `-p no:cacheprovider` leaves no .pytest_cache.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeFileAtomic } from "../platform/atomic_write.js";
import { spawnSync } from "../platform/spawn_sync.js";
import { runIsolated } from "../sandbox/sandbox_exec.js";
import { locateTool } from "../tools/broker.js";
import { parsePytestSummary } from "./test_counts.js";
import type { Mutant, MutantSet } from "./mutation.js";
import { getPythonBinary } from "./python_test_integrity.js";
import type { MutantOutcome } from "./tests.js";

const PY_SOURCE = /\.py$/i;

/** A Python file this generator can read. Test files are the caller's to leave out (post_test_checks.ts does, with isPythonTestPath). */
export function isPythonMutableSource(path: string): boolean {
  return PY_SOURCE.test(path);
}

// String.raw keeps the backslashes of the regular expressions as written.
const GENERATOR = String.raw`
import ast
import io
import json
import re
import sys
import tokenize

path = sys.argv[1]
want = set(int(x) for x in sys.argv[2].split(",") if x)

try:
    with open(path, "r", encoding="utf-8", newline="") as f:
        code = f.read()
    tree = ast.parse(code)
except Exception:
    print(json.dumps({"error": "parse_error"}))
    sys.exit(0)

# Lines and offsets are counted the way the TypeScript side counts them: a line ends at \r\n, \r or \n; columns are code points.
lines = re.split(r"\r\n|\r|\n", code)
starts = []
pos = 0
for m in re.finditer(r"\r\n|\r|\n", code):
    starts.append(pos)
    pos = m.end()
starts.append(pos)

def cp(lineno, byteoff):
    text = lines[lineno - 1] if 0 < lineno <= len(lines) else ""
    return len(text.encode("utf-8")[:byteoff].decode("utf-8", errors="ignore"))

def off(lineno, col):
    return starts[lineno - 1] + col

def node_start(n):
    return (n.lineno, cp(n.lineno, n.col_offset))

def node_end(n):
    return (n.end_lineno, cp(n.end_lineno, n.end_col_offset))

toks = []
try:
    for t in tokenize.generate_tokens(io.StringIO(code).readline):
        if t.type in (tokenize.OP, tokenize.NAME):
            toks.append(t)
except Exception:
    print(json.dumps({"error": "parse_error"}))
    sys.exit(0)

def find_token(text, after, before):
    for t in toks:
        if t.start < after:
            continue
        if t.start >= before:
            break
        if t.string == text:
            return t
    return None

def next_token_start(t):
    for u in toks:
        if u.start > t.start:
            return u.start
    return None

ARID = re.compile(r"^(?:print|logger|logging|log)(?:\.|$)")

def dotted(n):
    parts = []
    while isinstance(n, ast.Attribute):
        parts.append(n.attr)
        n = n.value
    if isinstance(n, ast.Name):
        parts.append(n.id)
        return ".".join(reversed(parts))
    return ""

def is_stringlike(n):
    return isinstance(n, ast.JoinedStr) or (isinstance(n, ast.Constant) and isinstance(n.value, (str, bytes)))

REL = {ast.Eq: ("==", "!="), ast.NotEq: ("!=", "=="), ast.Lt: ("<", "<="), ast.LtE: ("<=", "<"), ast.Gt: (">", ">="), ast.GtE: (">=", ">")}
ARITH = {ast.Add: ("+", "-"), ast.Sub: ("-", "+"), ast.Mult: ("*", "/"), ast.Div: ("/", "*"), ast.Mod: ("%", "*")}

found = []

def add(priority, start, end, replacement, operator, description, expect):
    line = start[0]
    if line not in want:
        return
    cs, ce = off(*start), off(*end)
    if code[cs:ce] != expect or expect == replacement:
        return
    found.append({"priority": priority, "line": line, "start": cs, "end": ce, "replacement": replacement, "operator": operator, "description": description})

def visit(n):
    # Annotations hold no behaviour; a call that only logs is an arid line.
    if isinstance(n, ast.Call) and ARID.match(dotted(n.func)):
        return
    if isinstance(n, ast.arg):
        return
    if isinstance(n, ast.FunctionDef) or isinstance(n, ast.AsyncFunctionDef):
        for c in ast.iter_child_nodes(n):
            if c is n.returns:
                continue
            visit(c)
        return
    if isinstance(n, ast.AnnAssign):
        if n.value is not None:
            visit(n.value)
        return

    if isinstance(n, ast.Compare):
        left = n.left
        for i, op in enumerate(n.ops):
            right = n.comparators[i]
            pair = REL.get(type(op))
            if pair:
                t = find_token(pair[0], node_end(left), node_start(right))
                if t:
                    add(1, t.start, t.end, pair[1], "relational", "%s became %s" % pair, pair[0])
            left = right
    elif isinstance(n, ast.BoolOp):
        sym = "and" if isinstance(n.op, ast.And) else "or"
        new = "or" if sym == "and" else "and"
        for i in range(len(n.values) - 1):
            t = find_token(sym, node_end(n.values[i]), node_start(n.values[i + 1]))
            if t:
                add(2, t.start, t.end, new, "logical", "%s became %s" % (sym, new), sym)
    elif isinstance(n, ast.BinOp):
        pair = ARITH.get(type(n.op))
        if pair and not (isinstance(n.op, (ast.Add, ast.Mult, ast.Mod)) and (is_stringlike(n.left) or is_stringlike(n.right))):
            t = find_token(pair[0], node_end(n.left), node_start(n.right))
            if t:
                add(3, t.start, t.end, pair[1], "arithmetic", "%s became %s" % pair, pair[0])
    elif isinstance(n, ast.UnaryOp) and isinstance(n.op, ast.Not):
        s = node_start(n)
        t = find_token("not", s, (s[0], s[1] + 4))
        nxt = next_token_start(t) if t else None
        if t and nxt:
            add(4, t.start, nxt, "", "negation", "a not was removed", code[off(*t.start):off(*nxt)])
    elif isinstance(n, ast.Constant) and isinstance(n.value, bool):
        new = "False" if n.value else "True"
        add(4, node_start(n), node_end(n), new, "boolean", "%s became %s" % ("True" if n.value else "False", new), "True" if n.value else "False")
    elif isinstance(n, ast.Return) and n.value is not None:
        e = n.value
        trivial = isinstance(e, ast.Constant) and (e.value is None or isinstance(e.value, bool))
        if not trivial:
            s, en = node_start(e), node_end(e)
            add(5, s, en, "None", "return", "the returned value became None", code[off(*s):off(*en)])
    for c in ast.iter_child_nodes(n):
        visit(c)

visit(tree)

best = {}
for c in sorted(found, key=lambda c: (c["priority"], c["start"])):
    best.setdefault(c["line"], c)

mutants = []
invalid = 0
for c in sorted(best.values(), key=lambda c: c["line"]):
    mutated = code[: c["start"]] + c["replacement"] + code[c["end"]:]
    try:
        ast.parse(mutated)
    except Exception:
        invalid += 1
        continue
    del c["priority"]
    mutants.append(c)

print(json.dumps({"mutants": mutants, "invalid": invalid}))
`;

/** Result of reading a file: its mutants, or a reason the file could not be read (the check then says "not checked" for it, never "no mutants"). */
export interface PythonMutantSet extends MutantSet {
  unreadable?: string;
}

/** Code-point offsets (what Python counts) to UTF-16 offsets (what a JavaScript string counts). Identical unless the text holds characters above U+FFFF. */
function toUtf16(text: string, offsets: number[]): number[] {
  if (!/[\ud800-\udbff]/.test(text)) return offsets;
  const points = Array.from(text);
  return offsets.map((o) => points.slice(0, o).join("").length);
}

/**
 * One mutant per changed line at most, for a Python file. `changedLines`: 1-based. `skipLines`: lines to leave alone. Same input, same output.
 * `python` is the interpreter (tests pass their own); without one, or when Python cannot parse the file, nothing is made and `unreadable` says why.
 */
export function generatePythonMutants(
  file: string,
  text: string,
  changedLines: readonly number[],
  skipLines: ReadonlySet<number> = new Set(),
  python: string | null = getPythonBinary()
): PythonMutantSet {
  const want = changedLines.filter((n) => !skipLines.has(n));
  if (want.length === 0 || !isPythonMutableSource(file)) return { mutants: [], invalid: 0 };
  if (!python) return { mutants: [], invalid: 0, unreadable: "no Python interpreter was found" };
  // The script and the file go in a folder made for this call (mode 0700), as python_test_integrity.ts does.
  const work = mkdtempSync(join(tmpdir(), "purix-pymut-"));
  try {
    const subject = join(work, "subject.py");
    const script = join(work, "generate.py");
    writeFileAtomic(subject, text);
    writeFileAtomic(script, GENERATOR);
    // -I: the folder holding the script is not put on the import path, and no PYTHON* variable is read.
    const res = spawnSync([python, "-I", script, subject, want.join(",")], { cwd: work, stdout: "pipe", stderr: "pipe", tier: "T2" });
    if (res.exitCode !== 0) return { mutants: [], invalid: 0, unreadable: "the Python helper did not finish" };
    const parsed = JSON.parse(res.stdout.toString().trim()) as { error?: string; invalid?: number; mutants?: { line: number; start: number; end: number; replacement: string; operator: string; description: string }[] };
    if (parsed.error) return { mutants: [], invalid: 0, unreadable: "Python could not parse the file" };
    const raw = parsed.mutants ?? [];
    const starts = toUtf16(text, raw.map((m) => m.start));
    const ends = toUtf16(text, raw.map((m) => m.end));
    const mutants: Mutant[] = raw.map((m, i) => ({ file, line: m.line, operator: m.operator, description: m.description, start: starts[i]!, end: ends[i]!, replacement: m.replacement }));
    return { mutants, invalid: parsed.invalid ?? 0 };
  } catch {
    return { mutants: [], invalid: 0, unreadable: "the Python helper's answer could not be read" };
  } finally {
    try { rmSync(work, { recursive: true, force: true }); } catch { /* temp folder cleanup is best-effort */ }
  }
}

/** pytest lines that name a failing test: "FAILED tests/test_x.py::test_name - ..." (printed by -rf). */
function failedNames(stdout: string): string[] {
  const names: string[] = [];
  for (const m of stdout.matchAll(/^FAILED (\S+)/gm)) names.push(m[1]!);
  return names;
}

/**
 * Runs the selected pytest files once against whatever is in `baseDir` now, and says what the mutant did. Never counts a crash as caught:
 * a mutant that makes the module fail to import ends the run with an exit code of 2 and a collection error, and that is "errored".
 */
export function runPytestMutant(testFiles: string[], baseDir: string, deadlineMs?: number): { outcome: MutantOutcome; ms: number } {
  const started = Date.now();
  const done = (outcome: MutantOutcome) => ({ outcome, ms: Date.now() - started });
  const pytest = locateTool({ baseDir }, "pytest");
  if (!pytest) return done({ kind: "unavailable", reason: "pytest is not installed" });
  const res = runIsolated([...pytest.command, "-x", "-q", "-rf", "-p", "no:cacheprovider", ...testFiles], {
    cwd: baseDir,
    writableDir: baseDir,
    extraReadOnlyBinds: pytest.toolHome ? [pytest.toolHome] : [],
    env: { PYTHONDONTWRITEBYTECODE: "1", PYTHONPYCACHEPREFIX: join(baseDir, ".purix-no-pycache") },
    ...(deadlineMs !== undefined ? { deadlineMs } : {}),
  });
  if (res.stopped === "timeout") return done({ kind: "timeout" });
  if (res.stopped) return done({ kind: "errored", detail: `the run was stopped (${res.stopped})` });
  const failing = failedNames(res.stdout);
  // Exit 1 is "tests failed". A collection error (import error, syntax error in the mutant) is exit 2 and names no FAILED test.
  if (res.exitCode === 1 && failing.length > 0) return done({ kind: "killed", failing });
  if (res.exitCode !== 0) return done({ kind: "errored", detail: res.exitCode === 1 ? "the run failed and named no test" : `pytest exited with ${res.exitCode}` });
  const counts = parsePytestSummary(res.stdout);
  if (!counts || counts.passed === 0) return done({ kind: "errored", detail: "no test ran" });
  return done({ kind: "survived" });
}
