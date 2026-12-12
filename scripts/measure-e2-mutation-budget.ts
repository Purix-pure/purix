// scripts/measure-e2-mutation-budget.ts: R4-E2 task 6. What does the mutation check cost on the 1,000-file project of
// scripts/bench-verification-copy.ts, and is the default budget (10 mutants, 60 s) right?
//
//   node --import tsx scripts/measure-e2-mutation-budget.ts [--runs 3] [--json out.json]
//
// Each language gets the bench's 1,000 padding files (3 KB, 40 per folder) plus 5 changed source files of ~30 lines with their tests.
// It times (1) the REAL populateVerificationCopy of that project, (2) the passing run of the selected tests, (3) runMutationCheck with the
// default budget and with the budget lifted, and reports the time per mutant.
//
// WHAT THIS DOES NOT SHOW: synthetic code and tests (small, fast, no I/O); a real project's tests take longer per run and the per-mutant time
// grows with them one for one. Linux only. JavaScript runs node:test through this repo's tsx; Python runs the machine's real pytest through
// the tool broker (a one-line wrapper stands in for the installed binary). The tool install is placed in the copy by the script.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { populateVerificationCopy } from "../packages/core/src/sandbox/sandbox.js";
import { runMutationCheck, DEFAULT_MUTATION_BUDGET } from "../packages/core/src/verify/mutation_run.js";
import { runMutantTests } from "../packages/core/src/verify/tests.js";
import { resolveRealNodeModules } from "../packages/core/src/test-support/real_node_modules.js";
import { placeFakeInstall } from "../packages/core/src/tools/test_helpers.js";

const argv = process.argv.slice(2);
const val = (n: string) => { const i = argv.indexOf(n); return i > -1 ? argv[i + 1] : undefined; };
const runs = Number.parseInt(val("--runs") ?? "3", 10);
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]!; };
const FILES = 1000;
const CHANGED = 5;

function padding(root: string, ext: "ts" | "py"): void {
  const pad = (ext === "ts" ? "// padding line to give the file a realistic size\n" : "# padding line to give the file a realistic size\n").repeat(55);
  for (let i = 0; i < FILES; i++) {
    const dir = join(root, "src", `d${Math.floor(i / 40)}`);
    if (i % 40 === 0) mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `f${i}.${ext}`), ext === "ts" ? `export const v${i} = ${i};\n${pad}` : `v${i} = ${i}\n${pad}`);
  }
}

const tsSource = (k: number) => [
  `export function clamp${k}(x: number, lo: number, hi: number): number {`,
  `  if (x < lo) return lo;`,
  `  if (x > hi) return hi;`,
  `  return x;`,
  `}`,
  `export function grade${k}(score: number): string {`,
  `  if (score >= 90 && score <= 100) return "A";`,
  `  if (score >= 80) return "B";`,
  `  return score + 1 > 70 ? "C" : "F";`,
  `}`,
  `export function total${k}(xs: number[]): number {`,
  `  let t = 0;`,
  `  for (const x of xs) t = t + x * 2;`,
  `  return t;`,
  `}`,
  ``,
].join("\n");
const tsTest = (k: number) => [
  `import { test } from "node:test";`,
  `import assert from "node:assert";`,
  `import { clamp${k}, grade${k}, total${k} } from "./m${k}.js";`,
  `test("clamp", () => { assert.equal(clamp${k}(5, 0, 10), 5); assert.equal(clamp${k}(-1, 0, 10), 0); assert.equal(clamp${k}(11, 0, 10), 10); });`,
  `test("grade", () => { assert.equal(grade${k}(95), "A"); assert.equal(grade${k}(85), "B"); });`,
  `test("total", () => { assert.equal(total${k}([1, 2]), 6); });`,
  ``,
].join("\n");
const pySource = (k: number) => [
  `def clamp${k}(x, lo, hi):`,
  `    if x < lo:`,
  `        return lo`,
  `    if x > hi:`,
  `        return hi`,
  `    return x`,
  ``,
  `def grade${k}(score):`,
  `    if score >= 90 and score <= 100:`,
  `        return "A"`,
  `    if score >= 80:`,
  `        return "B"`,
  `    return "C" if score + 1 > 70 else "F"`,
  ``,
  `def total${k}(xs):`,
  `    t = 0`,
  `    for x in xs:`,
  `        t = t + x * 2`,
  `    return t`,
  ``,
].join("\n");
const pyTest = (k: number) => [
  `from m${k} import clamp${k}, grade${k}, total${k}`,
  ``,
  `def test_clamp():`,
  `    assert clamp${k}(5, 0, 10) == 5`,
  `    assert clamp${k}(-1, 0, 10) == 0`,
  `    assert clamp${k}(11, 0, 10) == 10`,
  ``,
  `def test_grade():`,
  `    assert grade${k}(95) == "A"`,
  `    assert grade${k}(85) == "B"`,
  ``,
  `def test_total():`,
  `    assert total${k}([1, 2]) == 6`,
  ``,
].join("\n");

interface Row { lang: string; copyMs: number; initialRunMs: number; defaultTried: number; defaultMs: number; fullTried: number; fullMs: number; perMutantMs: number; killed: number; survived: number; errored: number }
const rows: Row[] = [];
const scratch = mkdtempSync(join(tmpdir(), "purix-e2-mut-"));

function lines(text: string): number[] { return text.split("\n").map((_, i) => i + 1).filter((n) => n <= text.split("\n").length - 1); }

async function measure(lang: "js" | "py"): Promise<void> {
  const project = join(scratch, `project-${lang}`);
  mkdirSync(project, { recursive: true });
  padding(project, lang === "js" ? "ts" : "py");
  const changed: { path: string; changedLines: number[] }[] = [];
  const tests: string[] = [];
  for (let k = 0; k < CHANGED; k++) {
    const src = lang === "js" ? tsSource(k) : pySource(k);
    const p = lang === "js" ? `src/m${k}.ts` : `src/m${k}.py`;
    const t = lang === "js" ? `src/m${k}.test.ts` : `src/test_m${k}.py`;
    writeFileSync(join(project, p), src);
    writeFileSync(join(project, t), lang === "js" ? tsTest(k) : pyTest(k));
    changed.push({ path: p, changedLines: lines(src) });
    tests.push(t);
  }
  writeFileSync(join(project, "package.json"), JSON.stringify({ name: "bench", version: "0.0.0", type: "module" }));
  if (lang === "py") writeFileSync(join(project, "conftest.py"), "import sys, os\nsys.path.insert(0, os.path.join(os.path.dirname(__file__), 'src'))\n");

  const copyTimes: number[] = [];
  const initial: number[] = [];
  const defaults: ReturnType<typeof runMutationCheck>[] = [];
  const fulls: ReturnType<typeof runMutationCheck>[] = [];
  for (let r = 0; r < runs + 1; r++) {
    const dst = join(scratch, `copy-${lang}-${r}`);
    mkdirSync(dst, { recursive: true });
    const t0 = process.hrtime.bigint();
    populateVerificationCopy(project, dst);
    const copyMs = Number(process.hrtime.bigint() - t0) / 1e6;
    if (lang === "js") {
      const nm = resolveRealNodeModules("tsx");
      if (nm && !existsSync(join(dst, "node_modules"))) symlinkSync(nm, join(dst, "node_modules"), "junction");
    } else {
      const which = spawnSync("sh", ["-c", "command -v pytest"], { encoding: "utf8" }).stdout.trim();
      const bin = placeFakeInstall(dst, "pytest");
      writeFileSync(bin, `#!/bin/sh\nexec ${which} "$@"\n`);
      chmodSync(bin, 0o755);
    }
    const selected = tests;
    const first = runMutantTests(selected, dst); // passing run time: the mutants' outcome is not used, only how long one run takes
    void first;
    const runStart = Date.now();
    const base = lang === "js"
      ? runMutantTests(selected, dst)
      : (await import("../packages/core/src/verify/python_mutation.js")).runPytestMutant(selected, dst);
    const initialMs = Date.now() - runStart;
    void base;
    const common = { root: dst, files: changed, testFiles: lang === "js" ? selected : [], pythonTestFiles: lang === "py" ? selected : [], initialRunMs: initialMs };
    const d = runMutationCheck({ ...common });
    const f = runMutationCheck({ ...common, budget: { maxMutants: 1000, timeMs: 3_600_000 } });
    rmSync(dst, { recursive: true, force: true });
    if (r > 0) { copyTimes.push(Math.round(copyMs)); initial.push(initialMs); defaults.push(d); fulls.push(f); }
  }
  const lastFull = fulls[fulls.length - 1]!;
  rows.push({
    lang: lang === "js" ? "TypeScript (node:test via tsx)" : "Python (pytest 9)",
    copyMs: median(copyTimes),
    initialRunMs: median(initial),
    defaultTried: defaults[0]!.tried,
    defaultMs: median(defaults.map((x) => x.ms)),
    fullTried: lastFull.tried,
    fullMs: median(fulls.map((x) => x.ms)),
    perMutantMs: Math.round(median(fulls.map((x) => x.ms)) / Math.max(1, lastFull.tried)),
    killed: lastFull.killed, survived: lastFull.survived.length, errored: lastFull.errored,
  });
  rmSync(project, { recursive: true, force: true });
}

try {
  await measure("js");
  await measure("py");
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
console.log(`mutation cost on the ${FILES}-file fixture, ${CHANGED} changed files per language, median of ${runs} runs (ms). Default budget: ${DEFAULT_MUTATION_BUDGET.maxMutants} mutants / ${DEFAULT_MUTATION_BUDGET.timeMs / 1000} s.`);
for (const r of rows) console.log(JSON.stringify(r));
const out = val("--json");
if (out) writeFileSync(out, JSON.stringify(rows, null, 2) + "\n");
