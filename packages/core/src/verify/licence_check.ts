// src/verify/licence_check.ts
//
// S4.11: the licence of each dependency a change ADDS, compared with the policy profile (config/project_policy.ts). Report-only.
//
//  - OFFLINE. The licence is read from the INSTALLED package (node_modules/<pkg>/package.json; a Python virtual environment's
//    *.dist-info/METADATA). Nothing is sent anywhere, so nothing here needs an opt-in. A registry lookup would be a network feature and
//    is not built.
//  - An unknown licence, a licence expression Purix does not recognise, and a package that is not installed are all "not checked",
//    never a pass and never a finding.
//  - CLASSES follow the classification Google publishes (opensource.google/docs/thirdparty/licenses, and its licenseclassifier):
//    forbidden = AGPL and non-commercial Creative Commons; restricted = GPL, LGPL, CC-BY-SA; reciprocal = MPL, EPL, CDDL, CPL, IPL,
//    APSL. Which classes a project denies is the profile's decision (relaxed: forbidden; standard: + restricted; strict: + reciprocal).
//  - SPDX expressions: OR takes the easiest alternative (the package can be used under it), AND takes the hardest, WITH keeps the base
//    licence. A licence being denied here is a question for a person, not a legal opinion.
//  - Waivers (gates/waivers.ts) apply: a waived finding is shown as "[waived by <owner> until <date>: <reason>]", never dropped.
// Plugs into verify/change_review.ts as the rule "licence" (one call in reviewChange).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { loadProjectPolicy } from "../config/project_policy.js";
import { applyWaivers, loadWaivers } from "../gates/waivers.js";

export type LicenceVerdict = "ok" | "reciprocal" | "restricted" | "forbidden" | "unknown";
const RANK: Record<Exclude<LicenceVerdict, "unknown">, number> = { ok: 0, reciprocal: 1, restricted: 2, forbidden: 3 };

const OK_IDS = new Set(["mit", "mit-0", "isc", "bsd-2-clause", "bsd-3-clause", "0bsd", "apache-2.0", "apache-1.1", "unlicense", "cc0-1.0", "zlib", "python-2.0", "psf-2.0", "blueoak-1.0.0", "wtfpl", "artistic-2.0", "bsl-1.0", "cc-by-4.0", "cc-by-3.0"]);

function normId(id: string): string {
  return id.trim().toLowerCase().replace(/\+$/, "").replace(/-(only|or-later)$/, "");
}
function classOfId(raw: string): LicenceVerdict {
  const id = normId(raw);
  if (/^agpl/.test(id) || /^cc-by-nc/.test(id)) return "forbidden";
  if (/^l?gpl/.test(id) || /^cc-by-sa/.test(id)) return "restricted";
  if (/^(mpl|epl|cddl|cpl|ipl|apsl)/.test(id)) return "reciprocal";
  if (OK_IDS.has(id)) return "ok";
  return "unknown";
}

/** The class of an SPDX licence expression. */
export function classifyLicence(expression: string): LicenceVerdict {
  const tokens = expression.replace(/\(/g, " ( ").replace(/\)/g, " ) ").split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return "unknown";
  let pos = 0;
  const peek = (): string | undefined => tokens[pos];
  const term = (): LicenceVerdict => {
    const t = tokens[pos++];
    if (t === undefined) return "unknown";
    if (t === "(") { const v = orExpr(); if (peek() === ")") pos++; return v; }
    if (peek()?.toUpperCase() === "WITH") { pos += 2; }
    return classOfId(t);
  };
  const andExpr = (): LicenceVerdict => {
    let acc = term();
    while (peek()?.toUpperCase() === "AND") { pos++; const next = term(); acc = andOf(acc, next); }
    return acc;
  };
  const orExpr = (): LicenceVerdict => {
    let acc = andExpr();
    while (peek()?.toUpperCase() === "OR") { pos++; const next = andExpr(); acc = orOf(acc, next); }
    return acc;
  };
  const v = orExpr();
  return pos < tokens.length && peek() !== ")" ? "unknown" : v;
}
function orOf(a: LicenceVerdict, b: LicenceVerdict): LicenceVerdict {
  if (a === "unknown") return b;
  if (b === "unknown") return a;
  return RANK[a] <= RANK[b] ? a : b;
}
function andOf(a: LicenceVerdict, b: LicenceVerdict): LicenceVerdict {
  if (a === "unknown" && b === "unknown") return "unknown";
  if (a === "unknown") return b === "ok" ? "unknown" : b;
  if (b === "unknown") return a === "ok" ? "unknown" : a;
  return RANK[a] >= RANK[b] ? a : b;
}

// ---- reading what is installed --------------------------------------------------------------------------------------------------

function licenceFromPackageJson(j: Record<string, unknown>): string | null {
  const l = j["license"];
  if (typeof l === "string" && l.trim() !== "") return l.trim();
  if (l && typeof l === "object" && typeof (l as { type?: unknown }).type === "string") return (l as { type: string }).type;
  const ls = j["licenses"];
  if (Array.isArray(ls)) {
    const types = ls.map((x) => (typeof x === "string" ? x : (x as { type?: string })?.type)).filter((x): x is string => typeof x === "string" && x !== "");
    if (types.length > 0) return types.length === 1 ? types[0]! : `(${types.join(" OR ")})`;
  }
  return null;
}

function installedJsLicence(baseDir: string, fromRel: string, name: string): { found: boolean; licence: string | null } {
  let dir = posix.dirname(fromRel.replace(/\\/g, "/"));
  for (;;) {
    const p = join(baseDir, dir === "." ? "" : dir, "node_modules", ...name.split("/"), "package.json");
    if (existsSync(p)) {
      try { return { found: true, licence: licenceFromPackageJson(JSON.parse(readFileSync(p, "utf-8")) as Record<string, unknown>) }; } catch { return { found: true, licence: null }; }
    }
    if (dir === "." || dir === "" || dir === "/") return { found: false, licence: null };
    dir = posix.dirname(dir);
  }
}

const CLASSIFIERS: [RegExp, string][] = [
  [/Affero General Public License v3/i, "AGPL-3.0"], [/Lesser General Public License v3/i, "LGPL-3.0"], [/Lesser General Public License v2/i, "LGPL-2.1"],
  [/General Public License v3/i, "GPL-3.0"], [/General Public License v2/i, "GPL-2.0"], [/Mozilla Public License 2/i, "MPL-2.0"],
  [/Apache Software License/i, "Apache-2.0"], [/:: MIT License|MIT No Attribution/i, "MIT"], [/BSD License/i, "BSD-3-Clause"], [/ISC License/i, "ISC"],
];

function pythonDistLicence(baseDir: string, name: string): { found: boolean; licence: string | null } {
  const want = name.toLowerCase().replace(/[-_.]+/g, "_");
  for (const env of [".venv", "venv", "env"]) {
    const bases: string[] = [];
    const lib = join(baseDir, env, "lib");
    if (existsSync(lib)) for (const d of readdirSync(lib)) if (d.startsWith("python")) bases.push(join(lib, d, "site-packages"));
    bases.push(join(baseDir, env, "Lib", "site-packages"));
    for (const sp of bases) {
      if (!existsSync(sp)) continue;
      for (const d of readdirSync(sp)) {
        const m = /^(.+?)-\d.*\.dist-info$/.exec(d);
        if (!m || m[1]!.toLowerCase().replace(/[-_.]+/g, "_") !== want) continue;
        let text: string;
        try { text = readFileSync(join(sp, d, "METADATA"), "utf-8"); } catch { return { found: true, licence: null }; }
        const expr = /^License-Expression:\s*(.+)$/m.exec(text)?.[1]?.trim();
        if (expr) return { found: true, licence: expr };
        const lic = /^License:\s*(.+)$/m.exec(text)?.[1]?.trim();
        if (lic && lic.length < 100 && lic.toUpperCase() !== "UNKNOWN") return { found: true, licence: lic };
        for (const c of text.matchAll(/^Classifier:\s*(License :: .+)$/gm)) for (const [re, id] of CLASSIFIERS) if (re.test(c[1]!)) return { found: true, licence: id };
        return { found: true, licence: null };
      }
    }
  }
  return { found: false, licence: null };
}

// ---- added dependencies ---------------------------------------------------------------------------------------------------------

function jsDeps(text: string | null): Set<string> {
  const out = new Set<string>();
  if (text === null) return out;
  try {
    const j = JSON.parse(text) as Record<string, unknown>;
    for (const k of ["dependencies", "devDependencies", "optionalDependencies"]) {
      const d = j[k];
      if (d && typeof d === "object") for (const n of Object.keys(d)) out.add(n);
    }
  } catch { /* an unreadable package.json adds nothing */ }
  return out;
}
function pyDeps(text: string | null): Set<string> {
  const out = new Set<string>();
  for (const line of (text ?? "").split(/\r?\n/)) {
    const t = line.trim();
    if (t === "" || t.startsWith("#") || t.startsWith("-") || /^[a-z]+:\/\//i.test(t)) continue;
    const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(t);
    if (m) out.add(m[1]!);
  }
  return out;
}

export interface LicenceFinding { rule: "licence"; path: string; message: string }

export function checkLicences(files: { path: string; before: string | null; after: string | null }[], baseDir: string, now: Date = new Date()): { findings: LicenceFinding[]; notChecked: string[] } {
  const policy = loadProjectPolicy(baseDir);
  const deny = new Set<string>(policy.settings.licence.deny);
  const denyIds = new Set(policy.settings.licence.denyIds.map(normId));
  const findings: LicenceFinding[] = [];
  const notChecked = new Set<string>();
  const judge = (path: string, name: string, lookup: { found: boolean; licence: string | null }): void => {
    if (!lookup.found) { notChecked.add(`licence of "${name}" (added in ${path}): not installed, so its licence cannot be read here`); return; }
    if (lookup.licence === null) { notChecked.add(`licence of "${name}" (added in ${path}): the installed package declares none`); return; }
    const verdict = classifyLicence(lookup.licence);
    const ids = lookup.licence.replace(/[()]/g, " ").split(/\s+(?:AND|OR|WITH)\s+|\s+/i).filter(Boolean).map(normId);
    const byId = !/\sOR\s/i.test(lookup.licence) && ids.some((i) => denyIds.has(i));
    if (verdict === "unknown" && !byId) { notChecked.add(`licence of "${name}" (added in ${path}): "${lookup.licence}" is not one Purix recognises`); return; }
    if (byId || (verdict !== "unknown" && verdict !== "ok" && deny.has(verdict))) {
      findings.push({ rule: "licence", path, message: `${path}: new dependency "${name}" is licensed ${lookup.licence}${verdict !== "ok" && verdict !== "unknown" ? ` (${verdict})` : ""}, which the ${policy.profile} profile denies. Check with whoever answers for licences before keeping it.` });
    }
  };
  for (const f of files) {
    if (f.after === null || f.before === f.after) continue;
    const p = f.path.replace(/\\/g, "/");
    if (p === "package.json" || p.endsWith("/package.json")) {
      const old = jsDeps(f.before);
      for (const name of jsDeps(f.after)) if (!old.has(name)) judge(p, name, installedJsLicence(baseDir, p, name));
    } else if (/(^|\/)requirements[^/]*\.txt$/.test(p)) {
      const old = pyDeps(f.before);
      for (const name of pyDeps(f.after)) if (!old.has(name)) judge(p, name, pythonDistLicence(baseDir, name));
    }
  }
  if (findings.length === 0) return { findings, notChecked: [...notChecked] };
  const applied = applyWaivers(findings, loadWaivers(baseDir, now, policy.settings.waiverMaxDays));
  const out: LicenceFinding[] = [
    ...applied.open.map((f) => {
      const old = applied.expiredMatches.find((e) => e.finding === f);
      return old ? { ...f, message: `${f.message} (a waiver by ${old.waiver.owner} ended ${old.waiver.expires} and is no longer honoured)` } : f;
    }),
    ...applied.waived.map((w) => ({ ...w.finding, message: `[waived by ${w.waiver.owner} until ${w.waiver.expires}: ${w.waiver.reason}] ${w.finding.message}` })),
  ];
  return { findings: out, notChecked: [...notChecked] };
}
