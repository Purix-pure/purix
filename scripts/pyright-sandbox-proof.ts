// scripts/pyright-sandbox-proof.ts: round 7, session "S" (S6.13 proof). Report-only.
//
//   node --import tsx scripts/pyright-sandbox-proof.ts [--keep DIR]
//
// Installs pyright through the shipped, hash-locked tools broker (real pip and npm, real network), then runs the Python provider's
// `verify` through the REAL sandbox (bubblewrap on Linux, network unshared by the sandbox itself) on a file with a type error and on a
// clean file. It prints the isolation the run really had, the PYRIGHT_PYTHON_CACHE_DIR the provider chose, and whether the pinned
// runtime folder was written to.
// WHAT THIS DOES NOT SHOW: macOS or Windows; a machine whose Node is absent from the sandbox PATH if the sandbox exposes the host Node
// (the script says which node the run could see); more than two sample files.
import { mkdirSync, mkdtempSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installTool, locateTool } from "../packages/core/src/tools/broker.js";
import { shippedCatalog } from "../packages/core/src/tools/catalog.js";
import { pythonProvider } from "../packages/core/src/language/providers/python.js";
import { runIsolatedOrNotInstalled } from "../packages/core/src/language/provider-kit.js";

const argv = process.argv.slice(2);
const keep = argv.includes("--keep") ? argv[argv.indexOf("--keep") + 1]! : undefined;
const dir = keep ?? mkdtempSync(join(tmpdir(), "purix-pyright-proof-"));
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "requirements.txt"), "\n");
writeFileSync(join(dir, "bad.py"), 'def add(a: int, b: int) -> int:\n    return a + b\n\nx: str = add(1, 2)\n');
writeFileSync(join(dir, "good.py"), 'def add(a: int, b: int) -> int:\n    return a + b\n\nx: int = add(1, 2)\n');

const deps = { baseDir: dir, catalog: shippedCatalog(), platform: process.platform as "linux" | "darwin", audit: { record: () => {} }, consent: { confirmInstall: () => Promise.resolve(true) }, now: () => new Date() };
const t0 = Date.now();
const inst = await installTool(deps as never, "pyright");
if (!inst.ok) { console.log(`install refused: ${inst.reason}: ${inst.message}`); process.exit(2); }
const loc = locateTool(deps as never, "pyright");
if (!loc) { console.log("installed but not found"); process.exit(2); }
console.log(`install ok in ${Date.now() - t0} ms; tool home ${loc.toolHome}`);
console.log(`runtime cache the provider will use: ${loc.env?.["PYRIGHT_PYTHON_CACHE_DIR"] ?? "(none: old fallback folder)"}`);

const snapshot = (root: string): string => {
  const out: string[] = [];
  const walk = (d: string): void => { for (const n of readdirSync(d)) { const p = join(d, n); const s = statSync(p); out.push(`${p}:${s.size}:${Math.floor(s.mtimeMs)}`); if (s.isDirectory()) walk(p); } };
  try { walk(root); } catch { /* none */ }
  return out.sort().join("\n");
};
const before = snapshot(loc.toolHome);

let lastIsolation = "?";
const spy = ((command: string[], o: Parameters<typeof runIsolatedOrNotInstalled>[1]) => {
  const r = runIsolatedOrNotInstalled(command, o);
  lastIsolation = "isolation" in r ? String(r.isolation) : "not run";
  return r;
}) as typeof runIsolatedOrNotInstalled;

for (const f of ["bad.py", "good.py"]) {
  const t = Date.now();
  const r = pythonProvider.verify([f], dir, spy);
  const reason = String((r as { reason?: string }).reason ?? "").split("\n").find((l) => l.includes("error")) ?? "";
  console.log(`${f}: status=${r.status} isolation=${lastIsolation} in ${Date.now() - t} ms${reason ? `\n  first error line: ${reason.trim().slice(0, 200)}` : ""}`);
}
console.log(`pinned runtime folder changed during the runs: ${snapshot(loc.toolHome) !== before ? "YES" : "no"}`);
