// src/gates/flow_check.ts
// Follows a built string to where it is used, inside one function (or the module body): the line rules in security_gate.ts
// cannot see SQL that is built into a variable first, or a call whose string starts on the next line. It parses and never
// runs the code. It does not follow values between functions or files, and says nothing about them.
import { tmpdir } from "node:os";
import { ts } from "ts-morph";
import { spawnSync } from "../platform/spawn_sync.js";
import { PYTHON_FLOW_SCRIPT } from "./flow_check_python.js";

export interface FlowFinding {
  path: string;
  line: number;
  kind: "sql" | "shell";
}

export interface FlowResult {
  findings: FlowFinding[];
  notRead: { path: string; reason: string }[];
}

const SCRIPT_FILE_RE = /\.[cm]?[jt]sx?$/i;
const PYTHON_FILE_RE = /\.pyi?$/i;
/** Cheap pre-filter: a file with none of these has no place for a built string to arrive. */
const SCRIPT_SINK_HINT_RE = /\b(?:query|execute|exec|execSync|prepare|run|all|get|raw|\$queryRawUnsafe|\$executeRawUnsafe)\b/;
const PYTHON_SINK_HINT_RE = /\b(?:execute|executemany|executescript|exec_driver_sql|query|raw|system|popen|subprocess)\b/;
const SQL_TEXT_RE = /\bSELECT\b[\s\S]*\bFROM\b|\bINSERT\s+INTO\b|\bUPDATE\s+\S+\s+SET\b|\bDELETE\s+FROM\b|\bWHERE\s+[\w."`[\]]+\s*(?:=|<|>|\bLIKE\b|\bIN\b)/i;
const SQL_METHODS = new Set(["query", "execute", "exec", "prepare", "run", "all", "get", "raw", "$queryRawUnsafe", "$executeRawUnsafe"]);
const SHELL_RECEIVER_RE = /^(?:child_?process|cp|shell|proc)$/i;
const CONSTANT_NAME_RE = /^[A-Z][A-Z0-9_]*$/;

/** What an expression is: fixed text only, or text joined to something that is not fixed. */
interface Value {
  built: boolean;
  constant: boolean;
  text: string;
  /** Where the non-fixed join happens: the line a reader has to change. */
  at?: ts.Node;
}

/** The text is only searched for SQL words, so it is cut: a string that doubles on every line would otherwise grow without end. */
const MAX_TEXT = 4_000;
const clip = (parts: readonly string[]): string => parts.join(" ").slice(0, MAX_TEXT);
const constant = (text = ""): Value => ({ built: false, constant: true, text: text.slice(0, MAX_TEXT) });
const unknown = (): Value => ({ built: false, constant: false, text: "" });

function join(parts: Value[], node: ts.Node): Value {
  const text = clip(parts.map((p) => p.text));
  const inner = parts.find((p) => p.built);
  if (inner) return { built: true, constant: false, text, at: inner.at };
  if (parts.every((p) => p.constant)) return constant(text);
  // A join with no fixed text at all (a + b) may be arithmetic, not string building.
  return text.trim() ? { built: true, constant: false, text, at: node } : unknown();
}

function scopeOf(node: ts.Node): ts.Node {
  let current = node.parent;
  while (current && !ts.isFunctionLike(current) && !ts.isSourceFile(current)) current = current.parent;
  return current ?? node.getSourceFile();
}

/** Every value given to `name` in the nearest function or module that declares it, before `use`. */
function assignmentsTo(name: string, use: ts.Node): { values: ts.Expression[]; appended: ts.Expression[]; isParameter: boolean } {
  let scope: ts.Node | undefined = scopeOf(use);
  while (scope) {
    const values: ts.Expression[] = [];
    const appended: ts.Expression[] = [];
    let declared = false;
    const owner: ts.Node = scope;
    if (ts.isFunctionLike(owner) && owner.parameters.some((p) => ts.isIdentifier(p.name) && p.name.text === name)) {
      return { values: [], appended: [], isParameter: true };
    }
    const visit = (node: ts.Node): void => {
      if (node !== owner && ts.isFunctionLike(node)) return;
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name) {
        declared = true;
        if (node.initializer && node.pos < use.pos) values.push(node.initializer);
      }
      if (ts.isBinaryExpression(node) && node.pos < use.pos && ts.isIdentifier(node.left) && node.left.text === name) {
        if (node.operatorToken.kind === ts.SyntaxKind.EqualsToken) values.push(node.right);
        if (node.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken) appended.push(node.right);
      }
      ts.forEachChild(node, visit);
    };
    ts.forEachChild(owner, visit);
    if (declared) return { values, appended, isParameter: false };
    scope = ts.isSourceFile(owner) ? undefined : scopeOf(owner);
  }
  return { values: [], appended: [], isParameter: false };
}

/** One answer per variable and number of assignments seen. Without it, variables built from each other take exponential time. */
type Memo = Map<string, Value>;

function evaluate(node: ts.Expression, seen: Set<string>, memo: Memo): Value {
  if (ts.isStringLiteralLike(node)) return constant(node.text);
  if (ts.isNumericLiteral(node)) return constant(node.text);
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isAwaitExpression(node)) {
    return evaluate(node.expression, seen, memo);
  }
  if (ts.isTemplateExpression(node)) {
    const parts: Value[] = [constant(node.head.text)];
    for (const span of node.templateSpans) parts.push(evaluate(span.expression, seen, memo), constant(span.literal.text));
    return join(parts, node);
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    return join([evaluate(node.left, seen, memo), evaluate(node.right, seen, memo)], node);
  }
  if (ts.isConditionalExpression(node)) {
    const a = evaluate(node.whenTrue, seen, memo);
    const b = evaluate(node.whenFalse, seen, memo);
    if (a.built || b.built) return a.built ? a : b;
    return a.constant && b.constant ? constant(`${a.text} ${b.text}`) : unknown();
  }
  if (ts.isCallExpression(node)) {
    const callee = node.expression;
    if (ts.isIdentifier(callee) && /^(?:Number|parseInt|parseFloat)$/.test(callee.text)) return constant();
    if (ts.isPropertyAccessExpression(callee)) {
      if (callee.name.text === "concat") return join([evaluate(callee.expression, seen, memo), ...node.arguments.map((a) => evaluate(a, seen, memo))], node);
      // ids.map(() => "?").join(",") is a list of placeholders, not data.
      if (callee.name.text === "join" && ts.isCallExpression(callee.expression)) {
        const fn = callee.expression.arguments[0];
        if (fn && ts.isArrowFunction(fn) && !ts.isBlock(fn.body) && evaluate(fn.body, seen, memo).constant) return constant("?");
      }
    }
    if (ts.isPropertyAccessExpression(callee) && callee.name.text === "join" && ts.isIdentifier(callee.expression)) {
      return fixedList(callee.expression, seen, memo) ?? unknown();
    }
    return unknown();
  }
  if (ts.isIdentifier(node)) {
    const found = assignmentsTo(node.text, node);
    const key = `${node.text}@${scopeOf(node).pos}`;
    if (found.isParameter || seen.has(key)) return unknown();
    if (!found.values.length && !found.appended.length) return CONSTANT_NAME_RE.test(node.text) ? constant() : unknown();
    const memoKey = `${key}:${found.values.length}:${found.appended.length}`;
    const known = memo.get(memoKey);
    if (known) return known;
    const keep = (value: Value): Value => (memo.set(memoKey, value), value);
    const next = new Set(seen).add(key);
    const values = found.values.map((v) => evaluate(v, next, memo));
    const appended = found.appended.map((v) => evaluate(v, next, memo));
    const all = [...values, ...appended];
    const text = clip(all.map((v) => v.text));
    const built = all.find((v) => v.built);
    if (built) return keep({ built: true, constant: false, text, at: built.at });
    const grown = found.appended.find((_, i) => !appended[i]!.constant);
    if (grown && text.trim()) return keep({ built: true, constant: false, text, at: grown });
    return keep(all.every((v) => v.constant) ? constant(text) : unknown());
  }
  return unknown();
}

/** `const clauses = []; clauses.push("a = ?"); clauses.join(" AND ")`: a list that only ever receives fixed text is fixed text. */
function fixedList(list: ts.Identifier, seen: Set<string>, memo: Memo): Value | undefined {
  const found = assignmentsTo(list.text, list);
  if (found.isParameter || !found.values.length || !found.values.every(ts.isArrayLiteralExpression)) return undefined;
  const items: ts.Expression[] = found.values.flatMap((v) => [...(v as ts.ArrayLiteralExpression).elements]);
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && /^(?:push|unshift)$/.test(node.expression.name.text)
      && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === list.text) items.push(...node.arguments);
    ts.forEachChild(node, visit);
  };
  visit(scopeOf(list));
  const values = items.map((v) => evaluate(v, seen, memo));
  return values.every((v) => v.constant) ? constant(values.map((v) => v.text).join(" ")) : undefined;
}

function sinkKind(call: ts.CallExpression): "sql" | "shell" | undefined {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return /^(?:exec|execSync)$/.test(callee.text) ? "shell" : undefined;
  if (!ts.isPropertyAccessExpression(callee)) return undefined;
  const method = callee.name.text;
  if (/^(?:exec|execSync)$/.test(method) && SHELL_RECEIVER_RE.test(callee.expression.getText())) return "shell";
  return SQL_METHODS.has(method) ? "sql" : undefined;
}

function checkScript(path: string, content: string): FlowFinding[] {
  const source = ts.createSourceFile(path, content, ts.ScriptTarget.Latest, true);
  const found = new Map<string, FlowFinding>();
  const memo: Memo = new Map();
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && node.arguments.length > 0) {
      const kind = sinkKind(node);
      if (kind) {
        const value = evaluate(node.arguments[0]!, new Set(), memo);
        if (value.built && (kind === "shell" || SQL_TEXT_RE.test(value.text))) {
          const at = value.at ?? node;
          const line = source.getLineAndCharacterOfPosition(at.getStart(source)).line + 1;
          found.set(`${line}|${kind}`, { path, line, kind });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return [...found.values()];
}

/** The interpreter is looked up on PATH, never inside the project, and started from the temp folder. */
type PythonResult = (FlowFinding | { path: string; unread: true })[];

function runPython(files: { path: string; content: string }[]): PythonResult | undefined {
  for (const command of process.platform === "win32" ? ["python", "py", "python3"] : ["python3", "python"]) {
    const run = spawnSync([command, "-I", "-c", PYTHON_FLOW_SCRIPT], {
      input: JSON.stringify(files.map((f) => ({ path: f.path, content: f.content }))),
      cwd: tmpdir(),
      deadlineMs: 20_000,
      maxOutputBytes: 8 * 1024 * 1024,
    });
    const out = run.stdout.toString();
    if (run.exitCode !== 0 || !out) continue;
    try {
      return JSON.parse(out) as PythonResult;
    } catch {
      continue;
    }
  }
  return undefined;
}

export function flowCheck(files: { path: string; content: string }[]): FlowResult {
  const findings: FlowFinding[] = [];
  const notRead: FlowResult["notRead"] = [];
  const python: { path: string; content: string }[] = [];
  for (const file of files) {
    if (SCRIPT_FILE_RE.test(file.path) && SCRIPT_SINK_HINT_RE.test(file.content)) {
      try {
        findings.push(...checkScript(file.path, file.content));
      } catch {
        notRead.push({ path: file.path, reason: "SQL and shell strings were not followed through variables: the file could not be parsed" });
      }
    } else if (PYTHON_FILE_RE.test(file.path) && PYTHON_SINK_HINT_RE.test(file.content)) {
      python.push(file);
    }
  }
  if (python.length > 0) {
    const result = runPython(python);
    if (result) {
      for (const r of result) {
        if ("unread" in r) notRead.push({ path: r.path, reason: "SQL and shell strings were not followed through variables: the file could not be parsed" });
        else findings.push(r);
      }
    } else for (const f of python) notRead.push({ path: f.path, reason: "SQL and shell strings were not followed through variables: no Python interpreter could run the check" });
  }
  return { findings, notRead };
}
