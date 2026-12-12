// WP-4.6: how long one sandbox verification takes, on three fixture sizes, ten runs each. No model call.
// Fixtures are generated TypeScript projects (small, medium, large); the change under verification touches one file.
// Usage: node --import tsx scripts/measure-verification.ts [runs]
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyInSandbox, cleanupSandboxTempRoots } from "../packages/core/src/sandbox/sandbox.ts";
import { resolveRealNodeModules } from "../packages/core/src/test-support/real_node_modules.ts";

const runs = Number(process.argv[2] ?? 10);
const sizes = [{ name: "small", files: 3 }, { name: "medium", files: 60 }, { name: "large", files: 600 }];
const modules = resolveRealNodeModules("typescript");
if (!modules) throw new Error("no node_modules with typescript found");

function fixture(files: number): string {
  const dir = mkdtempSync(join(tmpdir(), "purix-dur-"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "p", type: "module", devDependencies: { "@types/node": "*" } }));
  mkdirSync(join(dir, ".git")); mkdirSync(join(dir, ".purix")); mkdirSync(join(dir, "src"));
  symlinkSync(modules!, join(dir, "node_modules"), "junction");
  for (let i = 0; i < files; i++) {
    const body = Array.from({ length: 30 }, (_, k) => `export function f${i}_${k}(x: number): number { return x * ${k + 1} + ${i}; }`).join("\n");
    writeFileSync(join(dir, "src", `m${i}.ts`), `${i > 0 ? `import { f${i - 1}_0 } from "./m${i - 1}.js";\nexport const dep${i} = f${i - 1}_0(1);\n` : ""}${body}\n`);
  }
  writeFileSync(join(dir, "src", "m1.test.ts"), `import { test } from "node:test";\nimport assert from "node:assert/strict";\nimport { f1_0 } from "./m1.js";\ntest("m1", () => { assert.equal(typeof f1_0(2), "number"); });\n`);
  return dir;
}

const out: { size: string; files: number; medianMs: number; worstMs: number; statuses: string[]; testsRan: boolean }[] = [];
const cwd = process.cwd();
for (const s of sizes) {
  const dir = fixture(s.files);
  process.chdir(dir);
  const times: number[] = []; const statuses = new Set<string>(); let testsRan = false;
  for (let r = 0; r < runs; r++) {
    const t0 = performance.now();
    const res = verifyInSandbox("comp", [{ path: "src/m1.ts", new_content: `export function f1_0(x: number): number { return x + ${r}; }\n` }], dir, "typescript");
    times.push(performance.now() - t0); statuses.add(res.status); if (res.status === "pass" && (res.testCounts?.passed ?? 0) > 0) testsRan = true;
  }
  process.chdir(cwd);
  times.sort((a, b) => a - b);
  out.push({ size: s.name, files: s.files, medianMs: Math.round(times[Math.floor(times.length / 2)]), worstMs: Math.round(times[times.length - 1]), statuses: [...statuses], testsRan });
}
cleanupSandboxTempRoots();
process.stdout.write(`${JSON.stringify({ runs, node: process.version, platform: process.platform, results: out }, null, 2)}\n`);
