// src/verify/undeclared_env.ts
//
// S4.12 (master plan, round 3, session F, lowest priority): environment variables that a change NEWLY reads and that no file in the project
// declares. A person who deploys the change finds out at run time that `STRIPE_KEY` was never set up anywhere; this says so at review.
//
// Reads seen:   process.env.X, process.env["X"], import.meta.env.X, Bun.env.X, Deno.env.get("X"), `const { X } = process.env`,
//               Python os.environ["X"], os.environ.get("X"), os.getenv("X").
// Declared if the name appears (as a word) in: a .env* file, a README or other doc, YAML/JSON/TOML/INI config, a Dockerfile, a workflow,
//               a .d.ts, or in code at a place that is not itself a read (for example a zod/envalid schema); or in a file of the same change.
// Not covered, stated: config keys read through a config library (`config.get("a.b")`), names built at run time, lower-case names, and
// variables the platform always sets (NODE_ENV, PATH, HOME, ...). Report-only; worded as a question.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ReviewFile, ReviewFinding } from "./change_review.js";
import { isTestPath } from "./test_discovery.js";
import { LEGACY_TMP_DIRNAME, PURIX_DIRNAME } from "../platform/layout.js";
import { isPythonTestPath } from "./python_test_discovery.js";

const CODE = /\.(?:[cm]?[jt]sx?|py)$/i;
const norm = (p: string): string => p.replace(/\\/g, "/").replace(/^\.\//, "");

const PLATFORM = new Set([
  "NODE_ENV", "PATH", "HOME", "USERPROFILE", "USER", "USERNAME", "PWD", "TERM", "TMPDIR", "TEMP", "TMP", "CI", "SHELL", "LANG", "LC_ALL", "HOSTNAME",
  "TZ", "NODE_OPTIONS", "NO_COLOR", "FORCE_COLOR", "COLORTERM", "PYTHONPATH", "VIRTUAL_ENV", "APPDATA", "LOCALAPPDATA", "EDITOR", "PAGER", "OLDPWD", "LOGNAME",
  "NODE_NO_WARNINGS", "NODE_DEBUG", "NODE_PATH", "NODE_EXTRA_CA_CERTS", "NODE_TLS_REJECT_UNAUTHORIZED", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "ALL_PROXY",
]);
const NAME = "[A-Z][A-Z0-9_]*";

const NODE_READS: RegExp[] = [
  new RegExp(`\\b(?:process\\.env|import\\.meta\\.env|Bun\\.env)\\.(${NAME})\\b`, "g"),
  new RegExp(`\\b(?:process\\.env|import\\.meta\\.env|Bun\\.env)\\[\\s*["'](${NAME})["']\\s*\\]`, "g"),
  new RegExp(`\\bDeno\\.env\\.get\\(\\s*["'](${NAME})["']`, "g"),
];
const NODE_DESTRUCTURE = /\{([^}]*)\}\s*=\s*(?:process\.env|import\.meta\.env|Bun\.env)\b/g;
const PY_READS: RegExp[] = [
  new RegExp(`\\bos\\.environ\\[\\s*["'](${NAME})["']\\s*\\]`, "g"),
  new RegExp(`\\b(?:os\\.)?environ\\.get\\(\\s*["'](${NAME})["']`, "g"),
  new RegExp(`\\bos\\.getenv\\(\\s*["'](${NAME})["']`, "g"),
];
// What stands just before a name when that occurrence is itself a read (so it is not a declaration).
const READ_PREFIX = /(?:env\.|env\[\s*["']|environ\[\s*["']|environ\.get\(\s*["']|getenv\(\s*["']|Deno\.env\.get\(\s*["'])$/;

export function envReads(path: string, source: string): string[] {
  const out = new Set<string>();
  const patterns = /\.py$/i.test(path) ? PY_READS : NODE_READS;
  for (const re of patterns) {
    re.lastIndex = 0;
    for (let m = re.exec(source); m !== null; m = re.exec(source)) if (m[1]) out.add(m[1]);
  }
  if (!/\.py$/i.test(path)) {
    NODE_DESTRUCTURE.lastIndex = 0;
    for (let m = NODE_DESTRUCTURE.exec(source); m !== null; m = NODE_DESTRUCTURE.exec(source)) {
      for (const part of (m[1] ?? "").split(",")) {
        const nm = new RegExp(`^\\s*(${NAME})\\b`).exec(part)?.[1];
        if (nm) out.add(nm);
      }
    }
  }
  return [...out].filter((n) => !PLATFORM.has(n));
}

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", "coverage", ".next", ".turbo", ".venv", "venv", "__pycache__", PURIX_DIRNAME, LEGACY_TMP_DIRNAME, "target", "out"]);
const MAX_FILES = 2000;
const MAX_BYTES = 512 * 1024;
const MAX_DEPTH = 6;

/** Files a declaration could live in, bounded: project files down to MAX_DEPTH, none over MAX_BYTES, at most MAX_FILES. */
function candidateFiles(baseDir: string): { files: string[]; truncated: boolean } {
  const out: string[] = [];
  let truncated = false;
  const walk = (rel: string, depth: number): void => {
    if (out.length >= MAX_FILES) { truncated = true; return; }
    let names: string[];
    try { names = readdirSync(join(baseDir, rel)); } catch { return; }
    for (const n of names.sort()) {
      if (out.length >= MAX_FILES) { truncated = true; return; }
      if (SKIP_DIRS.has(n)) continue;
      const r = rel === "" ? n : `${rel}/${n}`;
      let st;
      try { st = statSync(join(baseDir, r)); } catch { continue; }
      if (st.isDirectory()) { if (depth < MAX_DEPTH) walk(r, depth + 1); else truncated = true; }
      else if (st.size <= MAX_BYTES && /(?:\.(?:md|mdx|txt|ya?ml|json|jsonc|toml|ini|cfg|conf|env|properties|sh|d\.ts|tf|tfvars|rst|[cm]?[jt]sx?|py)$|(?:^|\/)(?:\.env[\w.-]*|Dockerfile[\w.-]*|Makefile|Procfile|[\w.-]+\.env))$/i.test(r)) out.push(r);
    }
  };
  walk("", 0);
  // Documents and config first: they are where a declaration is expected, and code is the fallback (a schema).
  const isCodeFile = (r: string): boolean => CODE.test(r) && !/\.d\.ts$/i.test(r);
  out.sort((a, b) => Number(isCodeFile(a)) - Number(isCodeFile(b)));
  return { files: out, truncated };
}

/** Does `text` declare `name`: the name appears as a word at a place that is not itself a read of it. */
function declares(path: string, text: string, name: string): boolean {
  if (!text.includes(name)) return false;
  const re = new RegExp(`(?<![A-Za-z0-9_])${name}(?![A-Za-z0-9_])`, "g");
  const isCode = CODE.test(path) && !/\.d\.ts$/i.test(path);
  for (let m = re.exec(text); m !== null; m = re.exec(text)) {
    if (!isCode) return true;
    const before = text.slice(Math.max(0, m.index - 30), m.index);
    if (!READ_PREFIX.test(before)) return true;
  }
  return false;
}

export function checkUndeclaredEnv(files: ReviewFile[], baseDir: string): { findings: ReviewFinding[]; notChecked: string[] } {
  const findings: ReviewFinding[] = [];
  const notChecked: string[] = [];
  // 1. what the change newly reads
  const fresh = new Map<string, string>(); // name -> first path
  for (const raw of files) {
    const p = norm(raw.path);
    if (raw.after === null || raw.before === raw.after || !CODE.test(p)) continue;
    if (/\.py$/i.test(p) ? isPythonTestPath(p) : isTestPath(p)) continue;
    const old = new Set(raw.before === null ? [] : envReads(p, raw.before));
    for (const n of envReads(p, raw.after)) if (!old.has(n) && !fresh.has(n)) fresh.set(n, p);
  }
  if (fresh.size === 0) return { findings, notChecked };
  // 2. where it could be declared: the project's files (as they are now) and the files of this change (as they will be)
  const inChange = new Map<string, string>(files.filter((f) => f.after !== null).map((f) => [norm(f.path), f.after as string]));
  const { files: cands, truncated } = candidateFiles(baseDir);
  const missing = new Set(fresh.keys());
  const scan = (path: string, text: string): void => {
    for (const n of [...missing]) if (declares(path, text, n)) missing.delete(n);
  };
  for (const [path, text] of inChange) scan(path, text);
  for (const rel of cands) {
    if (missing.size === 0) break;
    if (inChange.has(rel)) continue; // the change's own version was scanned above
    let text: string;
    try { text = readFileSync(join(baseDir, rel), "utf8"); } catch { continue; }
    scan(rel, text);
  }
  for (const n of missing) {
    findings.push({
      rule: "undeclared_env",
      path: fresh.get(n),
      message: `${fresh.get(n)}: now reads the environment variable "${n}", and no file in the project declares it (no .env example, README, config or schema mentions it). Will it be set where this runs?`,
    });
  }
  if (truncated) notChecked.push(`environment-variable declarations beyond the first ${MAX_FILES} project files (the search stopped there)`);
  return { findings, notChecked };
}
