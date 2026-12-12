// src/verify/breaking_change.ts
//
// S4.7 (master plan, round 3, session F): a change that REMOVES an export or CHANGES a signature other code may call.
//   - removed export        a name the file exported before and no longer does (function, class, const/let/var, interface, type, enum,
//                           `export { a as b }`, `export default`, and `exports.x` / `module.exports.x` in CommonJS)
//   - changed signature     an exported function (or const arrow/function) whose callers must change: a required parameter added or removed,
//                           a parameter type changed. Renaming a parameter, adding an optional / default / rest parameter is NOT flagged.
//   - removed class member  a public method or property of an exported class that is gone
// Each finding names the governed components that depend on this one (`depended_on_by`, learned by manifest/edges.ts), or says
// "dependents not known" when none are stored. Report-only; wording is a question, not a verdict.
//
// Not covered, stated: `export * from` (the names come from elsewhere), re-exported types, a change inside a type's body, overload sets
// (compared by their implementation signature only), and a changed return type. Python is not read.
import { createRequire } from "node:module";
import type { ReviewFile, ReviewFinding } from "./change_review.js";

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

const CODE = /\.(?:[cm]?[jt]sx?)$/;
const norm = (p: string): string => p.replace(/\\/g, "/").replace(/^\.\//, "");

export interface ExportSig {
  /** "function" carries a comparable parameter list; everything else only needs to exist. */
  kind: "function" | "class" | "other";
  /** Per parameter: required?, type text ("" in plain JavaScript or when not written), rest? */
  params?: { required: boolean; rest: boolean; type: string }[];
  /** Public class members, by name. */
  members?: string[];
}

export function exportsOf(path: string, source: string): { map: Map<string, ExportSig>; partial: boolean } | null {
  const ts = loadTs();
  if (!ts) return null;
  const sf = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const out = new Map<string, ExportSig>();
  let partial = false;
  const hasExport = (n: import("ts-morph").ts.Node): boolean => ((ts.getCombinedModifierFlags(n as import("ts-morph").ts.Declaration) & ts.ModifierFlags.Export) !== 0);
  const isDefault = (n: import("ts-morph").ts.Node): boolean => ((ts.getCombinedModifierFlags(n as import("ts-morph").ts.Declaration) & ts.ModifierFlags.Default) !== 0);
  const paramsOf = (ps: readonly import("ts-morph").ts.ParameterDeclaration[]): NonNullable<ExportSig["params"]> =>
    ps.filter((p) => !(ts.isIdentifier(p.name) && p.name.text === "this")).map((p) => ({
      required: p.questionToken === undefined && p.initializer === undefined && p.dotDotDotToken === undefined,
      rest: p.dotDotDotToken !== undefined,
      type: p.type ? p.type.getText(sf).replace(/\s+/g, " ") : "",
    }));
  const membersOf = (c: import("ts-morph").ts.ClassDeclaration): string[] =>
    c.members.flatMap((m) => {
      if (!m.name || ts.isPrivateIdentifier(m.name)) return [];
      const flags = ts.getCombinedModifierFlags(m as import("ts-morph").ts.Declaration);
      if (flags & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)) return [];
      return [m.name.getText(sf)];
    });
  // Local function signatures, so `function a() {}  export { a }` is read too.
  const locals = new Map<string, ExportSig>();
  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && st.name) locals.set(st.name.text, { kind: "function", params: paramsOf(st.parameters) });
    else if (ts.isClassDeclaration(st) && st.name) locals.set(st.name.text, { kind: "class", members: membersOf(st) });
    else if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (!ts.isIdentifier(d.name)) continue;
        const init = d.initializer;
        locals.set(d.name.text, init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) ? { kind: "function", params: paramsOf(init.parameters) } : { kind: "other" });
      }
    }
  }
  for (const st of sf.statements) {
    if (ts.isExportDeclaration(st)) {
      if (!st.exportClause) partial = true; // export * from "..."
      else if (ts.isNamedExports(st.exportClause)) {
        for (const e of st.exportClause.elements) {
          const local = (e.propertyName ?? e.name).text;
          out.set(e.name.text, st.moduleSpecifier ? { kind: "other" } : (locals.get(local) ?? { kind: "other" }));
        }
      } else if (ts.isNamespaceExport(st.exportClause)) out.set(st.exportClause.name.text, { kind: "other" });
    } else if (ts.isExportAssignment(st)) {
      out.set("default", { kind: "other" });
    } else if (hasExport(st)) {
      const name = isDefault(st) ? "default" : undefined;
      if (ts.isFunctionDeclaration(st)) out.set(name ?? st.name?.text ?? "default", { kind: "function", params: paramsOf(st.parameters) });
      else if (ts.isClassDeclaration(st)) out.set(name ?? st.name?.text ?? "default", { kind: "class", members: membersOf(st) });
      else if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) out.set(d.name.text, locals.get(d.name.text) ?? { kind: "other" });
      } else if (ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st) || ts.isEnumDeclaration(st) || ts.isModuleDeclaration(st)) {
        const n = (st as { name: import("ts-morph").ts.Node }).name;
        out.set(n.getText(sf), { kind: "other" });
      }
    }
  }
  // CommonJS: exports.x = ..., module.exports.x = ..., module.exports = { a, b }
  for (const m of source.matchAll(/^\s*(?:module\.)?exports\.([A-Za-z_$][\w$]*)\s*=/gm)) out.set(m[1] ?? "", { kind: "other" });
  for (const m of source.matchAll(/^\s*module\.exports\s*=\s*\{([^}]*)\}/gm)) {
    for (const part of (m[1] ?? "").split(",")) {
      const nm = /^\s*([A-Za-z_$][\w$]*)/.exec(part)?.[1];
      if (nm) out.set(nm, { kind: "other" });
    }
  }
  return { map: out, partial };
}

/** Why callers of `before` must change for `after`, or null when they need not. */
function signatureBreak(before: NonNullable<ExportSig["params"]>, after: NonNullable<ExportSig["params"]>): string | null {
  const req = (ps: typeof before): number => ps.filter((p) => p.required).length;
  if (req(after) > req(before)) return `now requires ${req(after)} argument${req(after) === 1 ? "" : "s"} (was ${req(before)})`;
  const hasRest = after.some((p) => p.rest);
  if (!hasRest && after.length < before.length) return `takes ${after.length} parameter${after.length === 1 ? "" : "s"} (was ${before.length})`;
  for (let i = 0; i < Math.min(before.length, after.length); i++) {
    const b = before[i]!, a = after[i]!;
    if (b.type !== "" && a.type !== "" && b.type !== a.type) return `parameter ${i + 1} changed type from ${b.type} to ${a.type}`;
    if (b.required !== a.required && !b.required) return `parameter ${i + 1} is no longer optional`;
  }
  return null;
}

export function checkBreakingChange(files: ReviewFile[], dependents: string[] | null): { findings: ReviewFinding[]; notChecked: string[] } {
  const findings: ReviewFinding[] = [];
  const notChecked = new Set<string>();
  const who = dependents && dependents.length > 0 ? `Components that depend on this one: ${dependents.join(", ")}.` : "(dependents not known: no dependency edges are stored for this component).";
  for (const raw of files) {
    const p = norm(raw.path);
    if (!CODE.test(p) || raw.before === null || raw.after === null || raw.before === raw.after) continue;
    let b: ReturnType<typeof exportsOf>, a: ReturnType<typeof exportsOf>;
    try {
      b = exportsOf(p, raw.before);
      a = exportsOf(p, raw.after);
    } catch {
      notChecked.add(`removed exports and changed signatures in ${p} (the file could not be read)`);
      continue;
    }
    if (!b || !a) {
      notChecked.add("removed exports and changed signatures (the TypeScript library could not be loaded)");
      continue;
    }
    if (a.partial || b.partial) notChecked.add(`names re-exported by "export * from" in ${p}`);
    for (const [name, was] of b.map) {
      const now = a.map.get(name);
      if (!now) {
        if (a.partial) continue; // it may still be re-exported through `export *`
        findings.push({ rule: "breaking_change", path: p, message: `${p}: export "${name}" was removed. Does anything still import it? ${who}` });
        continue;
      }
      if (was.kind === "function" && now.kind === "function" && was.params && now.params) {
        const why = signatureBreak(was.params, now.params);
        if (why) findings.push({ rule: "breaking_change", path: p, message: `${p}: the signature of "${name}" changed, it ${why}. Do existing callers still fit? ${who}` });
      }
      if (was.kind === "class" && now.kind === "class") {
        const kept = new Set(now.members ?? []);
        for (const m of was.members ?? []) {
          if (!kept.has(m)) findings.push({ rule: "breaking_change", path: p, message: `${p}: class "${name}" no longer has the member "${m}". Does anything still use it? ${who}` });
        }
      }
    }
  }
  return { findings, notChecked: [...notChecked] };
}
