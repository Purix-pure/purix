// scripts/diagnose-sandbox.ts
//
// Windows logs (core-suite, coverage-gate 20261213) show every sandboxed tsc/tsx run failing with
//   Error: Cannot find module '<temp>\purix-verify-XXXX\node_modules\typescript\bin\tsc'   (code MODULE_NOT_FOUND)
// although the parent process finds that same file (locateTool uses existsSync). So the question is why a CHILD node cannot open a
// file through the node_modules junction of the verification copy. This script tries the usual suspects one at a time and prints a
// table. It changes nothing in the repo; it works in two temp folders and removes them. Run from the repo root:
//   node --import tsx scripts/diagnose-sandbox.ts
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync, existsSync, realpathSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "../packages/core/src/platform/spawn_sync.ts";
import { sandboxEnv } from "../packages/core/src/sandbox/sandbox_env.ts";
import { resolveRealNodeModules } from "../packages/core/src/test-support/real_node_modules.ts";

const show = (title: string, v: unknown) => console.log(`\n=== ${title}\n${typeof v === "string" ? v : JSON.stringify(v, null, 2)}`);
const one = (s: string) => s.trim().split(/\r?\n/).filter(Boolean).slice(0, 2).join(" | ").slice(0, 300);
const err = (e: unknown) => (e instanceof Error ? `${(e as NodeJS.ErrnoException).code ?? ""} ${e.message}`.slice(0, 300) : String(e));

show("machine", { platform: process.platform, node: process.version, execPath: process.execPath, tmpdir: tmpdir(), cwd: process.cwd(), purixEnv: Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase().startsWith("PURIX_"))) });
const realModules = resolveRealNodeModules("typescript");
show("node_modules that holds typescript", realModules ?? "NOT FOUND");
if (!realModules) process.exit(1);
const realTsc = realpathSync(join(realModules, "typescript", "bin", "tsc"));
show("real path of tsc", realTsc);

const made: string[] = [];
function junctionIn(parent: string, label: string): string {
  mkdirSync(parent, { recursive: true });
  const dir = mkdtempSync(join(parent, "purix-diag-"));
  made.push(dir);
  symlinkSync(realModules!, join(dir, "node_modules"), "junction");
  show(`junction made (${label})`, join(dir, "node_modules") + "  ->  " + realModules);
  return dir;
}

const safeEnv = (home: string) => sandboxEnv({ home });
const rows: Record<string, string>[] = [];
function trial(where: string, how: string, run: () => string) {
  let out: string;
  try { out = run(); } catch (e) { out = "THREW " + err(e); }
  rows.push({ where, how, result: out });
}

const spots: [string, string][] = [
  ["system temp (C:)", junctionIn(tmpdir(), "system temp")],
  ["next to the repo", junctionIn(join(process.cwd(), ".diag-tmp"), "next to the repo")],
];
for (const [where, dir] of spots) {
  const viaJunction = join(dir, "node_modules", "typescript", "bin", "tsc");
  trial(where, "parent existsSync(tsc via junction)", () => String(existsSync(viaJunction)));
  trial(where, "parent statSync(tsc via junction)", () => `isFile=${statSync(viaJunction).isFile()}`);
  trial(where, "parent realpathSync(tsc via junction)", () => realpathSync(viaJunction));
  trial(where, "node's own execFileSync, full env, junction path", () => one(execFileSync(process.execPath, [viaJunction, "--version"], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })));
  trial(where, "plain spawnSync, full env, junction path", () => { const r = spawnSync(["node", viaJunction, "--version"], { cwd: dir, stdout: "pipe", stderr: "pipe" }); return `exit ${r.exitCode}: ${one(r.stdout.toString() + r.stderr.toString())}`; });
  trial(where, "plain spawnSync, sandbox env, junction path", () => { const r = spawnSync(["node", viaJunction, "--version"], { cwd: dir, env: safeEnv(dir), stdout: "pipe", stderr: "pipe" }); return `exit ${r.exitCode}: ${one(r.stdout.toString() + r.stderr.toString())}`; });
  trial(where, "SUPERVISED spawn, sandbox env, junction path (what the sandbox does)", () => { const r = spawnSync(["node", viaJunction, "--version"], { cwd: dir, env: safeEnv(dir), stdout: "pipe", stderr: "pipe", treeKill: true }); return `exit ${r.exitCode}${r.stopped ? " stopped=" + r.stopped : ""}: ${one(r.stdout.toString() + r.stderr.toString())}`; });
  trial(where, "SUPERVISED spawn, sandbox env, REAL path of tsc (no junction in the path)", () => { const r = spawnSync(["node", realTsc, "--version"], { cwd: dir, env: safeEnv(dir), stdout: "pipe", stderr: "pipe", treeKill: true }); return `exit ${r.exitCode}${r.stopped ? " stopped=" + r.stopped : ""}: ${one(r.stdout.toString() + r.stderr.toString())}`; });
  trial(where, "child node: fs.statSync(tsc via junction)", () => one(execFileSync(process.execPath, ["-e", `try{console.log("ok isFile="+require("fs").statSync(${JSON.stringify(viaJunction)}).isFile())}catch(e){console.log("FAIL "+e.code+" "+e.message)}`], { cwd: dir, env: safeEnv(dir), encoding: "utf8" })));
  trial(where, "child node: fs.readdirSync(junction folder)", () => one(execFileSync(process.execPath, ["-e", `try{console.log("ok "+require("fs").readdirSync(${JSON.stringify(join(dir, "node_modules"))}).length+" entries")}catch(e){console.log("FAIL "+e.code+" "+e.message)}`], { cwd: dir, env: safeEnv(dir), encoding: "utf8" })));
}

console.log("\n=== results (where | how | result)");
for (const r of rows) console.log(`${r.where.padEnd(18)} | ${r.how.padEnd(76)} | ${r.result}`);

for (const d of made) { try { rmSync(d, { recursive: true, force: true }); } catch { /* temp */ } }
try { rmSync(join(process.cwd(), ".diag-tmp"), { recursive: true, force: true }); } catch { /* temp */ }
show("check", existsSync(join(realModules, "typescript", "bin", "tsc")) ? "real node_modules\\typescript still intact after cleanup" : "!!! real node_modules\\typescript is GONE after cleanup: removing a junction deleted its target");
