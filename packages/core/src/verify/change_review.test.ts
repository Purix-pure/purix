import { describe, it } from "node:test";
import { expect } from "expect";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { safeRmSync } from "../platform/fs_retry.js";
import {
  DEFAULT_DIFF_BUDGET,
  checkDiffBudget,
  checkNewExportsTested,
  checkNewImports,
  checkSurpriseFiles,
  exportedNames,
  formatReview,
  packageNameOf,
  reviewChange,
} from "./change_review.js";

const lines = (n: number, tag = "x") => Array.from({ length: n }, (_, i) => `${tag}${i}`).join("\n") + "\n";
const withProject = (files: Record<string, string>, fn: (dir: string) => void) => {
  const dir = mkdtempSync(join(tmpdir(), "change-review-"));
  try {
    for (const [p, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, p)), { recursive: true });
      writeFileSync(join(dir, p), text);
    }
    fn(dir);
  } finally {
    safeRmSync(dir, { recursive: true, force: true });
  }
};

describe("checkDiffBudget (S2.11)", () => {
  it("says nothing for a small change", () => {
    expect(checkDiffBudget([{ path: "a.ts", before: lines(10), after: lines(10, "y") }])).toEqual([]);
  });
  it("warns at 400 changed lines (added + removed) and says large at 1000", () => {
    const warn = checkDiffBudget([{ path: "a.ts", before: lines(200), after: lines(200, "y") }]); // 200 removed + 200 added = 400
    expect(warn).toHaveLength(1);
    expect(warn[0]?.message).toContain("200 to 400");
    const large = checkDiffBudget([{ path: "a.ts", before: lines(500), after: lines(500, "y") }]);
    expect(large[0]?.message).toContain("Large change");
  });
  it("a file budget is off unless set", () => {
    const files = Array.from({ length: 30 }, (_, i) => ({ path: `f${i}.ts`, before: "a\n", after: "b\n" }));
    expect(checkDiffBudget(files)).toEqual([]);
    expect(checkDiffBudget(files, { ...DEFAULT_DIFF_BUDGET, maxFiles: 25 })).toHaveLength(1);
  });
  it("an unchanged file counts for nothing", () => {
    expect(checkDiffBudget([{ path: "a.ts", before: lines(900), after: lines(900) }])).toEqual([]);
  });
  it("a new file counts all its lines as added", () => {
    expect(checkDiffBudget([{ path: "a.ts", before: null, after: lines(450) }])).toHaveLength(1);
  });
});

describe("checkSurpriseFiles (S2.11)", () => {
  it("passes the component's own files and its tests; flags anything else", () => {
    const own = ["src/totals.ts"];
    const r = checkSurpriseFiles(
      [
        { path: "src/totals.ts", before: "a", after: "b" },
        { path: "src/totals.test.ts", before: "a", after: "b" },
        { path: "tests/test_totals.py", before: null, after: "x" },
        { path: ".github/workflows/ci.yml", before: "a", after: "b" },
        { path: "src/other.ts", before: null, after: "b" },
      ],
      ["src/totals.ts", "tests/other.py"]
    );
    expect(r.map((f) => f.path)).toEqual([".github/workflows/ci.yml", "src/other.ts"]);
    expect(own).toHaveLength(1);
  });
  it("ignores an unchanged file", () => {
    expect(checkSurpriseFiles([{ path: "z.ts", before: "a", after: "a" }], ["a.ts"])).toEqual([]);
  });
});

describe("exportedNames", () => {
  it("reads function, class, const, async, default and export-list forms for JS/TS", () => {
    const src = `export function a() {}\nexport async function b() {}\nexport default function c() {}\nexport class D {}\nexport const e = 1;\nexport { f, g as h };\nexport { i } from "./x";\nfunction hidden() {}\n`;
    expect(exportedNames("x.ts", src).sort()).toEqual(["D", "a", "b", "c", "e", "f", "h"]);
  });
  it("reads top-level public python defs and classes, not indented ones", () => {
    expect(exportedNames("m.py", "def pub():\n  def inner(): pass\nclass Thing: pass\nasync def go(): pass\ndef _private(): pass\n").sort()).toEqual(["Thing", "go", "pub"]);
  });
});

describe("checkNewExportsTested (S2.10)", () => {
  it("flags a new export no test in the change mentions", () => {
    const r = checkNewExportsTested([{ path: "src/a.ts", before: "export const old = 1;\n", after: "export const old = 1;\nexport function fresh() {}\n" }]);
    expect(r).toHaveLength(1);
    expect(r[0]?.message).toContain('"fresh"');
  });
  it("passes when a changed test file mentions the name", () => {
    const r = checkNewExportsTested([
      { path: "src/a.ts", before: null, after: "export function fresh() {}\n" },
      { path: "src/a.test.ts", before: null, after: 'it("works", () => { expect(fresh()).toBe(1); });\n' },
    ]);
    expect(r).toEqual([]);
  });
  it("a name that only appears inside another word does not count as mentioned", () => {
    const r = checkNewExportsTested([
      { path: "src/a.ts", before: null, after: "export function run() {}\n" },
      { path: "src/a.test.ts", before: null, after: "it('x', () => runner());\n" },
    ]);
    expect(r).toHaveLength(1);
  });
  it("does not flag names that already existed, test files, or other languages", () => {
    expect(checkNewExportsTested([{ path: "a.ts", before: "export const k = 1;\n", after: "export const k = 2;\n" }])).toEqual([]);
    expect(checkNewExportsTested([{ path: "a.test.ts", before: null, after: "export const helper = 1;\n" }])).toEqual([]);
    expect(checkNewExportsTested([{ path: "a.go", before: null, after: "func Exported() {}\n" }])).toEqual([]);
  });
  it("python: a new public def needs a test that names it", () => {
    const r = checkNewExportsTested([
      { path: "pkg/m.py", before: null, after: "def helper():\n  pass\n" },
      { path: "tests/test_m.py", before: null, after: "from pkg.m import helper\n\ndef test_helper():\n  assert helper() is None\n" },
    ]);
    expect(r).toEqual([]);
    expect(checkNewExportsTested([{ path: "pkg/m.py", before: null, after: "def helper():\n  pass\n" }])).toHaveLength(1);
  });
});

describe("checkNewImports: JavaScript and TypeScript (S2.6)", () => {
  const pkg = JSON.stringify({ name: "demo", dependencies: { lodash: "^4", "@scope/lib": "1" }, devDependencies: { vitest: "1" } });
  it("passes relative imports that resolve, including the .js-for-.ts convention and index files", () => {
    withProject({ "package.json": pkg, "src/util.ts": "", "src/dir/index.ts": "" }, (dir) => {
      const r = checkNewImports(
        [{ path: "src/a.ts", before: "", after: 'import { u } from "./util.js";\nimport d from "./dir";\nimport u2 from "./util";\n' }],
        dir
      );
      expect(r.findings).toEqual([]);
    });
  });
  it("flags a relative import that matches no file, but not one that a new file in the same change provides", () => {
    withProject({ "package.json": pkg }, (dir) => {
      const r = checkNewImports(
        [
          { path: "src/a.ts", before: "", after: 'import x from "./missing";\nimport y from "./made";\n' },
          { path: "src/made.ts", before: null, after: "export default 1;\n" },
        ],
        dir
      );
      expect(r.findings).toHaveLength(1);
      expect(r.findings[0]?.message).toContain('"./missing"');
    });
  });
  it("a folder with no index file is not a module", () => {
    withProject({ "package.json": pkg, "src/dir/readme.md": "" }, (dir) => {
      expect(checkNewImports([{ path: "src/a.ts", before: "", after: 'import x from "./dir";\n' }], dir).findings).toHaveLength(1);
    });
  });
  it("flags an undeclared package; passes declared, dev, scoped, deep, builtin and node: imports", () => {
    withProject({ "package.json": pkg }, (dir) => {
      const after = 'import a from "lodash/fp";\nimport b from "@scope/lib/deep";\nimport c from "vitest";\nimport d from "node:fs";\nimport e from "path";\nimport f from "invented-pkg";\n';
      const r = checkNewImports([{ path: "src/a.ts", before: "", after }], dir);
      expect(r.findings).toHaveLength(1);
      expect(r.findings[0]?.message).toContain('"invented-pkg"');
      expect(r.findings[0]?.message).toContain("not installed");
    });
  });
  it("says an undeclared but installed package is only there because something else depends on it", () => {
    withProject({ "package.json": pkg, "node_modules/ghost/index.js": "" }, (dir) => {
      const r = checkNewImports([{ path: "src/a.ts", before: "", after: 'import g from "ghost";\n' }], dir);
      expect(r.findings[0]?.message).toContain("installed");
    });
  });
  it("only NEW imports are judged: one already in the file is left alone", () => {
    withProject({ "package.json": pkg }, (dir) => {
      const r = checkNewImports([{ path: "src/a.ts", before: 'import x from "old-missing";\n', after: 'import x from "old-missing";\nconst k = 1;\n' }], dir);
      expect(r.findings).toEqual([]);
    });
  });
  it("a workspace package.json above the file counts (monorepo)", () => {
    withProject({ "package.json": JSON.stringify({ name: "root", devDependencies: { zod: "3" } }), "packages/x/package.json": JSON.stringify({ name: "x" }) }, (dir) => {
      expect(checkNewImports([{ path: "packages/x/src/a.ts", before: "", after: 'import { z } from "zod";\n' }], dir).findings).toEqual([]);
    });
  });
  it("tsconfig path aliases are reported as not checked, not as findings", () => {
    withProject({ "package.json": pkg, "tsconfig.json": '{ "compilerOptions": { "paths": { "@app/*": ["src/*"] } } }' }, (dir) => {
      const r = checkNewImports([{ path: "src/a.ts", before: "", after: 'import x from "@app/thing";\n' }], dir);
      expect(r.findings).toEqual([]);
      expect(r.notChecked.join(" ")).toContain("alias");
    });
  });
  it("with no package.json at all, package imports are not checked (and say so)", () => {
    withProject({}, (dir) => {
      const r = checkNewImports([{ path: "a.ts", before: "", after: 'import x from "anything";\n' }], dir);
      expect(r.findings).toEqual([]);
      expect(r.notChecked.join(" ")).toContain("no package.json");
    });
  });
  it("packageNameOf", () => {
    expect(packageNameOf("@a/b/c")).toBe("@a/b");
    expect(packageNameOf("lodash/fp")).toBe("lodash");
  });
});

describe("checkNewImports: Python (S2.6)", () => {
  it("passes standard library, local modules, relative imports and declared packages", () => {
    withProject({ "requirements.txt": "requests==2.31\nPyYAML>=6\n", "app/__init__.py": "", "app/util.py": "", "helpers.py": "" }, (dir) => {
      const r = checkNewImports(
        [{ path: "app/main.py", before: "", after: "import os, json\nimport requests\nfrom app import util\nimport helpers\nfrom . import util\nfrom .util import x\n" }],
        dir
      );
      expect(r.findings).toEqual([]);
    });
  });
  it("flags a relative import that matches no module", () => {
    withProject({ "requirements.txt": "", "app/__init__.py": "" }, (dir) => {
      const r = checkNewImports([{ path: "app/main.py", before: "", after: "from .missing import x\n" }], dir);
      expect(r.findings).toHaveLength(1);
    });
  });
  it("an import name that matches no declared package is a not-checked note, never a finding (PyYAML imports as yaml)", () => {
    withProject({ "requirements.txt": "PyYAML\n" }, (dir) => {
      const r = checkNewImports([{ path: "m.py", before: "", after: "import yaml\n" }], dir);
      expect(r.findings).toEqual([]);
      expect(r.notChecked.join(" ")).toContain('"yaml"');
    });
  });
  it("with no manifest, third-party imports are not checked", () => {
    withProject({}, (dir) => {
      const r = checkNewImports([{ path: "m.py", before: "", after: "import numpy\n" }], dir);
      expect(r.notChecked.join(" ")).toContain("no requirements.txt or pyproject.toml");
    });
  });
});

describe("reviewChange and formatReview", () => {
  it("combines the checks and prints not-checked lines after the findings", () => {
    withProject({ "package.json": JSON.stringify({ name: "d" }) }, (dir) => {
      const r = reviewChange({
        baseDir: dir,
        componentFiles: ["src/a.ts"],
        files: [{ path: "src/a.ts", before: "", after: 'import z from "nope";\nexport function fresh() {}\n' }],
      });
      expect(r.findings.map((f) => f.rule).sort()).toEqual(["new_export_untested", "unresolved_import"]);
      const out = formatReview({ findings: r.findings, notChecked: ["x"] });
      expect(out[out.length - 1]).toContain("[not checked] x");
    });
  });
});
