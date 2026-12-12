// scripts/measure-change-set.ts: S5.2 of the master plan (round 4, session L). Two measurements, both with the REAL TypeScript compiler.
//
//   node --import tsx scripts/measure-change-set.ts                  5 steps, 5 timed runs, all guilty-step scenarios
//   node --import tsx scripts/measure-change-set.ts --runs 3 --json out.json
//
// 1. Cost. A change set of five steps is verified once; the same five changes verified one step at a time are five verifications. This times
//    both on the same synthetic project (real `verifyInSandbox`, real `tsc`) and reports the MEDIAN of the timed runs after one warm-up.
// 2. Accuracy of "which step is guilty". Deliberately bad steps are put at every position of a five-step set, in three shapes, and the script
//    counts how often the guilty step named is the bad one (and how many extra verifications naming it took):
//      own     the bad step breaks the file it edits (the compiler names that file)
//      caller  the bad step changes an exported signature, and the error shows up in a file NO step touched
//      clash   two steps that are each fine alone and together declare the same export name; the expected answer is the later of the two
//
// The model is replaced by a fixed script of edits (there is no model key here), so this measures the code around the model: apply, the one
// verification, and the search. WHAT THIS DOES NOT SHOW (say so whenever a number from here is quoted):
//   - A synthetic project of 7 small files. `tsc` here takes a couple of seconds; on a large project every verification costs far more, which
//     raises the saving of one verification over five and the price of each extra verification in the search by the same factor.
//   - No tests ran (the project has none), so test time is not in either column.
//   - It runs on whatever machine runs it, not a Windows machine.
//   - The three shapes are the ones the author thought of. A real failure may fit none of them.
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir, platform, arch, cpus } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runChangeSet, type ChangeSetDeps } from "../packages/core/src/entrypoints/change_set.js";
import { verifyInSandbox } from "../packages/core/src/sandbox/sandbox.js";
import type { ManifestEntry } from "../packages/core/src/manifest/schema.js";

const argv = process.argv.slice(2);
const val = (n: string): string | undefined => (argv.indexOf(n) > -1 ? argv[argv.indexOf(n) + 1] : undefined);
const RUNS = Number.parseInt(val("--runs") ?? "5", 10);
const JSON_OUT = val("--json");
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const IDS = ["a", "b", "c", "d", "e"] as const;

const median = (xs: number[]): number => [...xs].sort((x, y) => x - y)[Math.floor(xs.length / 2)]!;

function project(): string {
  const dir = mkdtempSync(join(tmpdir(), "purix-measure-cs-"));
  mkdirSync(join(dir, "src"), { recursive: true });
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"));
  writeFileSync(join(dir, "package.json"), '{"name":"m","type":"module"}');
  writeFileSync(join(dir, "tsconfig.json"), '{"compilerOptions":{"target":"es2022","module":"esnext","moduleResolution":"bundler","strict":true,"noEmit":true},"include":["src"]}');
  for (const id of IDS) {
    writeFileSync(join(dir, "src", `${id}.ts`), `export function f${id}(n: number): number {\n  return n + 1;\n}\n`);
    writeFileSync(join(dir, "src", `${id}.test.ts`), `import { f${id} } from "./${id}.js";\nvoid f${id};\n`);
  }
  // The caller: uses every function with a number, so a changed signature breaks HERE, a file no step edits.
  writeFileSync(join(dir, "src", "consumer.ts"), `${IDS.map((i) => `import { f${i} } from "./${i}.js";`).join("\n")}\nexport const total: number = ${IDS.map((i) => `f${i}(1)`).join(" + ")};\n`);
  return dir;
}

function entry(id: string): ManifestEntry {
  return { component_id: id, component_type: "module", current_version: 1, schema_version: 1, parts: { tools: [], config: {} }, files: [`src/${id}.ts`], depends_on: [], depended_on_by: [], version_history: [], verification_status: "pass", last_synced_hash: null, language: "typescript" };
}

/** The scripted "model": the text each component's file gets. */
type Edits = Record<string, string>;

function deps(dir: string, edits: Edits, calls: { n: number }): Partial<ChangeSetDeps> {
  const entries = new Map(IDS.map((i) => [i, entry(i)]));
  return {
    context: { components: IDS.map((i) => ({ component_id: i })), adoptLookup: () => ({ outcome: "not_indexed" }), budget: { spentUsd: 0, ceilingUsd: 5 } },
    readManifest: ((id: string) => entries.get(id as never) ?? null) as never,
    listManifest: (() => [...entries.values()]) as never,
    checkDrift: (async (e: ManifestEntry) => ({ drifted: false, liveHash: "", liveFiles: e.files.map((p) => ({ path: p, content: readFileSync(join(dir, p), "utf8") })) })) as never,
    producers: {
      modify: async ({ entry: e, files }) => ({
        ok: true,
        operation: "update_prompt_text",
        confidence: 0.95,
        contractChanging: false,
        injectionSuspected: false,
        files: files.map((f) => ({ path: f.path, new_content: edits[e.component_id] ?? f.content })),
      }),
      create: async () => ({ ok: false, reason: "not used" }),
    },
    verify: ((id: string, changes: { path: string; new_content: string }[], baseDir: string, lang?: string) => {
      calls.n += 1;
      return verifyInSandbox(id, changes, baseDir, lang);
    }) as never,
    recordDecision: (() => true) as never,
  };
}

const goodEdit = (id: string): string => `export function f${id}(n: number): number {\n  return n + 2;\n}\n`;
const steps = IDS.map((i) => ({ id: `step-${i}`, operation: "modify", target: i, instruction: `change ${i}` }));

async function timing(): Promise<{ setMs: number; separateMs: number; setCalls: number }> {
  const setTimes: number[] = [];
  const sepTimes: number[] = [];
  let setCalls = 0;
  for (let r = 0; r < RUNS + 1; r++) {
    const dir = project();
    const edits: Edits = Object.fromEntries(IDS.map((i) => [i, goodEdit(i)]));
    const calls = { n: 0 };
    let t = Date.now();
    const res = await runChangeSet({ steps, baseDir: dir, source: "cli" }, deps(dir, edits, calls));
    const setMs = Date.now() - t;
    if (!res.ok) throw new Error(`the five-step set failed: ${res.reason}`);
    setCalls = calls.n;
    t = Date.now();
    for (const i of IDS) {
      const v = verifyInSandbox(i, [{ path: `src/${i}.ts`, new_content: goodEdit(i) }], dir, "typescript");
      if (v.status !== "pass") throw new Error(`separate verification of ${i} failed: ${JSON.stringify(v).slice(0, 300)}`);
    }
    const sepMs = Date.now() - t;
    rmSync(dir, { recursive: true, force: true });
    if (r > 0) {
      setTimes.push(setMs);
      sepTimes.push(sepMs);
    }
  }
  return { setMs: median(setTimes), separateMs: median(sepTimes), setCalls };
}

interface Case {
  shape: string;
  position: number;
  expect: string[];
  named: string[];
  how: string;
  extra: number;
  correct: boolean;
}

async function accuracy(): Promise<Case[]> {
  const out: Case[] = [];
  const run = async (shape: string, position: number, edits: Edits, expectIds: string[], extraSteps?: typeof steps): Promise<void> => {
    const dir = project();
    const calls = { n: 0 };
    const res = await runChangeSet({ steps: extraSteps ?? steps, baseDir: dir, source: "cli" }, deps(dir, edits, calls));
    rmSync(dir, { recursive: true, force: true });
    if (res.ok) {
      out.push({ shape, position, expect: expectIds, named: [], how: "set passed (bad step not caught)", extra: 0, correct: false });
      return;
    }
    const named = res.guilty?.stepIds ?? [];
    out.push({ shape, position, expect: expectIds, named, how: res.guilty?.how ?? `no step named (${res.stage})`, extra: res.guilty?.extraVerifications ?? 0, correct: named.length === expectIds.length && named.every((n) => expectIds.includes(n)) });
  };
  for (const [p, bad] of IDS.entries()) {
    const edits: Edits = Object.fromEntries(IDS.map((i) => [i, goodEdit(i)]));
    edits[bad] = `export function f${bad}(n: number): number {\n  return "not a number";\n}\n`;
    await run("own", p + 1, edits, [`step-${bad}`]);
  }
  for (const [p, bad] of IDS.entries()) {
    const edits: Edits = Object.fromEntries(IDS.map((i) => [i, goodEdit(i)]));
    edits[bad] = `export function f${bad}(n: string): number {\n  return n.length;\n}\n`; // consumer.ts still calls f${bad}(1)
    await run("caller", p + 1, edits, [`step-${bad}`]);
  }
  // clash: two steps that are fine alone and together declare one export name through a re-exporting file no step edits.
  for (const [first, second] of [[0, 2], [1, 4], [0, 4]] as const) {
    const edits: Edits = Object.fromEntries(IDS.map((i) => [i, goodEdit(i)]));
    const x = IDS[first]!;
    const y = IDS[second]!;
    edits[x] = `${goodEdit(x)}export const dup = 1;\n`;
    edits[y] = `${goodEdit(y)}export const dup = 2;\n`;
    const dir = project();
    writeFileSync(join(dir, "src", "reexport.ts"), `export * from "./${x}.js";\nexport * from "./${y}.js";\nexport const ok = 1;\n`);
    const calls = { n: 0 };
    const res = await runChangeSet({ steps, baseDir: dir, source: "cli" }, deps(dir, edits, calls));
    rmSync(dir, { recursive: true, force: true });
    const named = res.ok ? [] : res.guilty?.stepIds ?? [];
    out.push({ shape: "clash", position: second + 1, expect: [`step-${y}`], named, how: res.ok ? "set passed" : res.guilty?.how ?? "none", extra: res.ok ? 0 : res.guilty?.extraVerifications ?? 0, correct: named.length === 1 && named[0] === `step-${y}` });
  }
  return out;
}

const t = await timing();
const cases = await accuracy();
const byShape = (s: string): { right: number; total: number; maxExtra: number } => {
  const c = cases.filter((x) => x.shape === s);
  return { right: c.filter((x) => x.correct).length, total: c.length, maxExtra: Math.max(...c.map((x) => x.extra)) };
};
console.log(`machine: ${platform()} ${arch()}, ${cpus().length} cpus, node ${process.version}; tsc via the project's own node_modules`);
console.log(`\n1. cost, five steps, median of ${RUNS} runs (after one warm-up)`);
console.log(`   one change set:           ${t.setMs} ms, ${t.setCalls} verification(s) (apply and checks included)`);
console.log(`   five separate verifies:   ${t.separateMs} ms, 5 verifications (verification only)`);
console.log(`   ratio set / separate:     ${(t.setMs / t.separateMs).toFixed(2)}`);
console.log(`\n2. which step is guilty (bad step at every position of five)`);
for (const s of ["own", "caller", "clash"]) {
  const b = byShape(s);
  console.log(`   ${s.padEnd(7)} ${b.right}/${b.total} named the right step; at most ${b.maxExtra} extra verification(s)`);
}
for (const c of cases.filter((x) => !x.correct)) console.log(`   MISS ${c.shape} @${c.position}: expected ${c.expect.join(",")}, got ${c.named.join(",") || "none"} (${c.how})`);
console.log(`   how it was named: ${[...new Set(cases.map((c) => c.how))].join("; ")}`);
if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify({ timing: t, cases }, null, 2));
