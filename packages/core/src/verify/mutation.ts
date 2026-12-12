// src/verify/mutation.ts
//
// S4.2: small, deterministic mutants of the lines a change touched. A mutant is the changed code with ONE small edit (a comparison flipped,
// an operator swapped, a `!` dropped, a returned value replaced). If every selected test still passes with the edit in place, the tests do
// not look at what that line does. This file only makes the mutants; mutation_run.ts runs them.
//
// Choices, and where they come from (nothing here is a guess about what "should" work):
//   * Changed lines only, and lines no test ran are skipped by the caller: Petrović et al., "Practical Mutation Testing at Scale" (Google,
//     2021): mutants are made for the lines of a change, a mutant on a line no test ran survives for a reason coverage already reports, and
//     reporting it again is noise.
//   * One mutant per line, taken from a short fixed list (relational, logical, arithmetic, negation / boolean literal, returned value),
//     the same families as Google's ROR, LCR, AOR, UOI and a return-value operator. The pick is by priority and then position, so the same
//     change always gives the same mutants.
//   * Lines that only log are skipped (Google's "arid" lines): a surviving mutant there tells nobody anything.
//   * A mutant that does not parse is dropped here. A mutant that fails to load would make every test fail and read as "caught".
import { ts } from "ts-morph";

export interface Mutant {
  file: string;
  /** 1-based line of the edit. */
  line: number;
  operator: string;
  /** What was done, in words a person can read: `=== became !==`. */
  description: string;
  start: number;
  end: number;
  replacement: string;
}

export interface MutantSet {
  mutants: Mutant[];
  /** Changed lines that had a candidate edit whose result did not parse (dropped, never run). */
  invalid: number;
}

const JS_TS = /\.(?:[cm]?[jt]s|[jt]sx)$/i;

/** A source file this generator can read. Test files are the caller's to leave out. */
export function isMutableSource(path: string): boolean {
  return JS_TS.test(path);
}

interface Candidate extends Mutant {
  priority: number;
}

const RELATIONAL: Partial<Record<ts.SyntaxKind, string>> = {
  [ts.SyntaxKind.EqualsEqualsEqualsToken]: "!==",
  [ts.SyntaxKind.ExclamationEqualsEqualsToken]: "===",
  [ts.SyntaxKind.EqualsEqualsToken]: "!=",
  [ts.SyntaxKind.ExclamationEqualsToken]: "==",
  [ts.SyntaxKind.LessThanToken]: "<=",
  [ts.SyntaxKind.LessThanEqualsToken]: "<",
  [ts.SyntaxKind.GreaterThanToken]: ">=",
  [ts.SyntaxKind.GreaterThanEqualsToken]: ">",
};
const LOGICAL: Partial<Record<ts.SyntaxKind, string>> = {
  [ts.SyntaxKind.AmpersandAmpersandToken]: "||",
  [ts.SyntaxKind.BarBarToken]: "&&",
};
const ARITHMETIC: Partial<Record<ts.SyntaxKind, string>> = {
  [ts.SyntaxKind.PlusToken]: "-",
  [ts.SyntaxKind.MinusToken]: "+",
  [ts.SyntaxKind.AsteriskToken]: "/",
  [ts.SyntaxKind.SlashToken]: "*",
  [ts.SyntaxKind.PercentToken]: "*",
};

const ARID_CALLEE = /^(?:console|logger|log)(?:\.|$)/;

function isStringLike(node: ts.Node): boolean {
  return ts.isStringLiteralLike(node) || ts.isTemplateExpression(node);
}

function scriptKindOf(file: string): ts.ScriptKind {
  if (/\.tsx$/i.test(file)) return ts.ScriptKind.TSX;
  if (/\.jsx$/i.test(file)) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/i.test(file)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

/** True when `text` parses as `file` (syntax only: a type error is not a parse error, and the runners strip types). */
export function parsesCleanly(file: string, text: string): boolean {
  const out = ts.transpileModule(text, {
    fileName: file,
    reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2020, allowJs: true, jsx: ts.JsxEmit.Preserve },
  });
  return (out.diagnostics ?? []).length === 0;
}

export function applyMutant(text: string, m: Pick<Mutant, "start" | "end" | "replacement">): string {
  return text.slice(0, m.start) + m.replacement + text.slice(m.end);
}

/**
 * One mutant per changed line at most. `changedLines`: 1-based lines the change touched. `skipLines`: lines to leave alone (for example lines
 * no test ran). Same input, same output.
 */
export function generateMutants(file: string, text: string, changedLines: readonly number[], skipLines: ReadonlySet<number> = new Set()): MutantSet {
  const want = new Set(changedLines.filter((n) => !skipLines.has(n)));
  if (want.size === 0 || !isMutableSource(file)) return { mutants: [], invalid: 0 };
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.ES2020, true, scriptKindOf(file));
  const lineOf = (pos: number): number => sf.getLineAndCharacterOfPosition(pos).line + 1;
  const found: Candidate[] = [];
  const add = (priority: number, pos: number, start: number, end: number, replacement: string, operator: string, description: string): void => {
    const line = lineOf(pos);
    if (!want.has(line) || text.slice(start, end) === replacement) return;
    found.push({ file, line, operator, description, start, end, replacement, priority });
  };

  const visit = (node: ts.Node): void => {
    // Types and declarations of types hold no behaviour; a call that only logs is an arid line.
    if (ts.isTypeNode(node) || ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) return;
    if (ts.isCallExpression(node) && ARID_CALLEE.test(node.expression.getText(sf))) return;

    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken;
      const kind = op.kind;
      const rel = RELATIONAL[kind];
      const log = LOGICAL[kind];
      const arith = ARITHMETIC[kind];
      const opText = op.getText(sf);
      if (rel) add(1, op.getStart(sf), op.getStart(sf), op.getEnd(), rel, "relational", `${opText} became ${rel}`);
      else if (log) add(2, op.getStart(sf), op.getStart(sf), op.getEnd(), log, "logical", `${opText} became ${log}`);
      else if (arith && !(kind === ts.SyntaxKind.PlusToken && (isStringLike(node.left) || isStringLike(node.right)))) {
        add(3, op.getStart(sf), op.getStart(sf), op.getEnd(), arith, "arithmetic", `${opText} became ${arith}`);
      }
    } else if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) {
      add(4, node.getStart(sf), node.getStart(sf), node.operand.getStart(sf), "", "negation", "a ! was removed");
    } else if (node.kind === ts.SyntaxKind.TrueKeyword) {
      add(4, node.getStart(sf), node.getStart(sf), node.getEnd(), "false", "boolean", "true became false");
    } else if (node.kind === ts.SyntaxKind.FalseKeyword) {
      add(4, node.getStart(sf), node.getStart(sf), node.getEnd(), "true", "boolean", "false became true");
    } else if (ts.isReturnStatement(node) && node.expression) {
      const e = node.expression;
      const t = e.getText(sf);
      if (t !== "undefined" && t !== "null" && t !== "true" && t !== "false" && !/^void\s/.test(t)) {
        add(5, e.getStart(sf), e.getStart(sf), e.getEnd(), "undefined", "return", "the returned value became undefined");
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);

  // One per line: lowest priority number first, then the earliest position. Both are fixed, so the result is repeatable.
  const best = new Map<number, Candidate>();
  for (const c of found.sort((a, b) => a.priority - b.priority || a.start - b.start)) {
    if (!best.has(c.line)) best.set(c.line, c);
  }
  const mutants: Mutant[] = [];
  let invalid = 0;
  for (const c of [...best.values()].sort((a, b) => a.line - b.line)) {
    if (!parsesCleanly(file, applyMutant(text, c))) {
      invalid += 1;
      continue;
    }
    const { priority: _priority, ...m } = c;
    mutants.push(m);
  }
  return { mutants, invalid };
}
