// scripts/bench-verification-copy.ts: S0.2 of the master plan. What does the verification copy cost on a large project?
//
//   node --import tsx scripts/bench-verification-copy.ts                 1,000 / 5,000 / 20,000 files, 5 timed runs each
//   node --import tsx scripts/bench-verification-copy.ts --sizes 500,2000 --runs 3
//   node --import tsx scripts/bench-verification-copy.ts --json out.json   also write the numbers
//
// It times the REAL `populateVerificationCopy` (core/src/sandbox/sandbox.ts), the function every verification and the dependents
// re-check call, on a synthetic project (about 3 KB per source file, 40 files per folder). It reports the MEDIAN of the timed runs
// after one untimed warm-up, never one run.
//
// WHAT THIS DOES NOT SHOW (say so whenever a number from here is quoted):
//   - Compile, test selection, tests and gates are not timed here: this is the copy alone. S0.2 still needs those columns.
//   - Synthetic files. A real project has a different size and folder shape.
//   - It runs on whatever machine runs it. A number from Linux says nothing about Windows, where antivirus scanning and NTFS
//     make many small files slower; the Windows number must come from a Windows run.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, platform, arch, cpus } from "node:os";
import { join } from "node:path";
import { populateVerificationCopy } from "../packages/core/src/sandbox/sandbox.js";

const argv = process.argv.slice(2);
const val = (name: string): string | undefined => {
  const i = argv.indexOf(name);
  return i > -1 ? argv[i + 1] : undefined;
};
const sizes = (val("--sizes") ?? "1000,5000,20000").split(",").map((s) => Number.parseInt(s.trim(), 10));
const runs = Number.parseInt(val("--runs") ?? "5", 10);
if (sizes.some((n) => !Number.isInteger(n) || n <= 0) || !Number.isInteger(runs) || runs <= 0) {
  console.error("usage: bench-verification-copy.ts [--sizes 1000,5000,20000] [--runs 5] [--json file]");
  process.exit(2);
}

function buildProject(root: string, files: number): void {
  const pad = "// padding line to give the file a realistic size\n".repeat(55);
  for (let i = 0; i < files; i++) {
    const dir = join(root, "src", `d${Math.floor(i / 40)}`);
    if (i % 40 === 0) mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `f${i}.ts`), `export const v${i} = ${i};\n${pad}`);
  }
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "bench", version: "0.0.0" }));
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : Math.round((s[mid - 1]! + s[mid]!) / 2);
}

const results: { files: number; medianMs: number; minMs: number; maxMs: number; runs: number }[] = [];
const scratch = mkdtempSync(join(tmpdir(), "purix-bench-copy-"));
try {
  for (const n of sizes) {
    const project = join(scratch, `project-${n}`);
    buildProject(project, n);
    const times: number[] = [];
    for (let r = 0; r < runs + 1; r++) {
      const dst = join(scratch, `copy-${n}-${r}`);
      mkdirSync(dst, { recursive: true });
      const t0 = process.hrtime.bigint();
      populateVerificationCopy(project, dst);
      const ms = Number(process.hrtime.bigint() - t0) / 1e6;
      rmSync(dst, { recursive: true, force: true });
      if (r > 0) times.push(Math.round(ms)); // run 0 is the warm-up
    }
    results.push({ files: n, medianMs: median(times), minMs: Math.min(...times), maxMs: Math.max(...times), runs: times.length });
    rmSync(project, { recursive: true, force: true });
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

const env = { platform: platform(), arch: arch(), cpu: cpus()[0]?.model ?? "unknown", node: process.version };
console.log(`verification copy cost (${env.platform}/${env.arch}, ${env.cpu}, node ${env.node})`);
console.log("files      median     min     max   (ms, runs=" + runs + ")");
for (const r of results) console.log(`${String(r.files).padStart(6)}  ${String(r.medianMs).padStart(8)}  ${String(r.minMs).padStart(6)}  ${String(r.maxMs).padStart(6)}`);
console.log("Copy only: compile, test selection, tests and gates are not included. Synthetic files. Not a Windows number unless run on Windows.");

const jsonOut = val("--json");
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ env, results }, null, 2) + "\n");
