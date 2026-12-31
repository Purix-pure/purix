// src/verify/js_check.ts
//
// S4.5 (master plan, round 3, session F): a type check for plain JavaScript in a project that has no tsconfig.json.
//
// WHAT WAS WRONG (measured on the round-2 tree, 2026-11-28): with no tsconfig.json, `verifyComponent` runs tsc over the changed files with
// a fixed flag list that has no `--allowJs`. A correct `f.js` then fails verification with TS6504 ("File is a JavaScript file. Did you mean
// to enable the 'allowJs' option?"), so every JavaScript change in such a project was refused, and none was ever type-checked.
//
// WHAT THIS DOES: runs the project's own tsc with `--allowJs --checkJs` over the changed JavaScript files only, the way a person would
// turn on `// @ts-check`. No file is written anywhere: the settings go on the command line, so nothing can land in the project and the
// "temporary config" the plan asks for is not needed. It runs in the verification copy through the same sandbox as the TypeScript check.
//  - A project's own config always wins: this is used only when neither tsconfig.json nor jsconfig.json exists in the folder.
//  - REPORT-ONLY. A JavaScript type error is returned as a finding. It never fails the verification (plan section 8: a new check starts
//    report-only until its false-positive rate is known; see docs/internal/history/HANDOFF-2026-11-28-R3-F.md for the measured rate).
//  - Not strict: `noImplicitAny` and `strict` are off, because untyped JavaScript fails them everywhere and they say nothing about a bug.
//  - A missing input reads "not checked": no compiler installed, or a run that did not finish, is reported as such, never as a pass.
import { existsSync, realpathSync } from "node:fs";
import { builtinModules } from "node:module";
import { join, relative, resolve } from "node:path";
import { locateTool, missingToolHint } from "../tools/broker.js";
import { runToolIsolated } from "../sandbox/tool_run.js";
import type { IsolationLevel } from "../sandbox/sandbox_exec.js";
import type { InfrastructureKind } from "./outcome.js";

export interface JsTypeFinding {
  /** Project-relative, forward slashes. */
  path: string;
  line: number;
  /** The compiler's own code, for example "TS2339". */
  code: string;
  message: string;
}

export type JsCheckOutcome =
  | { kind: "ran"; isolation: IsolationLevel; findings: JsTypeFinding[]; ignoredElsewhere: number }
  | { kind: "not_installed"; reason: string; actionHint?: string }
  | { kind: "not_checked"; reason: string; infrastructure?: InfrastructureKind };

const PLAIN_JS = /\.(?:[cm]?js|jsx)$/i;
export const isPlainJsFile = (p: string): boolean => PLAIN_JS.test(p);

/** True when the project has its own TypeScript or JavaScript project config. Then this check stays out of the way. */
export function hasProjectTsConfig(baseDir: string): boolean {
  return existsSync(join(baseDir, "tsconfig.json")) || existsSync(join(baseDir, "jsconfig.json"));
}

/** The most findings returned for one run. A file with hundreds of diagnostics is one note, not hundreds of lines. */
export const MAX_JS_FINDINGS = 20;

const DIAG = /^(.+?)\((\d+),\d+\): error (TS\d+): (.*)$/;

/**
 * Codes that mean "the compiler has no type information for a Node.js or runtime global", not "the code is wrong". With no @types/node
 * installed, every `require`, `module`, `process` and `__dirname` would be reported; those say nothing about a mistake in the change.
 * Dropped only for names that are Node's own; any other undefined name is still reported (TS2304).
 */
const NODE_GLOBAL_CODES = new Set(["TS2580", "TS2591", "TS2592"]);

/** TS2307 for a Node built-in ("fs", "node:path", "fs/promises") means @types/node is missing, which is the same gap as the globals above. */
const NODE_BUILTINS = new Set(builtinModules.map((m) => m.replace(/^node:/, "")));
function isNodeBuiltinMissing(code: string, message: string): boolean {
  if (code !== "TS2307") return false;
  const m = /Cannot find module '([^']+)'/.exec(message);
  if (!m) return false;
  const name = (m[1] ?? "").replace(/^node:/, "");
  return NODE_BUILTINS.has(name) || NODE_BUILTINS.has(name.split("/")[0] ?? "");
}

/** The real path (symlinks resolved) when the path exists, the path itself when it does not. */
function realOrSame(p: string): string {
  try { return realpathSync(p); } catch { return p; }
}

export function parseJsDiagnostics(output: string, baseDir: string, changed: Set<string>): { findings: JsTypeFinding[]; ignoredElsewhere: number } {
  const findings: JsTypeFinding[] = [];
  let ignoredElsewhere = 0;
  // The compiler names a file relative to ITS working folder, which the operating system reports with symlinks resolved. On macOS the
  // temp folder is /var/..., a link to /private/var/..., so the same file came back as "../../../private/var/.../f.js" and was
  // counted as "elsewhere": every finding was dropped. Both sides are therefore compared by real path.
  const realBase = realOrSame(baseDir);
  for (const raw of output.split(/\r?\n/)) {
    const m = DIAG.exec(raw);
    if (!m) continue;
    const file = m[1] ?? "";
    const isAbsolute = file.startsWith("/") || /^[A-Za-z]:[\\/]/.test(file);
    const rel = (isAbsolute ? relative(realBase, realOrSame(file)) : relative(realBase, realOrSame(resolve(realBase, file)))).replace(/\\/g, "/");
    if (!changed.has(rel)) {
      ignoredElsewhere++;
      continue;
    }
    const code = m[3] ?? "";
    if (NODE_GLOBAL_CODES.has(code) || isNodeBuiltinMissing(code, m[4] ?? "")) continue;
    findings.push({ path: rel, line: Number(m[2]), code, message: (m[4] ?? "").trim() });
  }
  return { findings, ignoredElsewhere };
}

/**
 * Type-checks `absPaths` (plain JavaScript files inside `baseDir`, normally the verification copy). Never throws for a tool that is not
 * installed or a run that did not finish: those come back as `not_installed` / `not_checked`.
 */
export function runJsTypeCheck(absPaths: string[], baseDir: string): JsCheckOutcome {
  const tsc = locateTool({ baseDir }, "typescript");
  if (!tsc) return { kind: "not_installed", reason: "TypeScript is not installed", actionHint: missingToolHint({ baseDir }, "typescript") };
  const args = [
    ...tsc.command,
    "--noEmit",
    "--pretty", "false",
    "--allowJs",
    "--checkJs",
    "--skipLibCheck",
    "--target", "ESNext",
    "--module", "Preserve",
    "--moduleResolution", "bundler",
    "--allowImportingTsExtensions",
    "--resolveJsonModule",
    "--jsx", "preserve",
    // Do not read inside node_modules JavaScript: it is not the change, and it is the slow part.
    "--maxNodeModuleJsDepth", "0",
    ...absPaths.map((p) => resolve(p)),
  ];
  const run = runToolIsolated(args, baseDir, { toolHome: tsc.toolHome, what: "The JavaScript type check" });
  if (run.kind === "infrastructure") return { kind: "not_checked", reason: run.reason, infrastructure: run.infrastructure };
  if (run.kind === "timed_out") return { kind: "not_checked", reason: run.reason };
  const text = `${run.stdout}\n${run.stderr}`;
  // An option the installed compiler does not know (an old TypeScript) means the check did not run. Say so; do not read it as clean.
  if (/error TS502[345]/.test(text)) {
    return { kind: "not_checked", reason: "the installed TypeScript does not accept the settings this check needs (it needs a version that supports --module Preserve, TypeScript 5.4 or later)" };
  }
  // No diagnostic lines but a non-zero exit and some output: the compiler stopped for a reason this parser does not know. Not a pass.
  if (run.exitCode !== 0 && !text.split(/\r?\n/).some((l) => DIAG.test(l)) && text.trim() !== "") {
    return { kind: "not_checked", reason: `the JavaScript type check ended without a result: ${text.trim().split(/\r?\n/)[0]}` };
  }
  const changed = new Set(absPaths.map((p) => relative(baseDir, resolve(p)).replace(/\\/g, "/")));
  const { findings, ignoredElsewhere } = parseJsDiagnostics(text, baseDir, changed);
  return { kind: "ran", isolation: run.isolation, findings: findings.slice(0, MAX_JS_FINDINGS), ignoredElsewhere };
}

// ---- hand-over from verify() to checkIdiom() ------------------------------------------------------------------------------------------
// The sandbox calls provider.verify(paths, copy) and, later in the same run, provider.checkIdiom(paths, copy) with the same list. The idiom
// result is the existing report-only channel for findings that must not block, so the JavaScript findings ride on it. This holds them
// between the two calls (keyed by the copy's folder and the file list, so two runs never mix). Each entry is read once and then dropped.
const pending = new Map<string, JsTypeFinding[]>();
const MAX_PENDING = 64;
const pendingKey = (baseDir: string, files: string[]): string => `${resolve(baseDir)}\0${files.map((f) => resolve(f)).sort().join("\0")}`;

export function stashJsFindings(baseDir: string, files: string[], findings: JsTypeFinding[]): void {
  if (pending.size >= MAX_PENDING) pending.delete(pending.keys().next().value as string);
  pending.set(pendingKey(baseDir, files), findings);
}

export function takeJsFindings(baseDir: string, files: string[]): JsTypeFinding[] {
  const key = pendingKey(baseDir, files);
  const found = pending.get(key) ?? [];
  pending.delete(key);
  return found;
}
