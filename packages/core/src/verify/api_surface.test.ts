// src/verify/api_surface.test.ts
// S4.4 / S4.6: a name or member of an INSTALLED package is checked against the installed type declarations.
// Fixtures are tiny hand-made packages in a temp node_modules, so the tests need no network and no real package.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeRmSync } from "../platform/fs_retry.js";
import { checkInstalledApi } from "./api_surface";
import { reviewChange } from "./change_review";

let dir: string;
function pkg(name: string, version: string, files: Record<string, string>): void {
  const root = join(dir, "node_modules", ...name.split("/"));
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify({ name, version, types: files["index.d.ts"] ? "index.d.ts" : undefined, main: "index.js" }));
  for (const [f, text] of Object.entries(files)) writeFileSync(join(root, f), text);
}
const file = (path: string, after: string, before: string | null = null) => ({ path, before, after });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "purix-api-"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "app", dependencies: { typed: "^2.0.0", untyped: "^1.0.0" } }));
  pkg("typed", "2.3.1", {
    "index.js": "exports.add = (a, b) => a + b;",
    "index.d.ts": [
      "export declare function add(a: number, b: number): number;",
      "/** @deprecated use add */",
      "export declare function oldAdd(a: number, b: number): number;",
      "export declare class Box { open(): void; }",
      "declare const def: { run(): void };",
      "export default def;",
    ].join("\n"),
  });
  pkg("untyped", "1.0.0", { "index.js": "module.exports = { a() {} };" });
});
afterEach(() => safeRmSync(dir));

describe("checkInstalledApi (S4.4)", () => {
  it("passes real names and real members", () => {
    const r = checkInstalledApi([file("a.ts", 'import { add, Box } from "typed";\nimport d from "typed";\nadd(1, 2);\nnew Box().open();\nd.run();\n')], dir);
    expect(r.findings).toEqual([]);
  });
  it("flags an imported name the installed package does not export", () => {
    const r = checkInstalledApi([file("a.ts", 'import { add, nope } from "typed";\nadd(1, 2);\n')], dir);
    expect(r.findings.map((f) => f.rule)).toEqual(["api_surface"]);
    expect(r.findings[0]?.message).toContain('"nope"');
    expect(r.findings[0]?.message).toContain("typed@2.3.1");
  });
  it("flags a member that does not exist on a default export, a namespace and a class instance", () => {
    const src = 'import d from "typed";\nimport * as ns from "typed";\nimport { Box } from "typed";\nd.nopeA();\nns.nopeB();\nnew Box().nopeC();\n';
    const r = checkInstalledApi([file("a.ts", src)], dir);
    expect(r.findings.map((f) => f.message.match(/"(\w+)"/)?.[1]).sort()).toEqual(["nopeA", "nopeB", "nopeC"]);
  });
  it("works in plain JavaScript, including require()", () => {
    const r = checkInstalledApi([file("a.js", 'const { add, nope } = require("typed");\nconst t = require("typed");\nt.alsoNope();\nadd(1, 2);\n')], dir);
    expect(r.findings.length).toBe(2);
  });
  it("reports only what the change introduced", () => {
    const before = 'import { nope } from "typed";\nnope();\n';
    const after = before + 'import { add } from "typed";\nadd(1, 2);\n';
    expect(checkInstalledApi([file("a.ts", after, before)], dir).findings).toEqual([]);
  });
  it("says 'not checked', never 'pass', for a package with no type declarations", () => {
    const r = checkInstalledApi([file("a.js", 'import { whatever } from "untyped";\nwhatever();\n')], dir);
    expect(r.findings).toEqual([]);
    expect(r.notChecked.join("\n")).toContain('"untyped"');
    expect(r.notChecked.join("\n")).toMatch(/no type declarations/);
  });
  it("says nothing about a package that is not installed (the import check already covers it)", () => {
    const r = checkInstalledApi([file("a.ts", 'import { x } from "ghost";\n')], dir);
    expect(r.findings).toEqual([]);
  });
  it("ignores relative imports, Node built-ins and files that are not JavaScript or TypeScript", () => {
    const r = checkInstalledApi([file("a.ts", 'import { readFileSync } from "node:fs";\nimport { z } from "./z";\nreadFileSync("x");\n'), file("b.py", "import os\nos.nope()\n")], dir);
    expect(r).toEqual({ findings: [], notChecked: [] });
  });
});

describe("checkInstalledApi: deprecated API (S4.6)", () => {
  it("flags use of an API marked @deprecated in the installed types", () => {
    const r = checkInstalledApi([file("a.ts", 'import { oldAdd } from "typed";\noldAdd(1, 2);\n')], dir);
    expect(r.findings.map((f) => f.rule)).toEqual(["version_fit"]);
    expect(r.findings[0]?.message).toContain("@deprecated");
    expect(r.findings[0]?.message).toContain("use add");
  });
  it("does not flag the non-deprecated sibling", () => {
    expect(checkInstalledApi([file("a.ts", 'import { add } from "typed";\nadd(1, 2);\n')], dir).findings).toEqual([]);
  });
});

describe("reviewChange wiring", () => {
  it("returns the installed-API findings through the existing review", () => {
    const r = reviewChange({ baseDir: dir, files: [file("a.ts", 'import { add, nope } from "typed";\nadd(1, 2);\n')] });
    expect(r.findings.some((f) => f.rule === "api_surface")).toBe(true);
  });
});
