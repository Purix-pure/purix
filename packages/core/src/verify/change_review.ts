// src/verify/change_review.ts
//
// Cheap, per-change review checks from the master plan, Stage 2. They cost time in proportion to the CHANGE (the files it touched,
// a few `existsSync` calls), never to the repository, and they are REPORT-ONLY: they return findings, they never block. A rule that
// blocks needs its false-positive rate on the S0.3 corpus first (plan section 8), and that corpus does not exist yet.
//
//   S2.6   unresolved_import     a NEW import that resolves to no file and to no declared dependency
//   S2.10  new_export_untested   a NEW exported function/class/constant that no test file in this change mentions
//   S2.11  diff_budget           the change is larger than reviewers handle well (lines; files only if a budget is set)
//   S2.11  surprise_file         the change touches a file that is not one of the component's own files (or its test)
//
// WHERE THE NUMBERS COME FROM (the plan forbids guessing):
//  - 400 changed lines: the Cisco / SmartBear peer-review study (2,500 reviews, 3.2 million lines) found review effectiveness falls
//    once a review passes 200 to 400 lines. Cited by SmartBear's "Best Kept Secrets of Peer Code Review".
//  - 1,000 changed lines: Google's engineering practices, "100 lines is usually a reasonable size for a CL, and 1,000 lines is
//    usually too large" (quoted in Meta/Microsoft-authored arXiv 2311.02489, "Does Code Review Speed Matter for Practitioners?").
//  - No file-count threshold: no published number was found, so the default is OFF (null) rather than invented.
// Both line numbers are about HUMAN review of a change; Purix applies them to the diff it shows for approval.
//
// WHAT IS NOT CHECKED (returned in `notChecked`, never dropped): imports Purix cannot judge (aliases, `#` subpath imports,
// Python third-party names, which often differ from the package name), files it cannot read, and unsupported languages.
import { existsSync, readFileSync, statSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join, posix } from "node:path";
import { countLineChanges } from "../cli-io/diff_format.js";
import { recordEvent } from "../manifest/events.js";
import { loadProjectPolicy } from "../config/project_policy.js";
import { checkLicences } from "./licence_check.js";
import { extractSpecifiers, loadAliases, isTestPath } from "./test_discovery.js";
import { isPythonTestPath } from "./python_test_discovery.js";
import { runReviewExtras } from "./review_extras.js";
import { readManifest } from "../manifest/store.js";

export type ReviewRule = "unresolved_import" | "new_export_untested" | "diff_budget" | "surprise_file" | "api_surface" | "version_fit" | "breaking_change" | "guard_removal" | "undeclared_env" | "licence";

export interface ReviewFinding {
  rule: ReviewRule;
  path?: string;
  message: string;
}

export interface ReviewFile {
  /** Project-relative, forward slashes. */
  path: string;
  before: string | null;
  after: string | null;
}

export interface DiffBudget {
  /** Changed lines (added + removed) at which a note is raised. */
  warnLines: number;
  /** Changed lines at which the note says the change is too large to review well. */
  largeLines: number;
  /** Files touched at which a note is raised. null = no file budget (no published threshold exists). */
  maxFiles: number | null;
}

export const DEFAULT_DIFF_BUDGET: DiffBudget = { warnLines: 400, largeLines: 1000, maxFiles: null };

export interface ReviewInput {
  files: ReviewFile[];
  /** The component's own files. When absent, the surprise-file check is skipped. */
  componentFiles?: string[];
  baseDir: string;
  budget?: DiffBudget;
  /** Ids of the governed components that depend on this one (`depended_on_by`). Absent or empty reads "dependents not known". */
  dependents?: string[] | null;
}

export interface ReviewResult {
  findings: ReviewFinding[];
  /** What could not be judged, in plain words. Shown next to the findings so silence is never read as a pass. */
  notChecked: string[];
}

const JS_EXT = /\.(?:[cm]?[jt]sx?)$/;
const PY_EXT = /\.py$/;
const norm = (p: string): string => p.replace(/\\/g, "/").replace(/^\.\//, "");

// ---- diff budget and surprise files ---------------------------------------------------------------------------------------------

export function checkDiffBudget(files: ReviewFile[], budget: DiffBudget = DEFAULT_DIFF_BUDGET): ReviewFinding[] {
  const changed = files.filter((f) => f.before !== f.after);
  if (changed.length === 0) return [];
  let added = 0;
  let removed = 0;
  for (const f of changed) {
    const c = countLineChanges({ path: f.path, before: f.before, after: f.after });
    added += c.added;
    removed += c.removed;
  }
  const total = added + removed;
  const out: ReviewFinding[] = [];
  const size = `${changed.length} file${changed.length === 1 ? "" : "s"}, +${added} / -${removed} lines`;
  if (total >= budget.largeLines) {
    out.push({ rule: "diff_budget", message: `Large change (${size}). Published review studies find reviewers miss far more in changes over about ${budget.largeLines} lines; consider splitting it.` });
  } else if (total >= budget.warnLines) {
    out.push({ rule: "diff_budget", message: `Change is past the 200 to 400 line range where review stays effective (${size}). Read the diff in parts, or split it.` });
  }
  if (budget.maxFiles !== null && changed.length >= budget.maxFiles) {
    out.push({ rule: "diff_budget", message: `Change touches ${changed.length} files (budget ${budget.maxFiles}).` });
  }
  return out;
}

/** Files the change touches that are neither one of the component's files nor a test file of one of them (same folder or a tests folder, same stem). */
export function checkSurpriseFiles(files: ReviewFile[], componentFiles: string[]): ReviewFinding[] {
  const own = new Set(componentFiles.map(norm));
  const stems = new Set(componentFiles.map((p) => stemOf(norm(p))));
  const out: ReviewFinding[] = [];
  for (const f of files) {
    if (f.before === f.after) continue;
    const p = norm(f.path);
    if (own.has(p)) continue;
    if ((isTestPath(p) || isPythonTestPath(p)) && stems.has(stemOf(p))) continue;
    out.push({ rule: "surprise_file", path: p, message: `${p} is not one of this component's files (${f.before === null ? "new file" : "existing file"}). Check it belongs in this change.` });
  }
  return out;
}

function stemOf(p: string): string {
  const base = p.slice(p.lastIndexOf("/") + 1).replace(/\.[^.]+$/, "");
  return base.replace(/\.(test|spec)$/, "").replace(/^test_/, "").replace(/_test$/, "").replace(/[-_]test$/, "");
}

// ---- new exports need a test ----------------------------------------------------------------------------------------------------

const JS_EXPORT_PATTERNS: RegExp[] = [
  /^\s*export\s+(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/gm,
  /^\s*export\s+(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/gm,
  /^\s*export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/gm,
];
const JS_EXPORT_LIST = /^\s*export\s*\{([^}]*)\}(?!\s*from)/gm;
const PY_PUBLIC = /^(?:async\s+def|def|class)\s+([A-Za-z][\w]*)/gm;

export function exportedNames(path: string, source: string): string[] {
  const names = new Set<string>();
  if (JS_EXT.test(path)) {
    for (const re of JS_EXPORT_PATTERNS) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(source)) !== null) if (m[1]) names.add(m[1]);
    }
    JS_EXPORT_LIST.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = JS_EXPORT_LIST.exec(source)) !== null) {
      for (const part of (m[1] ?? "").split(",")) {
        const n = part.trim().split(/\s+as\s+/).pop()?.trim();
        if (n && /^[A-Za-z_$][\w$]*$/.test(n) && n !== "default") names.add(n);
      }
    }
  } else if (PY_EXT.test(path)) {
    PY_PUBLIC.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = PY_PUBLIC.exec(source)) !== null) if (m[1]) names.add(m[1]);
  }
  return [...names];
}

export function checkNewExportsTested(files: ReviewFile[]): ReviewFinding[] {
  const testTexts = files.filter((f) => f.after !== null && (isTestPath(norm(f.path)) || isPythonTestPath(norm(f.path)))).map((f) => f.after as string);
  const out: ReviewFinding[] = [];
  for (const f of files) {
    const p = norm(f.path);
    if (f.after === null || isTestPath(p) || isPythonTestPath(p)) continue;
    if (!JS_EXT.test(p) && !PY_EXT.test(p)) continue;
    const before = new Set(f.before === null ? [] : exportedNames(p, f.before));
    for (const name of exportedNames(p, f.after)) {
      if (before.has(name)) continue;
      const word = new RegExp(`(?<![\\w$])${name.replace(/[$]/g, "\\$")}(?![\\w$])`);
      if (testTexts.some((t) => word.test(t))) continue;
      out.push({ rule: "new_export_untested", path: p, message: `${p}: new ${PY_EXT.test(p) ? "public name" : "export"} "${name}" is not mentioned by any test file in this change.` });
    }
  }
  return out;
}

// ---- import resolution ----------------------------------------------------------------------------------------------------------

const NODE_BUILTINS = new Set(builtinModules.map((m) => m.replace(/^node:/, "")));
const TRY_EXT = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".json", ".d.ts"];
const SWAP_EXT: Record<string, string[]> = { ".js": [".ts", ".tsx"], ".jsx": [".tsx"], ".mjs": [".mts"], ".cjs": [".cts"] };

/** Python 3.12 standard library top-level names (from `sys.stdlib_module_names`), plus every `_private` module. Other versions differ slightly. */
const PY_STDLIB = new Set(
  "abc,aifc,antigravity,argparse,array,ast,asyncio,atexit,audioop,base64,bdb,binascii,bisect,builtins,bz2,cProfile,calendar,cgi,cgitb,chunk,cmath,cmd,code,codecs,codeop,collections,colorsys,compileall,concurrent,configparser,contextlib,contextvars,copy,copyreg,crypt,csv,ctypes,curses,dataclasses,datetime,dbm,decimal,difflib,dis,doctest,email,encodings,ensurepip,enum,errno,faulthandler,fcntl,filecmp,fileinput,fnmatch,fractions,ftplib,functools,gc,genericpath,getopt,getpass,gettext,glob,graphlib,grp,gzip,hashlib,heapq,hmac,html,http,idlelib,imaplib,imghdr,imp,importlib,inspect,io,ipaddress,itertools,json,keyword,lib2to3,linecache,locale,logging,lzma,mailbox,mailcap,marshal,math,mimetypes,mmap,modulefinder,msilib,msvcrt,multiprocessing,netrc,nis,nntplib,nt,ntpath,nturl2path,numbers,opcode,operator,optparse,os,ossaudiodev,pathlib,pdb,pickle,pickletools,pipes,pkgutil,platform,plistlib,poplib,posix,posixpath,pprint,profile,pstats,pty,pwd,py_compile,pyclbr,pydoc,pydoc_data,pyexpat,queue,quopri,random,re,readline,reprlib,resource,rlcompleter,runpy,sched,secrets,select,selectors,shelve,shlex,shutil,signal,site,smtplib,sndhdr,socket,socketserver,spwd,sqlite3,sre_compile,sre_constants,sre_parse,ssl,stat,statistics,string,stringprep,struct,subprocess,sunau,symtable,sys,sysconfig,syslog,tabnanny,tarfile,telnetlib,tempfile,termios,textwrap,this,threading,time,timeit,tkinter,token,tokenize,tomllib,trace,traceback,tracemalloc,tty,turtle,turtledemo,types,typing,unicodedata,unittest,urllib,uu,uuid,venv,warnings,wave,weakref,webbrowser,winreg,winsound,wsgiref,xdrlib,xml,xmlrpc,zipapp,zipfile,zipimport,zlib,zoneinfo".split(",")
);

/** A FILE with that path: in this change, or on disk. A folder of the same name is not a module. */
function fileExists(baseDir: string, rel: string, inChange: Set<string>): boolean {
  const r = norm(rel);
  if (inChange.has(r)) return true;
  try {
    return statSync(join(baseDir, r)).isFile();
  } catch {
    return false;
  }
}

function resolvesRelativeJs(baseDir: string, fromRel: string, spec: string, inChange: Set<string>): boolean {
  const target = posix.normalize(posix.join(posix.dirname(norm(fromRel)), spec));
  if (fileExists(baseDir, target, inChange)) return true;
  for (const [from, tos] of Object.entries(SWAP_EXT)) {
    if (target.endsWith(from)) for (const to of tos) if (fileExists(baseDir, target.slice(0, -from.length) + to, inChange)) return true;
  }
  for (const e of TRY_EXT) if (fileExists(baseDir, target + e, inChange)) return true;
  for (const e of TRY_EXT) if (fileExists(baseDir, `${target}/index${e}`, inChange)) return true;
  return false;
}

/** The package name of a bare specifier: "@scope/name/deep" -> "@scope/name", "lodash/fp" -> "lodash". */
export function packageNameOf(spec: string): string {
  const parts = spec.split("/");
  return spec.startsWith("@") ? parts.slice(0, 2).join("/") : (parts[0] ?? spec);
}

/** Every dependency name declared in the package.json files from the file's folder up to the project root. null = no package.json at all. */
function declaredDependencies(baseDir: string, fromRel: string): Set<string> | null {
  const names = new Set<string>();
  let found = false;
  let dir = posix.dirname(norm(fromRel));
  for (;;) {
    const pj = join(baseDir, dir === "." ? "" : dir, "package.json");
    if (existsSync(pj)) {
      try {
        const j = JSON.parse(readFileSync(pj, "utf8")) as Record<string, unknown>;
        found = true;
        if (typeof j["name"] === "string") names.add(j["name"]); // a package may import itself by name
        for (const k of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
          const d = j[k];
          if (d && typeof d === "object") for (const n of Object.keys(d)) names.add(n);
        }
      } catch {
        // An unreadable package.json declares nothing; the import is then reported as not declared.
      }
    }
    if (dir === "." || dir === "" || dir === "/") break;
    dir = posix.dirname(dir);
  }
  return found ? names : null;
}

function newSpecifiers(f: ReviewFile): string[] {
  if (f.after === null) return [];
  const old = new Set(f.before === null ? [] : extractSpecifiers(f.before));
  return extractSpecifiers(f.after).filter((s) => !old.has(s));
}

function checkJsImports(f: ReviewFile, baseDir: string, inChange: Set<string>, notChecked: Set<string>): ReviewFinding[] {
  const out: ReviewFinding[] = [];
  const aliases = loadAliases(baseDir);
  const deps = declaredDependencies(baseDir, f.path);
  for (const spec of newSpecifiers(f)) {
    if (spec.startsWith("./") || spec.startsWith("../") || spec === "." || spec === "..") {
      if (!resolvesRelativeJs(baseDir, f.path, spec, inChange)) out.push({ rule: "unresolved_import", path: f.path, message: `${f.path}: new import "${spec}" matches no file.` });
      continue;
    }
    if (spec.startsWith("node:") || NODE_BUILTINS.has(packageNameOf(spec))) continue;
    if (spec.startsWith("#") || spec.startsWith("/") || /^[a-z]+:/i.test(spec)) {
      notChecked.add(`imports like "${spec}" (subpath import, absolute path or URL)`);
      continue;
    }
    if (aliases.paths.some((a) => spec.startsWith(a.prefix) && spec.endsWith(a.suffix)) || (aliases.baseUrl !== null && resolvesRelativeJs(baseDir, join(aliases.baseUrl, "x.ts"), `./${spec}`, inChange))) {
      notChecked.add(`imports through a tsconfig path alias (e.g. "${spec}")`);
      continue;
    }
    if (deps === null) {
      notChecked.add("package imports (no package.json found)");
      continue;
    }
    const pkg = packageNameOf(spec);
    if (!deps.has(pkg) && !deps.has(`@types/${pkg.replace(/^@/, "").replace("/", "__")}`)) {
      const installed = existsSync(join(baseDir, "node_modules", pkg));
      out.push({
        rule: "unresolved_import",
        path: f.path,
        message: `${f.path}: new import "${spec}" names a package that is not declared in any package.json${installed ? " (it is installed, but only because something else depends on it)" : " and is not installed"}.`,
      });
    }
  }
  return out;
}

const PY_IMPORT = /^[ \t]*(?:from[ \t]+([.\w]+)[ \t]+import\b|import[ \t]+([\w.]+(?:[ \t]*,[ \t]*[\w.]+)*))/gm;

function pythonModules(source: string): string[] {
  const out = new Set<string>();
  PY_IMPORT.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = PY_IMPORT.exec(source)) !== null) {
    if (m[1]) out.add(m[1]);
    else if (m[2]) for (const part of m[2].split(",")) out.add(part.trim().split(/\s+/)[0] ?? "");
  }
  out.delete("");
  return [...out];
}

function declaredPythonNames(baseDir: string): Set<string> | null {
  const names = new Set<string>();
  let found = false;
  const add = (raw: string): void => {
    const n = raw.trim().split(/[\s=<>!~;\[(@]/)[0]?.toLowerCase().replace(/[-.]/g, "_");
    if (n) names.add(n);
  };
  const req = join(baseDir, "requirements.txt");
  if (existsSync(req)) {
    found = true;
    for (const line of readFileSync(req, "utf8").split(/\r?\n/)) if (line.trim() && !line.trim().startsWith("#") && !line.trim().startsWith("-")) add(line);
  }
  const pyproject = join(baseDir, "pyproject.toml");
  if (existsSync(pyproject)) {
    found = true;
    const text = readFileSync(pyproject, "utf8");
    for (const block of text.matchAll(/(?:^|\n)\s*(?:dependencies|requires)\s*=\s*\[([\s\S]*?)\]/g)) for (const q of (block[1] ?? "").matchAll(/["']([^"']+)["']/g)) add(q[1] ?? "");
    for (const sec of text.matchAll(/\[(?:tool\.poetry\.(?:dev-)?dependencies|dependency-groups|project\.optional-dependencies)[^\]]*\]([\s\S]*?)(?=\n\[|$)/g)) {
      for (const line of (sec[1] ?? "").split("\n")) {
        const k = line.match(/^\s*([A-Za-z0-9_.-]+)\s*=/);
        if (k && k[1] !== "python") add(k[1] ?? "");
        for (const q of line.matchAll(/["']([A-Za-z0-9_.-]+)[^"']*["']/g)) add(q[1] ?? "");
      }
    }
  }
  return found ? names : null;
}

function pythonLocalModule(baseDir: string, top: string, inChange: Set<string>): boolean {
  for (const root of ["", "src/"]) {
    if (fileExists(baseDir, `${root}${top}.py`, inChange) || fileExists(baseDir, `${root}${top}/__init__.py`, inChange) || existsSync(join(baseDir, root, top))) return true;
  }
  return [...inChange].some((p) => p.startsWith(`${top}/`) || p === `${top}.py` || p.startsWith(`src/${top}/`));
}

function checkPyImports(f: ReviewFile, baseDir: string, inChange: Set<string>, notChecked: Set<string>): ReviewFinding[] {
  if (f.after === null) return [];
  const out: ReviewFinding[] = [];
  const old = new Set(f.before === null ? [] : pythonModules(f.before));
  const declared = declaredPythonNames(baseDir);
  for (const mod of pythonModules(f.after)) {
    if (old.has(mod)) continue;
    if (mod.startsWith(".")) {
      const dots = mod.match(/^\.+/)?.[0].length ?? 1;
      let dir = posix.dirname(norm(f.path));
      for (let i = 1; i < dots; i++) dir = posix.dirname(dir);
      const rest = mod.slice(dots).split(".").filter(Boolean).join("/");
      const base = rest === "" ? dir : posix.join(dir, rest);
      const ok = rest === "" || fileExists(baseDir, `${base}.py`, inChange) || fileExists(baseDir, `${base}/__init__.py`, inChange) || existsSync(join(baseDir, base));
      if (!ok) out.push({ rule: "unresolved_import", path: f.path, message: `${f.path}: new import "${mod}" matches no module.` });
      continue;
    }
    const top = mod.split(".")[0] ?? mod;
    if (top.startsWith("_") || PY_STDLIB.has(top) || pythonLocalModule(baseDir, top, inChange)) continue;
    if (declared === null) {
      notChecked.add("Python third-party imports (no requirements.txt or pyproject.toml found)");
      continue;
    }
    if (declared.has(top.toLowerCase())) continue;
    // A package can install under one name and import under another (PyYAML -> yaml, Pillow -> PIL), so this is a question, not a verdict.
    notChecked.add(`Python import "${top}" is not in the standard library, the project or the declared dependencies by that name; if it comes from a package with another name, ignore this`);
  }
  return out;
}

export function checkNewImports(files: ReviewFile[], baseDir: string): { findings: ReviewFinding[]; notChecked: string[] } {
  const inChange = new Set(files.filter((f) => f.after !== null).map((f) => norm(f.path)));
  const findings: ReviewFinding[] = [];
  const notChecked = new Set<string>();
  for (const f of files) {
    if (f.before === f.after || f.after === null) continue;
    const p = norm(f.path);
    try {
      if (JS_EXT.test(p)) findings.push(...checkJsImports({ ...f, path: p }, baseDir, inChange, notChecked));
      else if (PY_EXT.test(p)) findings.push(...checkPyImports({ ...f, path: p }, baseDir, inChange, notChecked));
    } catch {
      notChecked.add(`imports in ${p} (the file could not be read)`);
    }
  }
  return { findings, notChecked: [...notChecked] };
}

/** The stored `depended_on_by` of a component, or null when it cannot be read. An empty list is passed on as empty: both read "dependents not known". */
function dependentsOf(componentId: string): string[] | null {
  try {
    return readManifest(componentId)?.depended_on_by ?? null;
  } catch {
    return null;
  }
}

// ---- the one entry point --------------------------------------------------------------------------------------------------------

export function reviewChange(input: ReviewInput): ReviewResult {
  const files = input.files.map((f) => ({ ...f, path: norm(f.path) }));
  const imports = checkNewImports(files, input.baseDir);
  // Round 3 session F: the report-only checks (S4.4 to S4.8, S4.12), behind one call.
  const extras = runReviewExtras(files, input.baseDir, input.dependents ?? null);
  const licences = checkLicences(files, input.baseDir); // S4.11, report-only (profile and waivers are read inside)
  return {
    findings: [
      ...licences.findings,
      ...checkDiffBudget(files, input.budget ?? { ...DEFAULT_DIFF_BUDGET, ...loadProjectPolicy(input.baseDir).settings.diffBudget }),
      ...(input.componentFiles ? checkSurpriseFiles(files, input.componentFiles) : []),
      ...imports.findings,
      ...checkNewExportsTested(files),
      ...extras.findings,
    ],
    notChecked: [...imports.notChecked, ...extras.notChecked, ...licences.notChecked],
  };
}

export function formatReview(result: ReviewResult): string[] {
  const lines = result.findings.map((f) => `    [${f.rule}] ${f.message}`);
  for (const n of result.notChecked) lines.push(`    [not checked] ${n}`);
  return lines;
}

/**
 * The one call both front doors make (the CLI's modify and the MCP server's modify), so the two cannot drift: run the review,
 * record that it ran (counts and paths only, never file text), and hand back the lines to show. It never throws and never blocks:
 * if the review itself fails, that is returned as a not-checked line, not as a pass.
 */
export function runChangeReview(args: {
  componentId: string;
  operation: string;
  source: "cli" | "mcp";
  baseDir: string;
  componentFiles: string[];
  originalFiles: { path: string; content: string }[];
  finalFiles: { path: string; new_content: string }[];
}): { lines: string[]; result: ReviewResult } {
  let result: ReviewResult;
  try {
    const before = new Map(args.originalFiles.map((f) => [norm(f.path), f.content]));
    result = reviewChange({
      baseDir: args.baseDir,
      componentFiles: args.componentFiles,
      dependents: dependentsOf(args.componentId),
      files: args.finalFiles.map((f) => ({ path: f.path, before: before.get(norm(f.path)) ?? null, after: f.new_content })),
    });
  } catch (err) {
    result = { findings: [], notChecked: [`the review checks could not run (${err instanceof Error ? err.message : String(err)})`] };
  }
  if (result.findings.length > 0 || result.notChecked.length > 0) {
    const rules: Record<string, number> = {};
    for (const f of result.findings) rules[f.rule] = (rules[f.rule] ?? 0) + 1;
    try {
      recordEvent("change_review", {
        component_id: args.componentId,
        operation: args.operation,
        detail: { source: args.source, rules, not_checked: result.notChecked.length, files: [...new Set(result.findings.flatMap((f) => (f.path ? [f.path] : [])))] },
      });
    } catch {
      // The event stream is a side channel; the lines below are still shown.
    }
  }
  return { lines: formatReview(result), result };
}
