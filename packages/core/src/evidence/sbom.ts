// src/evidence/sbom.ts
//
// S6.6: a software bill of materials for the evidence export, built from the lock files that are already in the project.
//
// FORMAT: CycloneDX 1.6, JSON (bomFormat "CycloneDX", specVersion "1.6"). 1.6 is the version Ecma International standardised as
// ECMA-424 (June 2024) and the one most consumers read; the OWASP library now also ships a 1.7 schema, which this does not use.
// SPDX is the other standard format and is not produced.
//
// WHAT IS READ (project root only; a lock file is the source of exact versions, so nothing is guessed from a manifest):
//   package-lock.json (v2 and v3), pnpm-lock.yaml (the `packages:` section), yarn.lock (v1), requirements.txt (exact `==` pins),
//   poetry.lock and uv.lock (`[[package]]` blocks).
// WHAT IS NOT: Cargo.lock, go.sum, Gemfile.lock, composer.lock, ... are named in `notRead`. The dependency GRAPH (which package
// needs which) is not written, only the flat component list. An unpinned requirement is listed in `notPinned`, never invented.
// Nothing is fetched: a licence appears only when the lock file itself carries one (package-lock.json does). It is deterministic
// for the same inputs and timestamp.
import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { PURIX_VERSION } from "../version.js";

export const SBOM_FORMAT = "CycloneDX";
export const SBOM_SPEC_VERSION = "1.6";

export interface SbomHash { alg: "SHA-512" | "SHA-256" | "SHA-1"; content: string }
export interface SbomComponent {
  type: "library";
  "bom-ref": string;
  name: string;
  version: string;
  purl: string;
  hashes?: SbomHash[];
  licenses?: { expression: string }[];
}
export interface Sbom {
  bomFormat: typeof SBOM_FORMAT;
  specVersion: typeof SBOM_SPEC_VERSION;
  serialNumber: string;
  version: 1;
  metadata: { timestamp: string; tools: { components: { type: "application"; name: string; version: string }[] }; component?: { type: "application"; name: string; version?: string } };
  components: SbomComponent[];
}
export interface SbomResult {
  bom: Sbom;
  /** The lock files that were read. */
  sources: string[];
  /** Lock files of other ecosystems that exist and were NOT read. */
  notRead: string[];
  /** Requirements without an exact `==` pin. */
  notPinned: string[];
  /** Lock files that could not be read or parsed. */
  problems: string[];
  /** One plain sentence for the person. */
  summary: string;
}

export function purlFor(kind: "npm" | "pypi", name: string, version: string): string {
  if (kind === "npm") return `pkg:npm/${name.replace(/^@/, "%40")}@${version}`;
  return `pkg:pypi/${name.toLowerCase().replace(/[-_.]+/g, "-")}@${version}`;
}

function integrityHash(s: string | undefined): SbomHash[] | undefined {
  const m = s ? /^sha(512|256|1)-([A-Za-z0-9+/=]+)$/.exec(s.trim()) : null;
  if (!m) return undefined;
  const alg = (m[1] === "512" ? "SHA-512" : m[1] === "256" ? "SHA-256" : "SHA-1") as SbomHash["alg"];
  return [{ alg, content: Buffer.from(m[2]!, "base64").toString("hex") }];
}

type Raw = { kind: "npm" | "pypi"; name: string; version: string; hashes?: SbomHash[]; license?: string };

function fromPackageLock(text: string): Raw[] {
  const j = JSON.parse(text) as { packages?: Record<string, { version?: string; integrity?: string; license?: unknown; link?: boolean }> };
  if (!j.packages || typeof j.packages !== "object") throw new Error('no "packages" map (lockfileVersion 2 or 3 is needed)');
  const out: Raw[] = [];
  for (const [key, p] of Object.entries(j.packages)) {
    if (key === "" || p.link === true || typeof p.version !== "string") continue;
    const i = key.lastIndexOf("node_modules/");
    if (i < 0) continue;
    const hashes = integrityHash(p.integrity);
    out.push({ kind: "npm", name: key.slice(i + "node_modules/".length), version: p.version, ...(hashes ? { hashes } : {}), ...(typeof p.license === "string" ? { license: p.license } : {}) });
  }
  return out;
}

function splitNameVersion(spec: string): { name: string; version: string } | null {
  const s = spec.replace(/\(.*$/, "").replace(/^\//, "");
  const at = s.lastIndexOf("@");
  if (at > 0) return { name: s.slice(0, at), version: s.slice(at + 1) };
  const slash = s.lastIndexOf("/"); // pnpm v5: /name/1.2.3
  return slash > 0 ? { name: s.slice(0, slash), version: s.slice(slash + 1) } : null;
}

function fromPnpmLock(text: string): Raw[] {
  const out: Raw[] = [];
  let inPackages = false;
  let cur: Raw | null = null;
  for (const line of text.split(/\r?\n/)) {
    if (/^\S/.test(line)) { inPackages = /^packages:\s*$/.test(line); cur = null; continue; }
    if (!inPackages) continue;
    const key = /^ {2}(?:'([^']+)'|"([^"]+)"|([^\s'":][^:]*)):\s*$/.exec(line);
    if (key) {
      const nv = splitNameVersion((key[1] ?? key[2] ?? key[3] ?? "").trim());
      cur = nv ? { kind: "npm", name: nv.name, version: nv.version } : null;
      if (cur) out.push(cur);
      continue;
    }
    const integ = cur ? /integrity:\s*(sha\d+-[A-Za-z0-9+/=]+)/.exec(line) : null;
    if (cur && integ) { const h = integrityHash(integ[1]); if (h) cur.hashes = h; }
  }
  return out;
}

function fromYarnLock(text: string): Raw[] {
  const out: Raw[] = [];
  let cur: Raw | null = null;
  for (const line of text.split(/\r?\n/)) {
    if (/^[^\s#]/.test(line) && line.trimEnd().endsWith(":")) {
      const first = line.trimEnd().slice(0, -1).split(",")[0]!.trim().replace(/^"|"$/g, "");
      const at = first.lastIndexOf("@");
      cur = at > 0 ? { kind: "npm", name: first.slice(0, at), version: "" } : null;
      continue;
    }
    if (!cur) continue;
    const v = /^\s{2}version\s+"([^"]+)"/.exec(line);
    if (v) { cur.version = v[1]!; out.push(cur); continue; }
    const i = /^\s{2}integrity\s+(\S+)/.exec(line);
    if (i) { const h = integrityHash(i[1]); if (h) cur.hashes = h; }
  }
  return out.filter((r) => r.version !== "");
}

function fromRequirements(text: string): { raws: Raw[]; notPinned: string[] } {
  const raws: Raw[] = [];
  const notPinned: string[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    let t = lines[i]!.trim();
    if (t === "" || t.startsWith("#") || t.startsWith("-")) continue;
    let block = t;
    while (block.endsWith("\\") && i + 1 < lines.length) { block = block.slice(0, -1) + " " + lines[++i]!.trim(); }
    t = block.replace(/\s+#.*$/, "");
    const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?\s*==\s*([A-Za-z0-9._+!-]+)/.exec(t);
    if (!m) { notPinned.push(t.split(/\s+--hash/)[0]!.trim().split(";")[0]!.trim()); continue; }
    const hashes = [...t.matchAll(/--hash=sha256:([0-9a-f]{64})/g)].map((h) => ({ alg: "SHA-256" as const, content: h[1]! }));
    raws.push({ kind: "pypi", name: m[1]!, version: m[2]!, ...(hashes.length > 0 ? { hashes } : {}) });
  }
  return { raws, notPinned };
}

function fromTomlPackages(text: string): Raw[] {
  const out: Raw[] = [];
  for (const block of text.split(/^\[\[package\]\]\s*$/m).slice(1)) {
    const name = /^name\s*=\s*"([^"]+)"/m.exec(block)?.[1];
    const version = /^version\s*=\s*"([^"]+)"/m.exec(block)?.[1];
    if (name && version) out.push({ kind: "pypi", name, version });
  }
  return out;
}

const OTHER_LOCKS = ["Cargo.lock", "go.sum", "Gemfile.lock", "composer.lock", "Pipfile.lock", "pdm.lock", "bun.lockb", "packages.lock.json", "pubspec.lock", "mix.lock"];

export function buildSbom(baseDir: string, opts: { now?: Date; toolVersion?: string } = {}): SbomResult {
  const now = opts.now ?? new Date();
  const sources: string[] = [];
  const problems: string[] = [];
  let notPinned: string[] = [];
  const raws: Raw[] = [];
  const readers: [string, (t: string) => Raw[]][] = [
    ["package-lock.json", fromPackageLock], ["pnpm-lock.yaml", fromPnpmLock], ["yarn.lock", fromYarnLock], ["poetry.lock", fromTomlPackages], ["uv.lock", fromTomlPackages],
  ];
  for (const [file, parse] of readers) {
    const p = join(baseDir, file);
    if (!existsSync(p)) continue;
    try { const r = parse(readFileSync(p, "utf-8")); raws.push(...r); sources.push(file); } catch (err) { problems.push(`${file} could not be read (${err instanceof Error ? err.message : String(err)})`); }
  }
  const req = join(baseDir, "requirements.txt");
  if (existsSync(req)) {
    try { const r = fromRequirements(readFileSync(req, "utf-8")); raws.push(...r.raws); notPinned = r.notPinned; sources.push("requirements.txt"); } catch (err) { problems.push(`requirements.txt could not be read (${err instanceof Error ? err.message : String(err)})`); }
  }
  const byRef = new Map<string, SbomComponent>();
  for (const r of raws) {
    const purl = purlFor(r.kind, r.name, r.version);
    const prev = byRef.get(purl);
    if (prev) { if (!prev.hashes && r.hashes) prev.hashes = r.hashes; continue; }
    byRef.set(purl, { type: "library", "bom-ref": purl, name: r.kind === "pypi" ? r.name.toLowerCase().replace(/[-_.]+/g, "-") : r.name, version: r.version, purl, ...(r.hashes ? { hashes: r.hashes } : {}), ...(r.license ? { licenses: [{ expression: r.license }] } : {}) });
  }
  const components = [...byRef.values()].sort((a, b) => (a.purl < b.purl ? -1 : a.purl > b.purl ? 1 : 0));

  let root: { name: string; version?: string } | undefined;
  try {
    const pj = JSON.parse(readFileSync(join(baseDir, "package.json"), "utf-8")) as { name?: unknown; version?: unknown };
    if (typeof pj.name === "string") root = { name: pj.name, ...(typeof pj.version === "string" ? { version: pj.version } : {}) };
  } catch { /* no package.json, or not JSON: the project component is simply left out */ }

  const digest = createHash("sha256").update(JSON.stringify(components.map((c) => c.purl))).digest("hex");
  const serial = `urn:uuid:${digest.slice(0, 8)}-${digest.slice(8, 12)}-${digest.slice(12, 16)}-${digest.slice(16, 20)}-${digest.slice(20, 32)}`;
  const bom: Sbom = {
    bomFormat: SBOM_FORMAT, specVersion: SBOM_SPEC_VERSION, serialNumber: serial, version: 1,
    metadata: { timestamp: now.toISOString(), tools: { components: [{ type: "application", name: "purix", version: opts.toolVersion ?? PURIX_VERSION }] }, ...(root ? { component: { type: "application" as const, ...root } } : {}) },
    components,
  };
  const notRead = OTHER_LOCKS.filter((f) => existsSync(join(baseDir, f)));
  const summary = sources.length === 0
    ? `no lock file Purix reads was found (it reads ${readers.map((r) => r[0]).join(", ")} and requirements.txt), so the bill of materials is empty`
    : `${components.length} component${components.length === 1 ? "" : "s"} from ${sources.join(", ")}${notRead.length > 0 ? `; not read: ${notRead.join(", ")}` : ""}${notPinned.length > 0 ? `; ${notPinned.length} requirement${notPinned.length === 1 ? "" : "s"} without an exact pin left out` : ""}`;
  return { bom, sources, notRead, notPinned, problems, summary };
}
