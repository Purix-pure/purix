// scripts/python-verify-real-run.ts: round 7, session S. Report-only, a proof script, not a test.
//
//   node --import tsx scripts/python-verify-real-run.ts [--keep DIR]
//
// Installs pyright, pytest and ruff through the shipped, hash-locked tools broker (real pip and npm, real network), then runs a FULL
// `verifyInSandbox` on a small Python project with a changed file: type check, tests, idiom check, changed-line coverage, and the
// mutation check switched on (PURIX_MUTATION_CHECK=report). Prints the result and the isolation level the run really had.
// WHAT THIS DOES NOT SHOW: Windows or macOS; a project with real dependencies; a corpus-level rate for anything.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installTool } from "../packages/core/src/tools/broker.js";
import { shippedCatalog } from "../packages/core/src/tools/catalog.js";
import { verifyInSandbox } from "../packages/core/src/sandbox/sandbox.js";

const argv = process.argv.slice(2);
const keep = argv.includes("--keep") ? argv[argv.indexOf("--keep") + 1]! : undefined;
const dir = keep ?? mkdtempSync(join(tmpdir(), "purix-pyverify-"));
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "requirements.txt"), "\n");
const BASE = "def add(a: int, b: int) -> int:\n    return a + b\n\ndef is_adult(age: int) -> bool:\n    return age >= 18\n\ndef mul(a: int, b: int) -> int:\n    return a * b\n";
writeFileSync(join(dir, "calc.py"), BASE);
// test_mul is deliberately weak: 1 * 1 == 1 and 1 / 1 == 1.0 is also equal to 1, so a mutant of `*` survives it.
writeFileSync(join(dir, "test_calc.py"), "from calc import add, is_adult, mul\n\ndef test_add():\n    assert add(1, 2) == 3\n\ndef test_adult():\n    assert is_adult(18)\n    assert not is_adult(17)\n\ndef test_mul():\n    assert mul(1, 1) == 1\n");

const deps = { baseDir: dir, catalog: shippedCatalog(), platform: process.platform as "linux" | "darwin", audit: { record: () => {} }, consent: { confirmInstall: () => Promise.resolve(true) }, now: () => new Date() };
for (const id of ["pyright", "pytest", "ruff"]) {
  const r = await installTool(deps as never, id);
  console.log(`install ${id}: ${r.ok ? "ok" : `refused ${r.reason}: ${r.message}`}`);
  if (!r.ok) process.exit(2);
}

process.env.PURIX_MUTATION_CHECK = "report";
// The change: `age >= 18` becomes `age > 18`. The test checks 18 and 17, so it catches this: expect a failing test, not a pass.
const cases: [string, string][] = [
  ["a harmless change (a docstring)", BASE.replace("    return a + b", '    """Add two numbers."""\n    return a + b')],
  ["a covered change the tests pin down (add: a + b becomes b + a)", BASE.replace("return a + b", "return b + a")],
  ["a covered change with a weak test (mul: a * b becomes b * a)", BASE.replace("return a * b", "return b * a")],
  ["a boundary change that the tests catch", BASE.replace("age >= 18", "age > 18")],
  ["a type error", BASE.replace("return age >= 18", "return str(age)")],
];
for (const [label, content] of cases) {
  const t = Date.now();
  const r = verifyInSandbox("synthetic-1", [{ path: "calc.py", new_content: content }], dir, "python");
  const detail = { status: r.status, isolation: (r as { isolation?: string }).isolation, reason: String((r as { reason?: string }).reason ?? "").split("\n").slice(0, 3).join(" | ").slice(0, 300), mutation: (r as { mutation?: unknown }).mutation, counts: (r as { testCounts?: unknown }).testCounts, coverage: (r as { coverage?: unknown }).coverage };
  console.log(`\n--- ${label} (${Date.now() - t} ms)\n${JSON.stringify(detail, null, 1)}`);
}
