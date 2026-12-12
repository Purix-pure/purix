// src/verify/guard_removal.ts
//
// S4.8 (master plan, round 3, session F): code that used to check, handle or log something and no longer does. Read from the diff: for each
// function that exists under the same name before AND after, the guards in its body are counted by kind, and a drop is reported, but only if
// the whole FILE also has fewer of that kind (so a guard moved into a helper in the same file is not reported).
//   validation        guard clauses (`if (...) return/throw/continue/break`), validate*/assert*/check*/ensure*/sanitize*/parse calls; in Python `raise`, `assert`
//   authorisation     calls or names containing auth, permission, role, isAdmin, can*, csrf, owner
//   error handling    try/catch (Python try/except), `.catch(` calls
//   logging           logger.* / log.* / console.* calls (Python logging.* / logger.* / print)
//
// This check is expected to be the noisiest of round 3, so it is REPORT-ONLY and every finding is worded as a QUESTION ("Was that on
// purpose?"), never a verdict. A function that was removed whole, renamed, added, or lives in a test file is not read.
// Not covered, stated: a guard replaced by a different guard of the same kind (the count is unchanged), guards inside nested closures
// (counted with the enclosing function), languages other than TypeScript, JavaScript and Python.
import { createRequire } from "node:module";
import type { ReviewFile, ReviewFinding } from "./change_review.js";
import { isTestPath } from "./test_discovery.js";
import { isPythonTestPath } from "./python_test_discovery.js";

type Ts = typeof import("ts-morph").ts;
let tsApi: Ts | null | undefined;
function loadTs(): Ts | null {
  if (tsApi !== undefined) return tsApi;
  try {
    tsApi = (createRequire(import.meta.url)("ts-morph") as typeof import("ts-morph")).ts;
  } catch {
    tsApi = null;
  }
  return tsApi;
}

const JS = /\.(?:[cm]?[jt]sx?)$/;
const PY = /\.py$/;
const norm = (p: string): string => p.replace(/\\/g, "/").replace(/^\.\//, "");

type Kind = "validation" | "authorisation" | "error handling" | "logging";
const KINDS: Kind[] = ["validation", "authorisation", "error handling", "logging"];
type Counts = Record<Kind, number>;
const zero = (): Counts => ({ validation: 0, authorisation: 0, "error handling": 0, logging: 0 });

const VALIDATE_CALL = /^(?:validate|assert|check|ensure|sanitize|sanitise|verify|isValid|safeParse|parse)(?:[A-Z_]\w*)?$/;
const AUTH_NAME = /(?:^|[a-z])(?:[Aa]uth|[Pp]ermission|[Rr]ole|[Ii]sAdmin|[Cc]sr[fF]|[Oo]wner)|^can[A-Z]/;
const LOG_CALL = /^(?:logger|log|console)\.(?:error|warn|warning|info|debug|log|trace)$/;

interface FnCounts { name: string; counts: Counts }

function tsFunctions(path: string, source: string): FnCounts[] | null {
  const ts = loadTs();
  if (!ts) return null;
  const sf = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const out: FnCounts[] = [];
  const countBody = (body: import("ts-morph").ts.Node): Counts => {
    const c = zero();
    const visit = (n: import("ts-morph").ts.Node): void => {
      if (ts.isIfStatement(n)) {
        const t = n.thenStatement;
        const exits = (s: import("ts-morph").ts.Statement): boolean =>
          ts.isThrowStatement(s) || ts.isReturnStatement(s) || ts.isContinueStatement(s) || ts.isBreakStatement(s) || (ts.isBlock(s) && s.statements.length > 0 && exits(s.statements[s.statements.length - 1]!));
        if (exits(t)) c.validation++;
      } else if (ts.isTryStatement(n)) {
        if (n.catchClause) c["error handling"]++;
      } else if (ts.isCallExpression(n)) {
        const callee = n.expression;
        const text = callee.getText(sf);
        const last = ts.isPropertyAccessExpression(callee) ? callee.name.text : text;
        if (last === "catch") c["error handling"]++;
        else if (LOG_CALL.test(text.replace(/\?\./g, "."))) c.logging++;
        else if (AUTH_NAME.test(last)) c.authorisation++;
        else if (VALIDATE_CALL.test(last)) c.validation++;
      }
      ts.forEachChild(n, visit);
    };
    visit(body);
    return c;
  };
  const visitTop = (n: import("ts-morph").ts.Node): void => {
    if (ts.isFunctionDeclaration(n) && n.name && n.body) out.push({ name: n.name.text, counts: countBody(n.body) });
    else if ((ts.isMethodDeclaration(n) || ts.isConstructorDeclaration(n)) && n.body) {
      const cls = n.parent && ts.isClassLike(n.parent) ? (n.parent.name?.text ?? "") : "";
      const nm = ts.isConstructorDeclaration(n) ? "constructor" : n.name.getText(sf);
      out.push({ name: cls ? `${cls}.${nm}` : nm, counts: countBody(n.body) });
    } else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && (ts.isFunctionExpression(n.right) || ts.isArrowFunction(n.right))) {
      // CommonJS style: `proto.run = function () {}`, `exports.run = () => {}`
      out.push({ name: n.left.getText(sf), counts: countBody(n.right.body) });
    } else if (ts.isPropertyAssignment(n) && (ts.isFunctionExpression(n.initializer) || ts.isArrowFunction(n.initializer))) {
      out.push({ name: n.name.getText(sf), counts: countBody(n.initializer.body) });
    } else if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))) {
      out.push({ name: n.name.text, counts: countBody(n.initializer.body) });
    }
    ts.forEachChild(n, visitTop);
  };
  visitTop(sf);
  return out;
}

function pyFunctions(source: string): FnCounts[] {
  const lines = source.split(/\r?\n/);
  const out: FnCounts[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)(?:async\s+)?def\s+([A-Za-z_]\w*)/.exec(lines[i] ?? "");
    if (!m) continue;
    const indent = (m[1] ?? "").length;
    const body: string[] = [];
    let j = i + 1;
    for (; j < lines.length; j++) {
      const l = lines[j] ?? "";
      if (l.trim() === "") { body.push(l); continue; }
      if (l.length - l.trimStart().length <= indent) break;
      body.push(l);
    }
    const c = zero();
    for (const l of body) {
      const t = l.trim();
      if (/^raise\b/.test(t) || /^assert\b/.test(t)) c.validation++;
      else if (/^except\b/.test(t)) c["error handling"]++;
      else if (/^(?:logging|logger|log)\.(?:error|warning|warn|info|debug|exception|critical)\(/.test(t) || /^print\(/.test(t)) c.logging++;
      if (/\b(?:authorize|authenticate|permission|is_admin|has_perm|login_required|check_permission)\w*\s*\(/i.test(t) || /^@(?:login_required|permission_required|requires_auth)/.test(t)) c.authorisation++;
    }
    out.push({ name: m[2] ?? "", counts: c });
  }
  return out;
}

const total = (fns: FnCounts[]): Counts => {
  const t = zero();
  for (const f of fns) for (const k of KINDS) t[k] += f.counts[k];
  return t;
};

const WHAT: Record<Kind, string> = {
  validation: "validation (a guard clause, check or raise)",
  authorisation: "authorisation checks",
  "error handling": "error handling (try/catch or .catch)",
  logging: "logging",
};

export function checkGuardRemoval(files: ReviewFile[]): { findings: ReviewFinding[]; notChecked: string[] } {
  const findings: ReviewFinding[] = [];
  const notChecked = new Set<string>();
  for (const raw of files) {
    const p = norm(raw.path);
    const isJs = JS.test(p), isPy = PY.test(p);
    if (!(isJs || isPy) || raw.before === null || raw.after === null || raw.before === raw.after) continue;
    if (isJs ? isTestPath(p) : isPythonTestPath(p)) continue;
    let before: FnCounts[] | null, after: FnCounts[] | null;
    try {
      before = isJs ? tsFunctions(p, raw.before) : pyFunctions(raw.before);
      after = isJs ? tsFunctions(p, raw.after) : pyFunctions(raw.after);
    } catch {
      notChecked.add(`removed guards in ${p} (the file could not be read)`);
      continue;
    }
    if (!before || !after) {
      notChecked.add("removed guards (the TypeScript library could not be loaded)");
      continue;
    }
    const tb = total(before), ta = total(after);
    const afterBy = new Map<string, FnCounts>();
    for (const f of after) if (!afterBy.has(f.name)) afterBy.set(f.name, f);
    for (const was of before) {
      const now = afterBy.get(was.name);
      if (!now) continue;
      for (const k of KINDS) {
        if (now.counts[k] < was.counts[k] && ta[k] < tb[k]) {
          findings.push({
            rule: "guard_removal",
            path: p,
            message: `${p}: "${was.name}" has less ${WHAT[k]} than before (${was.counts[k]} to ${now.counts[k]}). Was that on purpose?`,
          });
        }
      }
    }
  }
  return { findings, notChecked: [...notChecked] };
}
