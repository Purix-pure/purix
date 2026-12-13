// S4.5: type check for plain JavaScript when the project has no tsconfig.json. Real tsc, through verifyInSandbox (the same path every write takes).
// Before this change a correct .js file failed verification with TS6504 ("enable allowJs"). Linux only so far; not run on Windows.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb } from "../manifest/store";
import { verifyInSandbox, cleanupSandboxTempRoots } from "../sandbox/sandbox";
import { resolveRealNodeModules } from "../test-support/real_node_modules";
import { safeRmSync } from "../platform/fs_retry.js";
import { parseJsDiagnostics, hasProjectTsConfig, isPlainJsFile, MAX_JS_FINDINGS, runJsTypeCheck } from "./js_check";
import { linkNodeModules } from "../sandbox/sandbox.js";

const realModules = resolveRealNodeModules("typescript");
const skip = realModules ? false : "no node_modules with typescript found";

describe("parseJsDiagnostics", () => {
  const changed = new Set(["src/a.js"]);
  it("keeps findings in the changed files, counts the rest as elsewhere, and drops Node-global noise", () => {
    const out = [
      "src/a.js(3,5): error TS2339: Property 'nope' does not exist on type 'Foo'.",
      "src/a.js(4,9): error TS2580: Cannot find name 'require'. Do you need to install type definitions for node?",
      "src/other.js(1,1): error TS2304: Cannot find name 'x'.",
      "not a diagnostic line",
    ].join("\n");
    const r = parseJsDiagnostics(out, "/p", changed);
    expect(r.findings).toEqual([{ path: "src/a.js", line: 3, code: "TS2339", message: "Property 'nope' does not exist on type 'Foo'." }]);
    expect(r.ignoredElsewhere).toBe(1);
  });
  it("still reports an undefined name that is not a Node global (TS2304)", () => {
    expect(parseJsDiagnostics("src/a.js(1,1): error TS2304: Cannot find name 'oops'.", "/p", changed).findings.length).toBe(1);
  });
  it("drops 'cannot find module' for Node built-ins (no @types/node) but keeps it for any other module", () => {
    const out = [
      "src/a.js(1,12): error TS2307: Cannot find module 'fs' or its corresponding type declarations.",
      "src/a.js(2,12): error TS2307: Cannot find module 'node:path' or its corresponding type declarations.",
      "src/a.js(3,12): error TS2307: Cannot find module 'fs/promises' or its corresponding type declarations.",
      "src/a.js(4,12): error TS2307: Cannot find module './missing.js' or its corresponding type declarations.",
      "src/a.js(5,12): error TS2307: Cannot find module 'lodahs' or its corresponding type declarations.",
    ].join("\n");
    expect(parseJsDiagnostics(out, "/p", changed).findings.map((f) => f.line)).toEqual([4, 5]);
  });
  it("turns an absolute path into a project-relative one", () => {
    const r = parseJsDiagnostics("/p/src/a.js(2,1): error TS2554: Expected 1 arguments, but got 2.", "/p", changed);
    expect(r.findings[0]?.path).toBe("src/a.js");
  });
});

describe("helpers", () => {
  it("recognises plain JavaScript files only", () => {
    expect(["a.js", "a.mjs", "a.cjs", "a.jsx"].every(isPlainJsFile)).toBe(true);
    expect(["a.ts", "a.tsx", "a.json", "a.py"].some(isPlainJsFile)).toBe(false);
  });
  it("a project's own tsconfig.json or jsconfig.json is detected so its config wins", () => {
    const d = mkdtempSync(join(tmpdir(), "purix-jscfg-"));
    try {
      expect(hasProjectTsConfig(d)).toBe(false);
      writeFileSync(join(d, "jsconfig.json"), "{}");
      expect(hasProjectTsConfig(d)).toBe(true);
    } finally {
      safeRmSync(d);
    }
  });
  it("the cap on findings is a small number", () => {
    expect(MAX_JS_FINDINGS).toBeLessThanOrEqual(50);
  });
});

describe("plain JavaScript through verifyInSandbox", { skip }, () => {
  let cwd: string;
  let dir: string;
  let warn: typeof console.warn;
  let log: typeof console.log;
  beforeEach(() => {
    cwd = process.cwd();
    dir = mkdtempSync(join(tmpdir(), "purix-jscheck-"));
    process.chdir(dir);
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "p", type: "module", devDependencies: { jest: "*" } }));
    mkdirSync(join(dir, ".purix"));
    // A typed module next to the code: lets a test use "a real API with a real type" without a network install.
    writeFileSync(join(dir, "typed.d.ts"), "export function add(a: number, b: number): number;\nexport interface Box { size: number }\nexport function box(): Box;\n");
    writeFileSync(join(dir, "typed.js"), "export function add(a, b) { return a + b; }\nexport function box() { return { size: 1 }; }\n");
    writeFileSync(join(dir, "f.js"), "export const old = 1;\n");
    if (realModules) linkNodeModules(realModules, join(dir, "node_modules"));
    warn = console.warn;
    log = console.log;
    console.warn = () => {};
    console.log = () => {};
  });
  afterEach(() => {
    console.warn = warn;
    console.log = log;
    cleanupSandboxTempRoots();
    closeDb();
    process.chdir(cwd);
    safeRmSync(dir);
  });

  it("a correct .js file passes (it failed with TS6504 before) and reports nothing", () => {
    const r = verifyInSandbox("comp", [{ path: "f.js", new_content: 'import { add } from "./typed.js";\nexport const three = add(1, 2);\n' }], dir);
    expect(r.status === "fail" ? r.reason : r.status).toBe("pass");
    expect(r.idiomFindings.filter((f) => f.rule.startsWith("checkjs"))).toEqual([]);
  });

  it("a call the installed types say is wrong is reported, and does not block (report-only)", () => {
    const src = 'import { box, add } from "./typed.js";\nexport const n = box().nope;\nexport const bad = add(1, 2, 3);\n';
    const r = verifyInSandbox("comp", [{ path: "f.js", new_content: src }], dir);
    expect(r.status).toBe("pass");
    const found = r.idiomFindings.filter((f) => f.rule.startsWith("checkjs"));
    expect(found.map((f) => `${f.rule}@${f.path}:${f.line}`)).toEqual(["checkjs TS2339@f.js:2", "checkjs TS2554@f.js:3"]);
  });

  it("an undefined name is reported", () => {
    const r = verifyInSandbox("comp", [{ path: "f.js", new_content: "export const x = missingName + 1;\n" }], dir);
    expect(r.status).toBe("pass");
    expect(r.idiomFindings.some((f) => f.rule === "checkjs TS2304")).toBe(true);
  });

  it("a project's own jsconfig.json wins: no checkJs findings are added (and tsc is not run with this check's settings)", () => {
    writeFileSync(join(dir, "jsconfig.json"), JSON.stringify({ compilerOptions: { checkJs: false }, include: ["*.js"] }));
    const r = verifyInSandbox("comp", [{ path: "f.js", new_content: "export const x = missingName + 1;\n" }], dir);
    expect(r.idiomFindings.filter((f) => f.rule.startsWith("checkjs"))).toEqual([]);
  });

  it("runJsTypeCheck says 'not installed' when there is no compiler (never a pass)", () => {
    const empty = mkdtempSync(join(tmpdir(), "purix-jscheck-empty-"));
    try {
      writeFileSync(join(empty, "f.js"), "export const a = 1;\n");
      const o = runJsTypeCheck([join(empty, "f.js")], empty);
      expect(o.kind).toBe("not_installed");
    } finally {
      safeRmSync(empty);
    }
  });
});
