// scripts/semgrep-real-run.ts: round 5, session T (S4.10, task 5). Installs Semgrep through the tools broker (the shipped, hash-locked
// catalog entry, real pip, real network) and runs it for real, report-only, on a sample project with LOCAL rule files.
//
//   node --import tsx scripts/semgrep-real-run.ts                 install (if needed) then run with the network blocked (Linux: unshare -n)
//   node --import tsx scripts/semgrep-real-run.ts --keep DIR      reuse DIR as the project folder (the install is kept there)
//   node --import tsx scripts/semgrep-real-run.ts --online        run without blocking the network (to compare)
//
// What it shows: the pinned version really installs and really runs; with `--metrics=off`, `--disable-version-check` and rule files that
// are local, a run with NO network at all still completes (so nothing it needs is fetched), and the counts it finds on the sample.
// WHAT THIS DOES NOT SHOW: a corpus-level false-positive rate (the sample is 3 files and the rules are two small ones written for this
// script); Semgrep's behaviour with registry rules or a logged-in user (never used here); Windows (Semgrep has no native Windows build, and
// the catalog entry says so); any Purix gate using Semgrep (no code calls it yet; this only proves the tool works as installed).
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installTool, locateTool } from "../packages/core/src/tools/broker.js";
import { shippedCatalog } from "../packages/core/src/tools/catalog.js";

const argv = process.argv.slice(2);
const keep = argv.includes("--keep") ? argv[argv.indexOf("--keep") + 1]! : undefined;
const online = argv.includes("--online");
const dir = keep ?? mkdtempSync(join(tmpdir(), "purix-semgrep-real-"));
mkdirSync(dir, { recursive: true });

const deps = {
  baseDir: dir,
  catalog: shippedCatalog(),
  platform: process.platform as "linux" | "darwin",
  audit: { record: () => {} },
  consent: { confirmInstall: () => Promise.resolve(true) },
  now: () => new Date(),
};
const t0 = Date.now();
const inst = await installTool(deps as never, "semgrep");
if (!inst.ok) { console.log(`install refused: ${inst.reason}: ${inst.message}`); process.exit(2); }
const loc = locateTool(deps as never, "semgrep");
if (!loc) { console.log("installed but not found by locateTool"); process.exit(2); }
console.log(`install: ok in ${Date.now() - t0} ms (alreadyInstalled=${"alreadyInstalled" in inst ? String(inst.alreadyInstalled) : "?"}); binary under ${loc.toolHome}`);
const version = execFileSync(loc.command[0]!, ["--version", "--disable-version-check"], { encoding: "utf8", env: { ...process.env, SEMGREP_ENABLE_VERSION_CHECK: "0", SEMGREP_SEND_METRICS: "off" } }).trim();
console.log(`semgrep --version: ${version}`);

const proj = join(dir, "sample");
mkdirSync(proj, { recursive: true });
writeFileSync(join(proj, "app.py"), 'import subprocess\n\ndef run(cmd):\n    return subprocess.call(cmd, shell=True)\n\ndef safe(cmd):\n    return subprocess.call([cmd])\n\nresult = eval(input())\n');
writeFileSync(join(proj, "app.js"), 'const x = eval(process.argv[2]);\nconsole.log(x);\nfunction ok() { return JSON.parse("{}"); }\n');
writeFileSync(join(proj, "clean.py"), "def add(a, b):\n    return a + b\n");
writeFileSync(join(dir, "rules.yml"), `rules:
  - id: purix-sample-shell-true
    languages: [python]
    severity: WARNING
    message: subprocess call with shell=True
    pattern: subprocess.call(..., shell=True)
  - id: purix-sample-eval-py
    languages: [python]
    severity: ERROR
    message: eval of a dynamic value
    pattern: eval(...)
  - id: purix-sample-eval-js
    languages: [javascript]
    severity: ERROR
    message: eval of a dynamic value
    pattern: eval(...)
`);
// Observed in this session (semgrep 1.186.0, Linux): ONE rule with languages: [python, javascript] and the pattern eval(...) matched the
// JavaScript eval but not the Python one on this sample, while two single-language rules matched both. Reproduced by the second run below.
writeFileSync(join(dir, "rules-multilang.yml"), `rules:
  - id: purix-sample-eval-both
    languages: [python, javascript]
    severity: ERROR
    message: eval of a dynamic value
    pattern: eval(...)
`);

const base = [loc.command[0]!, "--config", join(dir, "rules.yml"), "--metrics=off", "--disable-version-check", "--json", "--quiet", "--no-git-ignore", proj];
const useUnshare = !online && process.platform === "linux";
const cmd = useUnshare ? ["unshare", "-n", ...base] : base;
const t1 = Date.now();
const r = spawnSync(cmd[0]!, cmd.slice(1), { encoding: "utf8", env: { ...process.env, SEMGREP_SEND_METRICS: "off", SEMGREP_ENABLE_VERSION_CHECK: "0", HOME: join(dir, "home") } });
console.log(`run: ${useUnshare ? "network BLOCKED (unshare -n)" : "network not blocked"}, exit ${r.status}, ${Date.now() - t1} ms`);
if (r.status !== 0 && r.status !== 1) { console.log(`stderr: ${r.stderr.slice(0, 600)}`); process.exit(3); }
const out = JSON.parse(r.stdout) as { results: { check_id: string; path: string; start: { line: number } }[]; errors: unknown[] };
const byRule = new Map<string, number>();
for (const f of out.results) byRule.set(f.check_id.split(".").pop()!, (byRule.get(f.check_id.split(".").pop()!) ?? 0) + 1);
console.log(`findings: ${out.results.length} (${[...byRule].map(([k, v]) => `${k}=${v}`).join(", ")}), errors: ${out.errors.length}`);
for (const f of out.results) console.log(`  ${f.path.replace(dir, "")}:${f.start.line} ${f.check_id.split(".").pop()}`);
{
  const m = spawnSync(cmd[0]!, [...cmd.slice(1)].map((a) => (a === join(dir, "rules.yml") ? join(dir, "rules-multilang.yml") : a)), { encoding: "utf8", env: { ...process.env, SEMGREP_SEND_METRICS: "off", SEMGREP_ENABLE_VERSION_CHECK: "0", HOME: join(dir, "home") } });
  const mo = JSON.parse(m.stdout) as { results: { path: string }[] };
  console.log(`one multi-language eval rule (python+javascript) matched: ${mo.results.map((f) => f.path.replace(dir, "")).join(", ") || "nothing"}  (the two single-language rules above matched app.js and app.py)`);
}
console.log("expected on the sample: 3 findings: app.py shell=True (line 4) and eval (line 9), app.js eval (line 1); clean.py nothing; the safe() call is not flagged");
