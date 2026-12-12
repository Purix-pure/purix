// src/verify/api_surface.ts
//
// S4.4 and S4.6 (master plan, round 3, session F): check what a change USES from an installed package against the package's own installed
// type declarations.
//   S4.4  an imported name, or a member reached through an imported package, that the installed declarations do not have  -> rule "api_surface"
//   S4.6  an API the installed declarations mark @deprecated                                                              -> rule "version_fit"
//         (an API the installed version does not have is the S4.4 finding, worded with the installed version and the declared range)
//
// Report-only: these are review findings, never a block. A package with no declarations installed is returned as "not checked", never as a pass.
//
// How: the changed file's NEW text is put in a one-file TypeScript program (in memory, nothing written) whose module resolution reads the
// project's real node_modules. The checker then answers for each new `import {x}` and each new `expr.member`. Plain JavaScript is read the
// same way (allowJs, checkJs off), so a project with no tsconfig is covered too. Only names the change INTRODUCED are looked at.
//
// Where it does not apply, stated:
//  - Python: pyright already reports an unknown module member or import symbol during verification (measured 2026-11-28: `os.nopefn()`,
//    `from os import nope`, `json.nopeloads`, an attribute of a `requests` response). This module does not look at .py files.
//  - TypeScript with declarations installed: tsc in verification already fails on these; this adds the deprecation note and covers JavaScript.
//  - A union-typed receiver is skipped (a member missing from one arm is not a mistake), and `any` is skipped (nothing is known).
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { builtinModules } from "node:module";
import { dirname, join, posix, resolve } from "node:path";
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

const JS_EXT = /\.(?:[cm]?[jt]sx?)$/;
const JS_ONLY = /\.(?:[cm]?jsx?)$/;
const NODE_BUILTINS = new Set(builtinModules.map((m) => m.replace(/^node:/, "")));
const MAX_API_FINDINGS = 10;
const norm = (p: string): string => p.replace(/\\/g, "/").replace(/^\.\//, "");

function packageNameOf(spec: string): string {
  const parts = spec.split("/");
  return spec.startsWith("@") ? parts.slice(0, 2).join("/") : (parts[0] ?? spec);
}
const isBare = (spec: string): boolean => !(spec.startsWith(".") || spec.startsWith("/") || spec.startsWith("#") || /^[a-z]+:/i.test(spec)) && !NODE_BUILTINS.has(packageNameOf(spec));

interface Pkg { name: string; version: string | null }
/** The package a declaration file belongs to, read from the node_modules path it sits in. null = not inside node_modules. */
function packageOfFile(fileName: string): Pkg | null {
  const p = fileName.replace(/\\/g, "/");
  const i = p.lastIndexOf("/node_modules/");
  if (i < 0) return null;
  const rest = p.slice(i + "/node_modules/".length).split("/");
  const name = rest[0]?.startsWith("@") ? rest.slice(0, 2).join("/") : (rest[0] ?? "");
  if (name === "") return null;
  let version: string | null = null;
  try {
    version = (JSON.parse(readFileSync(`${p.slice(0, i)}/node_modules/${name}/package.json`, "utf8")) as { version?: string }).version ?? null;
  } catch { /* no readable package.json: version unknown */ }
  // "@types/lodash" describes "lodash"; say which package the person imports.
  if (name.startsWith("@types/")) return { name: name.slice(7).replace("__", "/"), version: version ? `${version}, types from ${name}` : `types from ${name}` };
  return { name, version };
}

function declaredRange(baseDir: string, name: string): string | null {
  try {
    const j = JSON.parse(readFileSync(join(baseDir, "package.json"), "utf8")) as Record<string, Record<string, string> | undefined>;
    for (const k of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
      const v = j[k]?.[name];
      if (typeof v === "string") return v;
    }
  } catch { /* none */ }
  return null;
}

const where = (p: Pkg, baseDir: string): string => {
  const range = declaredRange(baseDir, p.name);
  return `${p.name}${p.version ? `@${p.version}` : ""}${range ? ` (declared ${range})` : ""}`;
};

interface Use { kind: "name" | "member"; key: string; node: import("ts-morph").ts.Node; name: string }

export function checkInstalledApi(files: ReviewFile[], baseDir: string): { findings: ReviewFinding[]; notChecked: string[] } {
  const findings: ReviewFinding[] = [];
  const notChecked = new Set<string>();
  const targets = files.filter((f) => f.after !== null && f.before !== f.after && JS_EXT.test(norm(f.path)));
  if (targets.length === 0) return { findings, notChecked: [] };
  const ts = loadTs();
  if (!ts) return { findings, notChecked: ["installed-package API check (the TypeScript library could not be loaded)"] };

  // Cheap gate: nothing to do for a file that imports no installed-looking package.
  const worth = targets.filter((f) => /(?:from\s*|import\s*\(?\s*|require\s*\(\s*)["'][^./#][^"']*["']/.test(f.after ?? ""));
  if (worth.length === 0) return { findings, notChecked: [] };

  // The standard library (Array, Promise, ...) comes from the project's own TypeScript when it is installed. Without it, a member of a built-in
  // type is unknowable, and the member checks are limited to names imported from a package (see the receiver gate below).
  const libDir = ((): string | null => {
    try {
      const d = join(dirname(createRequire(join(baseDir, "x.js")).resolve("typescript/package.json")), "lib");
      return existsSync(join(d, "lib.d.ts")) ? d : null;
    } catch {
      return null;
    }
  })();
  const options: import("ts-morph").ts.CompilerOptions = {
    allowJs: true, checkJs: false, noEmit: true, noLib: !libDir, types: [], skipLibCheck: true, noResolve: false,
    target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.Preserve, moduleResolution: ts.ModuleResolutionKind.Bundler,
    resolveJsonModule: true, jsx: ts.JsxEmit.Preserve, maxNodeModuleJsDepth: 0, allowImportingTsExtensions: true,
  };
  const text = new Map<string, string>(worth.map((f) => [resolve(baseDir, norm(f.path)), f.after ?? ""]));
  const host = ts.createCompilerHost(options, true);
  const realGet = host.getSourceFile.bind(host);
  host.getSourceFile = (fileName, langOrOpts, onError, shouldCreate) => {
    const t = text.get(resolve(fileName));
    return t === undefined ? realGet(fileName, langOrOpts, onError, shouldCreate) : ts.createSourceFile(fileName, t, langOrOpts, true);
  };
  const realExists = host.fileExists.bind(host);
  host.fileExists = (f) => text.has(resolve(f)) || realExists(f);
  const realRead = host.readFile.bind(host);
  host.readFile = (f) => text.get(resolve(f)) ?? realRead(f);
  host.getCurrentDirectory = () => baseDir;
  if (libDir) {
    host.getDefaultLibLocation = () => libDir;
    host.getDefaultLibFileName = () => join(libDir, "lib.d.ts");
  }

  let program: import("ts-morph").ts.Program;
  try {
    program = ts.createProgram([...text.keys()], options, host);
  } catch (err) {
    return { findings, notChecked: [`installed-package API check (${err instanceof Error ? err.message : String(err)})`] };
  }
  const checker = program.getTypeChecker();

  const collect = (sf: import("ts-morph").ts.SourceFile): Use[] => {
    const uses: Use[] = [];
    const visit = (n: import("ts-morph").ts.Node): void => {
      if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier) && isBare(n.moduleSpecifier.text)) {
        const nb = n.importClause?.namedBindings;
        if (nb && ts.isNamedImports(nb)) for (const e of nb.elements) uses.push({ kind: "name", key: `${n.moduleSpecifier.text}::${(e.propertyName ?? e.name).text}`, node: e.name, name: (e.propertyName ?? e.name).text });
      } else if (ts.isVariableDeclaration(n) && ts.isObjectBindingPattern(n.name) && n.initializer && ts.isCallExpression(n.initializer) && ts.isIdentifier(n.initializer.expression) && n.initializer.expression.text === "require") {
        const arg = n.initializer.arguments[0];
        if (arg && ts.isStringLiteralLike(arg) && isBare(arg.text)) {
          for (const e of n.name.elements) {
            const nm = e.propertyName ?? e.name;
            if (ts.isIdentifier(nm)) uses.push({ kind: "member", key: `require(${arg.text}).${nm.text}`, node: e, name: nm.text });
          }
        }
      } else if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.name)) {
        uses.push({ kind: "member", key: `${n.expression.getText(sf)}.${n.name.text}`, node: n, name: n.name.text });
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
    return uses;
  };

  const seenUntyped = new Set<string>();
  for (const f of worth) {
    if (findings.length >= MAX_API_FINDINGS) break;
    const sf = program.getSourceFile(resolve(baseDir, norm(f.path)));
    if (!sf) continue;
    const oldKeys = new Set(f.before === null ? [] : collect(ts.createSourceFile(norm(f.path), f.before, ts.ScriptTarget.Latest, true)).map((u) => u.key));
    const p = norm(f.path);
    // Only a package the file itself imports can be the subject of a finding. Without the TypeScript lib loaded, `Array` and `Promise`
    // members would otherwise resolve to the partial declarations that @types/node adds to them (measured: 430 false findings on this repo).
    const imported = new Set([...(f.after ?? "").matchAll(/(?:from\s*|import\s*\(?\s*|require\s*\(\s*)["']([^"'\n]+)["']/g)].map((m) => packageNameOf(m[1] ?? "")).filter((n) => isBare(n)));
    const line = (n: import("ts-morph").ts.Node): number => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;

    // Which installed package does each NEW bare import point at, and does it have declarations?
    const oldSpecs = new Set(f.before === null ? [] : [...f.before.matchAll(/["']([^"'\n]+)["']/g)].map((m) => m[1] ?? ""));
    for (const m of (f.after ?? "").matchAll(/(?:from\s*|import\s*\(?\s*|require\s*\(\s*)["']([^"'\n]+)["']/g)) {
      const spec = m[1] ?? "";
      if (!isBare(spec) || oldSpecs.has(spec)) continue;
      const res = ts.resolveModuleName(spec, sf.fileName, options, host).resolvedModule;
      if (res && JS_ONLY.test(res.resolvedFileName) && !seenUntyped.has(packageNameOf(spec))) {
        seenUntyped.add(packageNameOf(spec));
        notChecked.add(`names and members imported from "${packageNameOf(spec)}" (no type declarations are installed for it)`);
      }
    }

    for (const u of collect(sf)) {
      if (findings.length >= MAX_API_FINDINGS) break;
      if (oldKeys.has(u.key)) continue;
      let sym: import("ts-morph").ts.Symbol | undefined;
      let missing = false;
      let pkgOf: Pkg | null = null;
      try {
        if (u.kind === "name") {
          const alias = checker.getSymbolAtLocation(u.node);
          if (!alias) continue;
          const target = alias.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(alias) : alias;
          if (target.escapedName === "unknown" || (target.flags === ts.SymbolFlags.None && !target.declarations)) {
            // Unresolved: the module has declarations only if it resolved to a declaration file.
            const spec = (u.node.parent.parent.parent.parent as import("ts-morph").ts.ImportDeclaration).moduleSpecifier;
            const res = ts.isStringLiteral(spec) ? ts.resolveModuleName(spec.text, sf.fileName, options, host).resolvedModule : undefined;
            if (res && /\.d\.[cm]?ts$|\.tsx?$/.test(res.resolvedFileName)) {
              missing = true;
              pkgOf = packageOfFile(res.resolvedFileName);
            }
          } else {
            sym = target;
          }
        } else if (ts.isBindingElement(u.node)) {
          const call = (u.node.parent.parent as import("ts-morph").ts.VariableDeclaration).initializer;
          const t = call ? checker.getTypeAtLocation(call) : undefined;
          if (!t || t.flags & ts.TypeFlags.Any || t.isUnion()) continue;
          const prop = t.getProperty(u.name);
          const owner = t.symbol?.declarations?.[0]?.getSourceFile().fileName;
          pkgOf = owner ? packageOfFile(owner) : null;
          if (!pkgOf) continue;
          if (prop) sym = prop; else missing = true;
        } else {
          const recv = (u.node as import("ts-morph").ts.PropertyAccessExpression).expression;
          let t = checker.getTypeAtLocation(recv);
          t = checker.getNonNullableType(t);
          if (t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown) || t.isUnion() || t.isIntersection()) continue;
          const owner = (t.symbol ?? t.aliasSymbol)?.declarations?.[0]?.getSourceFile().fileName;
          pkgOf = owner ? packageOfFile(owner) : null;
          if (!pkgOf) continue;
          // A type that is only a plain object literal type inside the package is still the package's type; an index signature accepts any name.
          if (checker.getIndexInfosOfType(t).length > 0) continue;
          const prop = checker.getPropertyOfType(t, u.name);
          if (prop) sym = prop; else missing = true;
        }
      } catch {
        continue;
      }
      if (pkgOf && (pkgOf.name === "node" || !imported.has(pkgOf.name))) continue;
      if (missing && pkgOf) {
        findings.push({
          rule: "api_surface",
          path: p,
          message: `${p}:${line(u.node)}: "${u.name}" is not in the installed type declarations of ${where(pkgOf, baseDir)}. Is it from another version, or invented?`,
        });
      } else if (sym) {
        // Deprecation is read from what the call actually resolves to: one deprecated overload of many is not the symbol being deprecated.
        const parent = u.node.parent;
        const isCallee = u.kind === "member" && (ts.isCallExpression(parent) || ts.isNewExpression(parent)) && parent.expression === u.node;
        let dep: import("ts-morph").ts.JSDocTagInfo | undefined;
        if (isCallee) {
          dep = checker.getResolvedSignature(parent as import("ts-morph").ts.CallExpression)?.getJsDocTags().find((t) => t.name === "deprecated");
        } else if ((sym.declarations ?? []).length > 0 && (sym.declarations ?? []).every((d) => ts.getJSDocDeprecatedTag(d) !== undefined)) {
          dep = sym.getJsDocTags(checker).find((t) => t.name === "deprecated");
        }
        const owner = sym.declarations?.[0]?.getSourceFile().fileName;
        const pk = owner ? packageOfFile(owner) : null;
        if (dep && pk && pk.name !== "node" && imported.has(pk.name)) {
          const why = (dep.text ?? []).map((x) => x.text).join("").trim();
          findings.push({
            rule: "version_fit",
            path: p,
            message: `${p}:${line(u.node)}: "${u.name}" is marked @deprecated in ${where(pk, baseDir)}${why ? `: ${why}` : ""}.`,
          });
        }
      }
    }
  }
  return { findings, notChecked: [...notChecked] };
}
