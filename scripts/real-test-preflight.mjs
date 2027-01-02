#!/usr/bin/env node
// scripts/real-test-preflight.mjs: run this BEFORE any real-agent or real-user test. Read-only: it changes nothing.
//
//   node scripts/real-test-preflight.mjs            local checks only (no network)
//   node scripts/real-test-preflight.mjs --npm      also ask the npm registry what is published (needs internet)
//
// Each line is PASS, WARN or FAIL. Exit 1 if any FAIL. It exists because these things silently spoil a real test:
//   - the folder is missing files the handoff says exist (the overlay was not fully included),
//   - the `purix` an agent will launch is not the one you think (published package vs your build),
//   - the version string says "beta.5" for two different pieces of code (npm never reuses a version),
//   - MCP approval was switched off in this window,
//   - the support table claims a row that has no real version.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const withNpm = process.argv.includes("--npm");
const isWin = process.platform === "win32";
let fails = 0;
const say = (s, name, detail = "") => { if (s === "FAIL") fails++; console.log(`${s.padEnd(4)} ${name}${detail ? `\n       ${String(detail).split("\n").join("\n       ")}` : ""}`); };
const sh = (cmd, args, opts = {}) => { const r = spawnSync(cmd, args, { encoding: "utf8", cwd: root, shell: isWin, timeout: 60000, ...opts }); return { code: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim() }; };
const readJson = (p) => JSON.parse(readFileSync(join(root, p), "utf8"));

// 1. Node
const [maj, min] = process.versions.node.split(".").map(Number);
say(maj > 22 || (maj === 22 && min >= 13) ? "PASS" : "FAIL", `Node ${process.version} (needs 22.13 or newer)`);

// 2. Build present, version of the local build
const cliJs = join(root, "packages", "cli", "dist", "cli.js");
const localVersion = readJson("packages/cli/package.json").version;
if (!existsSync(cliJs)) say("FAIL", "packages/cli/dist/cli.js exists", 'not built: run "pnpm install --frozen-lockfile" then "pnpm run build"');
else {
  const v = sh(process.execPath, [cliJs, "--version"]);
  say(v.out === localVersion ? "PASS" : "FAIL", `local build prints its package version (${localVersion})`, v.out === localVersion ? "" : `printed "${v.out}"`);
}
const versions = ["core", "mcp-server", "cli"].map((p) => readJson(`packages/${p}/package.json`).version);
say(new Set(versions).size === 1 ? "PASS" : "FAIL", "the three packages carry one version", versions.join(", "));

// 3. Files the handoff says exist
const missing = [];
for (const f of ["benchmark/corpus/plan.json", "benchmark/corpus/README.md", "docs/real-client-runs/codex.md", "docs/internal/history/USER-TEST-PROMPT.md", "scripts/real-agent-kit.mjs", "scripts/e2e-corpus.mjs"]) if (!existsSync(join(root, f))) missing.push(f);
let cases = 0;
try { cases = readdirSync(join(root, "benchmark", "corpus", "tasks")).length; } catch { /* reported below */ }
if (cases < 29) missing.push(`benchmark/corpus/tasks (${cases} case folders, the handoff says 29)`);
say(missing.length ? "FAIL" : "PASS", "overlay files are present", missing.length ? `missing: ${missing.join("; ")}\n"pnpm run e2e-corpus:test" and test:all stage eval-preparation fail without them` : "");

// 4. Which `purix` will an agent launch?
const finder = isWin ? sh("where.exe", ["purix"]) : sh("which", ["-a", "purix"]);
const found = finder.code === 0 ? finder.out.split(/\r?\n/).filter(Boolean) : [];
if (found.length === 0) say("WARN", "a `purix` is on PATH", "none found. An agent config that says `purix mcp-serve` will fail to start. Install @purix/cli globally or put your launcher first on PATH (guide, Part 1).");
else {
  const first = found[0];
  const v = sh("purix", ["--version"]);
  let kind = "unknown";
  try {
    const real = realpathSync(first);
    const text = existsSync(first) && /\.(cmd|bat)$|^[^.]*$/i.test(first) ? readFileSync(first, "utf8").slice(0, 2000) : "";
    if (real.startsWith(root) || text.includes(root) || text.toLowerCase().includes(root.toLowerCase())) kind = "YOUR LOCAL BUILD (Option B)";
    else if (/node_modules[\\/]@purix[\\/]cli/.test(real) || /node_modules[\\/]@purix[\\/]cli/.test(text) || /npm/i.test(first)) kind = "an npm install (Option A, published package)";
  } catch { /* leave unknown */ }
  say(v.out === localVersion ? "PASS" : "WARN", `first purix on PATH: ${first}`, `prints ${v.out}; looks like: ${kind}${found.length > 1 ? `\nalso on PATH, shadowed: ${found.slice(1).join(" | ")}` : ""}${v.out === localVersion ? "\nSame version string does NOT prove same code: compare with --npm below." : `\nlocal build is ${localVersion}: you are NOT testing your build.`}`);
}

// 5. git
const branch = sh("git", ["rev-parse", "--abbrev-ref", "HEAD"]);
if (branch.code !== 0) say("FAIL", "folder is a git repository", "run: git init; git add -A; git commit -m \"test baseline\"");
else {
  const dirty = sh("git", ["status", "--porcelain"]).out.split("\n").filter(Boolean).length;
  say(/^purix-test/.test(branch.out) ? "PASS" : "WARN", `git branch: ${branch.out}`, /^purix-test/.test(branch.out) ? `${dirty} changed file(s) now` : "the guide says test on a branch named purix-test");
}

// 6. approval must not be switched off
say(process.env.PURIX_MCP_AUTO_APPROVE ? "FAIL" : "PASS", "PURIX_MCP_AUTO_APPROVE is not set", process.env.PURIX_MCP_AUTO_APPROVE ? "it skips every approval: a test with it set tests nothing about the gate" : "");

// 7. support table rows
try {
  const bad = (readJson("docs/client-runs.json").runs ?? []).filter((r) => typeof r.version !== "string" || /^\s*$|^<.*>$/.test(r.version) || /^0\.\d+\.\d+-beta\.\d+$/.test(r.version));
  const placeholder = existsSync(join(root, "docs", "CLIENT_SUPPORT.md")) && /<the version text>/.test(readFileSync(join(root, "docs", "CLIENT_SUPPORT.md"), "utf8"));
  say(bad.length || placeholder ? "WARN" : "PASS", "client-runs.json / CLIENT_SUPPORT.md hold no placeholder version", [placeholder ? 'docs/CLIENT_SUPPORT.md still shows "<the version text>" for a row marked Supported' : "", ...bad.map((r) => `${r.client} row: version "${r.version}" looks like Purix's version, not the agent's`)].filter(Boolean).join("\n"));
} catch (e) { say("WARN", "docs/client-runs.json readable", e.message); }

// 8. the registry (optional)
if (!withNpm) console.log("\n(not checked: what npm holds. Add --npm.)");
else {
  const tags = {};
  let reached = true;
  for (const p of ["core", "mcp-server", "cli"]) {
    const r = sh("npm", ["view", `@purix/${p}`, "versions", "dist-tags", "--json"]);
    try { tags[p] = JSON.parse(r.out); } catch { reached = false; say("WARN", `npm view @purix/${p}`, `could not read the registry: ${r.out.slice(0, 200)}`); }
  }
  if (reached) {
    const published = ["core", "mcp-server", "cli"].filter((p) => tags[p].versions.includes(localVersion));
    say(published.length ? "WARN" : "PASS", `${localVersion} is ${published.length ? "ALREADY on npm for " + published.join(", ") : "not on npm yet"}`, published.length ? "npm never reuses a version. If you changed code since that publish, the published package and your build are different code under one version string. Bump (pnpm run version-set <next>) before a release." : "");
    const latest = new Set(["core", "mcp-server", "cli"].map((p) => tags[p]["dist-tags"].latest));
    const beta = new Set(["core", "mcp-server", "cli"].map((p) => tags[p]["dist-tags"].beta));
    say(latest.size === 1 && beta.size === 1 ? "PASS" : "WARN", "dist-tags agree across the three packages", ["core", "mcp-server", "cli"].map((p) => `${p}: latest=${tags[p]["dist-tags"].latest} beta=${tags[p]["dist-tags"].beta}`).join("\n"));
    console.log("\nTo see whether published and local differ: npm pack @purix/cli@" + localVersion + " in an empty folder, extract it, and run  diff -rq package/dist <repo>/packages/cli/dist");
  }
}
console.log(fails ? `\npreflight: ${fails} FAIL. Fix before a real test.` : "\npreflight: no FAIL (WARN lines still matter).");
process.exit(fails ? 1 : 0);
