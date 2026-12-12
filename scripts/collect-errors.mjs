#!/usr/bin/env node
// WP-3.4 collector: finds every place in packages/cli/src and packages/core/src that writes a failure or refusal message,
// and records which command can reach it.
//
//   node scripts/collect-errors.mjs                 print a summary
//   node scripts/collect-errors.mjs --json <file>   write the sites as JSON (sorted, no line numbers in the id)
//   node scripts/collect-errors.mjs --render <file> read docs/error-review-decisions.json and write the review table as markdown
//
// What it finds (by reading the syntax tree, not by text search):
//   throw      `throw new X(<message>)`
//   commander  `<program|cmd|command|...>.error(<message>)`
//   stderr     `console.error(...)`, `process.stderr.write(...)`, `printErr(...)`, `printError(...)`
//   json-usage `jsonUsageError(<message>, code)`
//   confirm    the first argument of `confirm(...)`, the question that is refused when no input is available
//   returned   `{ ok: false, message|reason|error|detail: <message> }`, a failure handed back as data (printed by a caller)
//   Wrappers: a local function that only passes its first parameter to one of the above (for example `fail(line)` in approve.ts) is
//   found automatically and its calls are collected as "stderr" sites. A call that passes a parameter straight through
//   (`printErr: (l) => console.error(l)`) is marked plumbing=true: it is not a message, its callers are.
// Not collected: test files (*.test.ts), `packages/cli/src/cli/commands/dashboard*` (out of scope in the plan), and the files under
// packages/core/src/llm/prompts (prompts are not messages to a person).
//
// How a message is tied to a command:
//   1. A site inside the `.action(...)` handler of a `.command("name")` chain belongs to that command ("direct").
//   2. Otherwise the script starts from each command's action handler, follows the names it uses (inside the same file, through local
//      functions, then through named imports to other files, and through each of those files in turn) and records the commands whose
//      walk reaches the site's file ("reached"). A walk goes by FILE once it leaves the handler's own file, so a command that imports
//      a helper file is listed for every message in that file, not only for the one function it calls. The list can be too long;
//      it is never too short for a statically imported call.
// What the script cannot see:
//   - a message built from a variable or a call (`err.message`, `${result.reason}`): it is recorded with dynamic=true and the
//     text it can see, and the person reading must follow the value to where it is built;
//   - a message returned as data (`{ ok: false, message: "..." }`) and printed elsewhere: those are not in the list;
//   - calls through a dynamic `import(variable)`, a callback passed by name, or `program.command` built in a loop;
//   - the `.command("x")` chains Commander builds from a variable name (the script follows `const a = program.command("a")`
//     and `a.command("b")` only).
import { readFileSync, readdirSync, statSync, writeFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLI_SRC = path.join(ROOT, "packages/cli/src");
const CORE_SRC = path.join(ROOT, "packages/core/src");

const SKIP_FILE = (rel) =>
  /\.test\.tsx?$/.test(rel) || /\/golden\//.test(rel) || /packages\/cli\/src\/cli\/commands\/dashboard/.test(rel) || /packages\/core\/src\/llm\/prompts\//.test(rel);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (name === "node_modules" || name === "dist") continue;
      walk(p, out);
    } else if (/\.(ts|mts)$/.test(name) && !name.endsWith(".d.ts")) out.push(p);
  }
  return out;
}

const rel = (p) => path.relative(ROOT, p).split(path.sep).join("/");

// ---------------------------------------------------------------------------------------------------------------------
// Load every source file once.
// ---------------------------------------------------------------------------------------------------------------------
const files = new Map(); // abs path -> { sf, text }
for (const dir of [CLI_SRC, CORE_SRC]) {
  for (const f of walk(dir)) {
    const text = readFileSync(f, "utf8");
    files.set(f, { text, sf: ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS) });
  }
}

function resolveSpecifier(fromFile, spec) {
  if (spec.startsWith(".")) {
    const base = path.resolve(path.dirname(fromFile), spec.replace(/\.(js|mjs)$/, ""));
    for (const cand of [base + ".ts", base + ".mts", path.join(base, "index.ts")]) if (files.has(cand)) return cand;
    return null;
  }
  const m = /^@purix\/core\/(.+)$/.exec(spec);
  if (m) {
    const base = path.join(CORE_SRC, m[1]);
    for (const cand of [base + ".ts", path.join(base, "index.ts")]) if (files.has(cand)) return cand;
  }
  return null;
}

// Named imports of a file: local name -> target file. Namespace imports map the namespace name too.
function importsOf(file) {
  const { sf } = files.get(file);
  const named = new Map();
  const all = new Set();
  const visit = (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const target = resolveSpecifier(file, node.moduleSpecifier.text);
      if (target) {
        all.add(target);
        const clause = node.importClause;
        if (clause) {
          if (clause.name) named.set(clause.name.text, target);
          const nb = clause.namedBindings;
          if (nb && ts.isNamedImports(nb)) for (const el of nb.elements) named.set(el.name.text, target);
          if (nb && ts.isNamespaceImport(nb)) named.set(nb.name.text, target);
        }
      }
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const target = resolveSpecifier(file, node.moduleSpecifier.text);
      if (target) all.add(target);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) {
      const target = resolveSpecifier(file, node.arguments[0].text);
      if (target) all.add(target);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return { named, all };
}
const IMPORTS = new Map();
for (const f of files.keys()) IMPORTS.set(f, importsOf(f));

// ---------------------------------------------------------------------------------------------------------------------
// Commands: `.command("name <arg>")` chains, with the span of their `.action(...)` handler.
// ---------------------------------------------------------------------------------------------------------------------
function chainRoot(expr) {
  let cur = expr;
  while (true) {
    if (ts.isCallExpression(cur) && ts.isIdentifier(cur.expression) && cur.arguments[0]) cur = cur.arguments[0]; // helper(program.command(..)) wraps the chain
    else if (ts.isCallExpression(cur)) cur = cur.expression;
    else if (ts.isPropertyAccessExpression(cur)) cur = cur.expression;
    else if (ts.isParenthesizedExpression(cur) || ts.isAwaitExpression(cur) || ts.isNonNullExpression(cur)) cur = cur.expression;
    else break;
  }
  return cur;
}
function chainCalls(expr) {
  // Calls in a fluent chain, outermost last: a.b(1).c(2) -> [{name:"b",call},{name:"c",call}]
  const calls = [];
  let cur = expr;
  while (ts.isCallExpression(cur)) {
    if (ts.isPropertyAccessExpression(cur.expression)) {
      calls.unshift({ name: cur.expression.name.text, call: cur });
      cur = cur.expression.expression;
    } else if (ts.isIdentifier(cur.expression) && cur.arguments[0]) cur = cur.arguments[0]; // helper(chain)
    else break;
    while (ts.isParenthesizedExpression(cur)) cur = cur.expression;
  }
  return calls;
}
const cmdName = (s) => s.trim().split(/\s+/)[0];

function commandsOf(file) {
  const { sf } = files.get(file);
  const varPath = new Map(); // variable -> command path
  const cmds = []; // { path, file, handler: {start,end} | null, description }
  const statements = [];
  const collect = (node) => {
    if (ts.isVariableDeclaration(node) && node.initializer) statements.push({ kind: "var", name: ts.isIdentifier(node.name) ? node.name.text : null, expr: node.initializer });
    else if (ts.isExpressionStatement(node)) statements.push({ kind: "expr", expr: node.expression });
    ts.forEachChild(node, collect);
  };
  collect(sf);
  // Two passes so that `const a = program.command("a")` is known before `a.command("b")` is read, whatever the order.
  for (let pass = 0; pass < 3; pass++) {
    cmds.length = 0;
    for (const st of statements) {
      const root = chainRoot(st.expr);
      if (!ts.isIdentifier(root)) continue;
      const calls = chainCalls(st.expr);
      const cc = calls.filter((c) => c.name === "command" && c.call.arguments[0] && ts.isStringLiteralLike(c.call.arguments[0]));
      if (cc.length === 0) continue;
      let parentPath = varPath.get(root.text) ?? "";
      let last = parentPath;
      for (const c of cc) {
        last = (parentPath ? parentPath + " " : "") + cmdName(c.call.arguments[0].text);
        parentPath = last;
      }
      const action = calls.find((c) => c.name === "action");
      let handler = null;
      if (action && action.call.arguments[0]) {
        const a = action.call.arguments[0];
        handler = { start: a.getStart(sf), end: a.getEnd(), node: a };
      }
      if (st.kind === "var" && st.name) varPath.set(st.name, last);
      cmds.push({ path: last, file, handler });
    }
  }
  return cmds;
}

const COMMANDS = [];
const ALL_COMMAND_PATHS = new Set(); // every registered command path, with or without an action (groups like `provider` have none)
for (const f of files.keys()) {
  if (!f.startsWith(CLI_SRC)) continue;
  if (SKIP_FILE(rel(f))) continue;
  for (const c of commandsOf(f)) {
    ALL_COMMAND_PATHS.add(c.path);
    if (c.handler) COMMANDS.push(c);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Reach: from a handler, through local functions and named imports, then by file.
// ---------------------------------------------------------------------------------------------------------------------
function topLevelFunctions(file) {
  const { sf } = files.get(file);
  const map = new Map();
  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && st.name) map.set(st.name.text, st);
    else if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name) && d.initializer) map.set(d.name.text, d.initializer);
  }
  return map;
}
const LOCALS = new Map();
const localsOf = (f) => (LOCALS.has(f) ? LOCALS.get(f) : (LOCALS.set(f, topLevelFunctions(f)), LOCALS.get(f)));

function identifiersIn(node, acc) {
  const v = (n) => {
    if (ts.isIdentifier(n)) acc.add(n.text);
    ts.forEachChild(n, v);
  };
  v(node);
}

function reachOfCommand(cmd) {
  const reached = new Set([cmd.file]);
  const queueFiles = [];
  const seenLocal = new Set();
  const names = new Set();
  identifiersIn(cmd.handler.node, names);
  const work = [...names];
  const imp = IMPORTS.get(cmd.file);
  const locals = localsOf(cmd.file);
  const dynamicIn = (node) => {
    const v = (n) => {
      if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword && n.arguments[0] && ts.isStringLiteralLike(n.arguments[0])) {
        const t = resolveSpecifier(cmd.file, n.arguments[0].text);
        if (t) queueFiles.push(t);
      }
      ts.forEachChild(n, v);
    };
    v(node);
  };
  dynamicIn(cmd.handler.node);
  while (work.length) {
    const n = work.pop();
    if (seenLocal.has(n)) continue;
    seenLocal.add(n);
    if (locals.has(n)) {
      const more = new Set();
      identifiersIn(locals.get(n), more);
      dynamicIn(locals.get(n));
      for (const m of more) if (!seenLocal.has(m)) work.push(m);
    }
    if (imp.named.has(n)) queueFiles.push(imp.named.get(n));
  }
  // From here on by file.
  const stack = [...queueFiles];
  while (stack.length) {
    const f = stack.pop();
    if (reached.has(f)) continue;
    reached.add(f);
    for (const t of IMPORTS.get(f)?.all ?? []) if (!reached.has(t)) stack.push(t);
  }
  return reached;
}
for (const c of COMMANDS) c.reach = reachOfCommand(c);

// READ_ONLY_COMMANDS from cli.ts (the set literal).
function readOnlySet() {
  const text = readFileSync(path.join(CLI_SRC, "cli.ts"), "utf8");
  const m = /const READ_ONLY_COMMANDS = new Set\(\[([\s\S]*?)\]\);/.exec(text);
  const set = new Set();
  if (m) for (const s of m[1].matchAll(/^\s*"([^"]+)"/gm)) set.add(s[1]);
  return set;
}
const READ_ONLY = readOnlySet();

// Priority group of a command, in the order the plan asks for.
function groupOf(cmdPath) {
  if (!cmdPath) return 99;
  const top = cmdPath.split(" ")[0];
  // The named groups win over the read-only set, because `login`, `approve`, `provider set`, `tools` and `config` are in READ_ONLY_COMMANDS
  // too (they skip reconcile) but the plan reviews them as their own groups.
  if (["login", "logout", "auth"].includes(top)) return 2;
  if (["index"].includes(top)) return 3;
  if (["change", "create", "modify", "delete", "undo"].includes(top)) return 4;
  if (top === "provider") return 5;
  if (["approve", "deny"].includes(top)) return 6;
  if (top === "tools") return 7;
  if (top === "config") return 8;
  if (READ_ONLY.has(cmdPath)) return 1;
  return 10;
}
const GROUP_NAME = { 1: "read-only", 2: "login and auth", 3: "index", 4: "change, create, modify, delete, undo", 5: "provider", 6: "approve and deny", 7: "tools", 8: "config", 9: "shared: reached by four or more commands (most of core)", 10: "other commands", 99: "no command reaches it (process-level or unreachable by the walk)" };

// ---------------------------------------------------------------------------------------------------------------------
// Sites.
// ---------------------------------------------------------------------------------------------------------------------
const COMMANDER_OBJECTS = new Set(["program", "cmd", "command", "thisCommand", "actionCommand", "cli", "root", "parent", "sub"]);
function calleeText(expr) {
  if (ts.isIdentifier(expr)) return expr.text;
  if (ts.isPropertyAccessExpression(expr)) return calleeText(expr.expression) + "." + expr.name.text;
  return null;
}
// Local functions that only pass their first parameter on to a sink (for example `fail(line)` in approve.ts calls `ctx.printErr(line)`).
// The messages are at the calls of the wrapper, so the wrapper's name is a sink too. Found by repeating until nothing new is found.
const SINK_BY_FILE = new Map(); // abs file -> Set of wrapper names (a name only counts in the file that defines it)
const sinksIn = (f) => (SINK_BY_FILE.has(f) ? SINK_BY_FILE.get(f) : (SINK_BY_FILE.set(f, new Set()), SINK_BY_FILE.get(f)));
function findWrappers() {
  const baseKind = (call, f) => {
    const t = calleeText(call.expression);
    if (!t) return false;
    if (t === "console.error" || t === "process.stderr.write" || t === "jsonUsageError") return true;
    if (/(^|\.)print(Err|Error)$/.test(t)) return true;
    return sinksIn(f).has(t);
  };
  for (let round = 0; round < 4; round++) {
    let added = 0;
    for (const [f, { sf }] of files) {
      if (SKIP_FILE(rel(f))) continue;
      const visit = (node) => {
        const fnLike = (ts.isFunctionDeclaration(node) && node.name) || (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)));
        if (fnLike) {
          const fn = ts.isFunctionDeclaration(node) ? node : node.initializer;
          const name = ts.isFunctionDeclaration(node) ? node.name.text : node.name.text;
          const p0 = fn.parameters[0];
          if (p0 && ts.isIdentifier(p0.name) && fn.body && !sinksIn(f).has(name) && !/^(print|printErr|printError|run[A-Z].*)$/.test(name)) {
            let passes = false;
            const look = (n) => {
              if (ts.isCallExpression(n) && baseKind(n, f)) {
                const a = n.arguments[0];
                if (a && containsBare(a, p0.name.text)) passes = true;
              }
              ts.forEachChild(n, look);
            };
            look(fn.body);
            if (passes) { sinksIn(f).add(name); added++; }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
    if (!added) break;
  }
}
// True when `name` is the message itself or a piece of it (`name`, `\`...${name}\``, `"..." + name`), not `name.field` or `name(...)`.
function containsBare(node, name) {
  if (ts.isIdentifier(node)) return node.text === name;
  if (ts.isParenthesizedExpression(node)) return containsBare(node.expression, name);
  if (ts.isTemplateExpression(node)) return node.templateSpans.some((sp) => containsBare(sp.expression, name));
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) return containsBare(node.left, name) || containsBare(node.right, name);
  if (ts.isConditionalExpression(node)) return containsBare(node.whenTrue, name) || containsBare(node.whenFalse, name);
  return false;
}
findWrappers();

function kindOf(call, sf, f) {
  const t = calleeText(call.expression);
  if (!t) return null;
  if (sinksIn(f).has(t)) return "stderr";
  if (t === "console.error") return "stderr";
  if (t === "process.stderr.write") return "stderr";
  if (t === "printErr" || t === "printError" || t.endsWith(".printErr") || t.endsWith(".printError")) return "stderr";
  if (t === "jsonUsageError") return "json-usage";
  if (t === "confirm") return "confirm";
  const m = /^(\w+)\.error$/.exec(t);
  if (m && COMMANDER_OBJECTS.has(m[1])) return "commander";
  return null;
}
function messageNode(kind, call) {
  const a = call.arguments[0];
  return a ?? null;
}
function literalText(node) {
  // The text a reader can see: string pieces joined, `${...}` shown as {…}.
  if (!node) return { text: "", dynamic: true, parts: 0 };
  if (ts.isStringLiteralLike(node)) return { text: node.text, dynamic: false, parts: 1 };
  if (ts.isTemplateExpression(node)) {
    let s = node.head.text;
    for (const sp of node.templateSpans) s += "{…}" + sp.literal.text;
    return { text: s, dynamic: true, parts: 1 + node.templateSpans.length };
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const l = literalText(node.left);
    const r = literalText(node.right);
    return { text: l.text + r.text, dynamic: l.dynamic || r.dynamic, parts: l.parts + r.parts };
  }
  if (ts.isParenthesizedExpression(node)) return literalText(node.expression);
  if (ts.isConditionalExpression(node)) {
    const a = literalText(node.whenTrue);
    const b = literalText(node.whenFalse);
    return { text: `${a.text} | ${b.text}`, dynamic: true, parts: a.parts + b.parts };
  }
  if (ts.isCallExpression(node) || ts.isIdentifier(node) || ts.isPropertyAccessExpression(node) || ts.isAsExpression(node)) return { text: "{" + node.getText().slice(0, 80) + "}", dynamic: true, parts: 0 };
  return { text: "{" + node.getText().slice(0, 80) + "}", dynamic: true, parts: 0 };
}

function enclosingInfo(node) {
  let inCatch = false;
  let fn = null;
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isCatchClause(p)) inCatch = true;
    if (!fn && (ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p)) && p.name) fn = p.name.getText();
    if (!fn && (ts.isArrowFunction(p) || ts.isFunctionExpression(p))) {
      const par = p.parent;
      if (par && ts.isVariableDeclaration(par) && ts.isIdentifier(par.name)) fn = par.name.text;
    }
  }
  return { inCatch, fn };
}

const sites = [];
for (const [f, { sf, text }] of files) {
  const r = rel(f);
  if (SKIP_FILE(r)) continue;
  const lineOf = (n) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const visit = (node) => {
    if (ts.isThrowStatement(node) && node.expression && ts.isNewExpression(node.expression)) {
      const ne = node.expression;
      const cls = ne.expression.getText();
      const arg = ne.arguments?.[0] ?? null;
      const lit = literalText(arg);
      sites.push(mk("throw", cls, node, arg, lit));
    } else if (ts.isCallExpression(node)) {
      const k = kindOf(node, sf, f);
      if (k) {
        const arg = messageNode(k, node);
        const lit = literalText(arg);
        const site = mk(k, calleeText(node.expression), node, arg, lit);
        // A call that passes a parameter straight through (`printErr: (l) => console.error(l)`) is plumbing: the messages are at its callers.
        if (arg && ts.isIdentifier(arg)) {
          for (let p = node.parent; p; p = p.parent) {
            if ((ts.isArrowFunction(p) || ts.isFunctionExpression(p) || ts.isFunctionDeclaration(p)) && p.parameters.some((q) => ts.isIdentifier(q.name) && q.name.text === arg.text)) { site.plumbing = true; break; }
          }
        }
        sites.push(site);
      }
    } else if (ts.isObjectLiteralExpression(node)) {
      // A failure returned as data: `{ ok: false, message: "..." }` (also `reason`, `error`, `detail`). Printed somewhere else.
      const props = node.properties.filter(ts.isPropertyAssignment);
      const okFalse = props.some((q) => q.name.getText() === "ok" && q.initializer.kind === ts.SyntaxKind.FalseKeyword);
      if (okFalse) {
        for (const q of props) {
          if (["message", "reason", "error", "detail"].includes(q.name.getText())) {
            const lit = literalText(q.initializer);
            sites.push(mk("returned", `ok:false ${q.name.getText()}`, q, q.initializer, lit));
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  function mk(kind, callee, node, arg, lit) {
    const info = enclosingInfo(node);
    const start = node.getStart(sf);
    return {
      file: r,
      line: lineOf(node),
      kind,
      callee,
      plumbing: false,
      text: lit.text.replace(/\s+/g, " ").trim(),
      dynamic: lit.dynamic,
      inCatch: info.inCatch,
      fn: info.fn,
      source: text.slice(start, Math.min(node.getEnd(), start + 400)).replace(/\s+/g, " "),
      pos: start,
      abs: f,
    };
  }
  visit(sf);
}

// Tie each site to commands.
for (const s of sites) {
  const direct = COMMANDS.filter((c) => c.file === s.abs && s.pos >= c.handler.start && s.pos < c.handler.end).map((c) => c.path);
  const reachedBy = COMMANDS.filter((c) => c.reach.has(s.abs)).map((c) => c.path);
  s.direct = [...new Set(direct)].sort();
  s.reached = [...new Set(reachedBy)].sort();
  const all = s.direct.length ? s.direct : s.reached;
  s.command = s.direct.length ? s.direct.join(", ") : s.reached.length ? s.reached.length > 6 ? `${s.reached.slice(0, 4).join(", ")} and ${s.reached.length - 4} more` : s.reached.join(", ") : "";
  const groups = all.map(groupOf);
  if (s.direct.length) s.group = Math.min(...groups);
  else if (s.reached.length === 0) s.group = 99;
  else if (s.reached.length <= 3) s.group = Math.min(...groups);
  else s.group = 9; // reached by four or more commands: a shared message, reviewed after the groups above
  s.sharedBy = s.direct.length ? 0 : s.reached.length;
  s.package = s.file.startsWith("packages/core/") ? "core" : "cli";
  s.readOnlyPath = all.length > 0 && all.every((c) => READ_ONLY.has(c));
  // A stable id that survives a line move: file, kind, and the visible text with a counter for repeats.
  s.idBase = `${s.file}|${s.kind}|${s.text}`;
}
const seen = new Map();
sites.sort((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1));
for (const s of sites) {
  const n = (seen.get(s.idBase) ?? 0) + 1;
  seen.set(s.idBase, n);
  s.id = `${s.idBase}|${n}`;
}

// A message that tells the person to run `purix <word>` must name a command that exists. Checked against every `.command("...")` the script found,
// so a hidden or legacy command counts as existing; a name only built from a variable is not seen (it would be reported, not hidden).
const PROSE_WORDS = new Set(["or", "and", "will", "is", "to", "in", "from", "on", "as", "for", "the", "a", "can", "does", "never", "reads", "ships", "has", "was", "with", "but", "when", "that", "not", "no"]); // English after the word purix, not a command
const TOP_COMMANDS = new Set([...ALL_COMMAND_PATHS].map((p) => p.split(" ")[0]).concat(["help"]));
function commandReferences(text) {
  const bad = [];
  for (const m of text.matchAll(/purix ([a-z][a-z-]*)/g)) if (!TOP_COMMANDS.has(m[1]) && !PROSE_WORDS.has(m[1])) bad.push(m[1]);
  return bad;
}
for (const s of sites) s.unknownCommandRefs = [...new Set(commandReferences(s.text))];

function publicSite(s) {
  const rest = { ...s };
  delete rest.abs;
  delete rest.pos;
  delete rest.idBase;
  return rest;
}

// ---------------------------------------------------------------------------------------------------------------------
// Output.
// ---------------------------------------------------------------------------------------------------------------------
const args = process.argv.slice(2);
const argOf = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);

if (argOf("--json")) {
  const out = { generatedFrom: "scripts/collect-errors.mjs", readOnlyCommands: [...READ_ONLY].sort(), commands: COMMANDS.map((c) => c.path).sort(), sites: sites.map(publicSite) };
  writeFileSync(argOf("--json"), JSON.stringify(out, null, 2) + "\n");
}

if (argOf("--render")) {
  const decisionsFile = path.join(ROOT, "docs/error-review-decisions.json");
  const decisions = existsSync(decisionsFile) ? JSON.parse(readFileSync(decisionsFile, "utf8")) : { rows: {} };
  const esc = (s) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
  const byGroup = new Map();
  for (const s of sites) {
    if (!byGroup.has(s.group)) byGroup.set(s.group, []);
    byGroup.get(s.group).push(s);
  }
  const statusCount = {};
  let md = "";
  const order = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 99];
  for (const g of order) {
    const rows = byGroup.get(g);
    if (!rows) continue;
    md += `\n### ${GROUP_NAME[g]} (${rows.length})\n\n| Text | Where | Command | Next step | Proposed text | Status |\n| --- | --- | --- | --- | --- | --- |\n`;
    for (const s of rows) {
      const d = decisions.rows?.[s.id] ?? {};
      const status = d.status ?? "not read";
      statusCount[status] = (statusCount[status] ?? 0) + 1;
      md += `| \`${esc(s.text.length > 160 ? s.text.slice(0, 157) + "..." : s.text)}\`${s.dynamic ? " (dynamic)" : ""} | \`${s.file.replace("packages/", "")}:${s.line}\` ${s.kind} | ${esc(s.command || "none")} | ${esc(d.nextStep ?? "")} | ${esc(d.proposed ?? "")} | ${status} |\n`;
    }
  }
  writeFileSync(argOf("--render"), JSON.stringify({ statusCount, total: sites.length }) + "\n" + md);
}

if (!argOf("--json") && !argOf("--render")) {
  const byKind = {};
  for (const s of sites) byKind[`${s.package} ${s.kind}`] = (byKind[`${s.package} ${s.kind}`] ?? 0) + 1;
  console.log(`commands with an action handler: ${COMMANDS.length}`);
  console.log(`message sites: ${sites.length}`);
  console.log(byKind);
  const byGroupCount = {};
  for (const s of sites) byGroupCount[GROUP_NAME[s.group]] = (byGroupCount[GROUP_NAME[s.group]] ?? 0) + 1;
  console.log(byGroupCount);
  console.log(`dynamic (message not fully visible): ${sites.filter((s) => s.dynamic).length}`);
  console.log(`no command found: ${sites.filter((s) => !s.command).length}`);
  const refs = sites.filter((s) => s.unknownCommandRefs.length);
  console.log(`messages that name a command that is not registered: ${refs.length}`);
  for (const s of refs) console.log(`  ${s.file}:${s.line} -> ${s.unknownCommandRefs.join(", ")}`);
}
