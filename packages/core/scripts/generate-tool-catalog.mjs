// packages/core/scripts/generate-tool-catalog.mjs
//
// Regenerates src/tools/catalog_data.ts from src/tools/catalog_manifest.json (ADR-060 D2).
// Needs network, `uv` (for universal pip locks) and `npm`. Run it only when changing the catalog,
// then review the diff: a lock change IS a supply-chain change.
//
//   node scripts/generate-tool-catalog.mjs                 (regenerate every entry)
//   node scripts/generate-tool-catalog.mjs --only eslint   (only the named ids; every other entry
//                                                           stays byte-identical, so adding a tool
//                                                           never silently re-resolves an existing lock)
//
// pip entries:  uv pip compile --universal --python-version 3.10 --generate-hashes
//               ("universal" keeps Windows-only and old-Python-only dependencies, with hashes)
// npm entries:  npm install --package-lock-only --ignore-scripts  (lockfile carries sha512 integrity)
// pip + npmRuntime (pyright): the npm package the Python tool downloads for itself at run time gets its own package.json and
//               package-lock.json (runtime.package.json, runtime.package-lock.json), so the broker installs it from a lock with sha512 integrity.
// release-binary entries (Gitleaks, OSV-Scanner): the manifest lists, per "<platform>-<arch>", the pinned url, the archive kind and the
//               member to unpack. This script DOWNLOADS each file once, computes its sha256 and byte size itself, and writes
//               files["release.lock.json"]. It never copies a hash from a checksums file; read the release page and compare by eye.
//               `releasedAt` for these entries comes from the manifest (the release page's date), because there is no registry to ask.
// semgrep:      a plain pip-venv entry (platforms linux and darwin only: Semgrep ships no Windows wheel). `--only semgrep` rebuilds it with
//               the same universal lock as every pip entry; no special case is needed. Checked in round 5: regenerating on 2026-11-30
//               reproduced the committed lock line for line EXCEPT one transitive package (uvicorn 0.54.0 -> 0.55.0, released after the lock
//               was written). That is the resolver picking up new upstream releases, which is why the committed lock is never regenerated
//               without a reason, and why `--only` leaves every other entry byte-identical.
// lockedAsOf:   (round 6) optional per entry, an ISO timestamp. pip entries pass it to `uv pip compile --exclude-newer`, npm entries to
//               `npm install --before`, so regenerating an entry re-resolves the world as it was on that date and reproduces the committed
//               lock instead of picking up upstream releases made since. Measured on 2026-11-30: without it a fresh resolve moved pyright
//               (nodeenv), semgrep (uvicorn), pip-audit (9 packages), jest (29), eslint (5) and mocha (4). Each date below is the latest
//               day on which a fresh resolve still reproduced the committed lock byte for byte. To take newer upstream releases on purpose,
//               raise the date, regenerate with --only, and review the lock diff. vitest has none: npm 10.9.9 crashed on it ("edgesOut"),
//               so no date could be checked.
// releasedAt:   PyPI: earliest upload time of that version; npm: registry `time` map.
//
// hashLockFiles() below MUST match catalog.ts; catalog.test.ts recomputes every hash from the
// committed data and fails if they ever diverge.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
/** The resolve cutoff of an entry (see lockedAsOf above): uv --exclude-newer, or npm --before. Empty when the entry has none. */
function cutoffArgs(m, tool) {
  if (m.lockedAsOf === undefined) return [];
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(m.lockedAsOf) || Number.isNaN(Date.parse(m.lockedAsOf))) throw new Error(`${m.id}: lockedAsOf must look like 2026-10-29T00:00:00Z`);
  return tool === "uv" ? ["--exclude-newer", m.lockedAsOf] : [`--before=${m.lockedAsOf}`];
}

const manifest = JSON.parse(readFileSync(join(here, "../src/tools/catalog_manifest.json"), "utf-8"));

function hashLockFiles(files) {
  const h = createHash("sha256");
  for (const name of Object.keys(files).sort()) {
    h.update(name);
    h.update("\0");
    h.update(files[name]);
    h.update("\0");
  }
  return h.digest("hex");
}

async function pypiReleasedAt(pkg, version) {
  const res = await fetch(`https://pypi.org/pypi/${pkg}/${version}/json`);
  if (!res.ok) throw new Error(`PyPI ${pkg}@${version}: HTTP ${res.status}`);
  const json = await res.json();
  const times = json.urls.map((u) => u.upload_time_iso_8601).sort();
  if (times.length === 0) throw new Error(`PyPI ${pkg}@${version}: no files`);
  return times[0];
}

async function downloadHash(url) {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  return { sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length };
}

const onlyIdx = process.argv.indexOf("--only");
const only = onlyIdx === -1 ? null : new Set((process.argv[onlyIdx + 1] ?? "").split(",").filter(Boolean));
const dataPath = join(here, "../src/tools/catalog_data.ts");
const DATA_MARK = "export const CATALOG_DATA: CatalogEntry[] = ";
let existing = new Map();
if (only) {
  if (only.size === 0) throw new Error("--only needs a comma-separated list of ids");
  const text = readFileSync(dataPath, "utf-8");
  const start = text.indexOf(DATA_MARK) + DATA_MARK.length;
  const end = text.lastIndexOf("];");
  existing = new Map(JSON.parse(text.slice(start, end + 1)).map((e) => [e.id, e]));
  for (const id of only) if (!manifest.some((m) => m.id === id)) throw new Error(`--only ${id}: not in catalog_manifest.json`);
}

const out = [];
for (const m of manifest) {
  if (only && !only.has(m.id)) {
    const kept = existing.get(m.id);
    if (!kept) throw new Error(`${m.id} is in the manifest but not in catalog_data.ts; include it in --only`);
    out.push(kept);
    continue;
  }
  const dir = mkdtempSync(join(tmpdir(), `purix-cat-${m.id}-`));
  let files;
  let releasedAt;
  const { release, lockedAsOf: _lockedAsOf, ...entryFields } = m; // lockedAsOf steers the resolve and is not shipped
  if (m.method === "release-binary") {
    if (!release || typeof release !== "object") throw new Error(`${m.id}: a release-binary entry needs a "release" map in the manifest`);
    if (typeof m.releasedAt !== "string") throw new Error(`${m.id}: a release-binary entry needs "releasedAt" in the manifest (the release page's date)`);
    const assets = {};
    for (const key of Object.keys(release).sort()) {
      const a = release[key];
      const { sha256, size } = await downloadHash(a.url);
      assets[key] = { url: a.url, sha256, size, archive: a.archive, ...(a.member ? { member: a.member } : {}) };
      console.log(`  ${m.id} ${key}: ${size} bytes sha256 ${sha256}`);
    }
    files = { "release.lock.json": JSON.stringify({ schema: 1, assets }, null, 2) + "\n" };
    releasedAt = m.releasedAt;
  } else if (m.method === "pip-venv") {
    writeFileSync(join(dir, "in.txt"), [`${m.package}==${m.version}`, ...(m.alsoInstall ?? [])].join("\n") + "\n"); // alsoInstall: exact pins locked in the same venv (a plugin the tool needs)
    execFileSync("uv", ["pip", "compile", "-q", "--universal", "--python-version", "3.10", "--generate-hashes", "--no-header", "--no-annotate", ...cutoffArgs(m, "uv"), join(dir, "in.txt"), "-o", join(dir, "requirements.txt")], { stdio: "inherit" });
    files = { "requirements.txt": readFileSync(join(dir, "requirements.txt"), "utf-8").replace(/\r\n/g, "\n") };
    releasedAt = await pypiReleasedAt(m.package, m.version);
    if (m.npmRuntime) {
      const rt = join(dir, "rt");
      mkdirSync(rt);
      writeFileSync(join(rt, "package.json"), JSON.stringify({ name: `purix-runtime-${m.id}`, version: "1.0.0", private: true, dependencies: { [m.npmRuntime.package]: m.npmRuntime.version } }, null, 2) + "\n");
      execFileSync("npm", ["install", "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: rt, stdio: "inherit" });
      files["runtime.package.json"] = readFileSync(join(rt, "package.json"), "utf-8");
      files["runtime.package-lock.json"] = readFileSync(join(rt, "package-lock.json"), "utf-8");
    }
  } else {
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: `purix-tool-${m.id}`, version: "1.0.0", private: true, dependencies: { [m.package]: m.version } }, null, 2) + "\n");
    execFileSync("npm", ["install", "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund", ...cutoffArgs(m, "npm")], { cwd: dir, stdio: "inherit" });
    files = {
      "package.json": readFileSync(join(dir, "package.json"), "utf-8"),
      "package-lock.json": readFileSync(join(dir, "package-lock.json"), "utf-8"),
    };
    const time = JSON.parse(execFileSync("npm", ["view", `${m.package}@${m.version}`, "time", "--json"], { encoding: "utf-8" }));
    releasedAt = time[m.version];
    if (!releasedAt) throw new Error(`npm ${m.package}@${m.version}: no release time`);
  }
  out.push({ ...entryFields, releasedAt, files, lockSha256: hashLockFiles(files) });
  console.log(`${m.id}@${m.version}: ${Object.keys(files).join(", ")} released ${releasedAt}`);
}

const header = `// packages/core/src/tools/catalog_data.ts
//
// GENERATED by scripts/generate-tool-catalog.mjs from catalog_manifest.json. Do not edit by hand.
// A change here is a supply-chain change: review the diff of every lock text (ADR-060 D2/D3).
import type { CatalogEntry } from "./types.js";

export const CATALOG_DATA: CatalogEntry[] = `;
writeFileSync(dataPath, header + JSON.stringify(out, null, 2) + ";\n");
console.log(`wrote ${out.length} entries`);
