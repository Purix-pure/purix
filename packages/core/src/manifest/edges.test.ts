// S3.1: dependency edges between governed components. Real files in a throwaway folder; the accuracy test compares the derived edges
// with TypeScript's own module resolution on Purix's real source (the compiler is the ground truth, not a hand count).
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import ts from "typescript";
import { importTargetsOnDisk } from "../verify/test_discovery.js";
import { forwardDependencies, ownerMap, planAdoptEdges, planRefreshEdges } from "./edges.js";
import { safeRmSync } from "../platform/fs_retry.js";
import type { ManifestEntry } from "./schema.js";

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "purix-edges-")); });
afterEach(() => safeRmSync(dir));
const put = (rel: string, content = ""): void => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), content); };
const comp = (id: string, files: string[], extra: Partial<ManifestEntry> = {}): ManifestEntry =>
  ({ component_id: id, component_type: "module", current_version: 1, schema_version: 4, parts: { tools: [], config: {} }, files, depends_on: [], depended_on_by: [], version_history: [], verification_status: "pending", last_synced_hash: null, ...extra }) as ManifestEntry;

describe("importTargetsOnDisk", () => {
  it("resolves .js-for-.ts, folders with index, export-from, dynamic import and require; ignores packages and missing files", () => {
    put("src/a.ts", `import { b } from "./b.js";\nimport lib from "./lib";\nexport * from "./c";\nconst d = await import("./d.js");\nconst e = require("./e");\nimport x from "left-pad";\nimport "./missing.js";\nimport type { T } from "./t";\n`);
    for (const f of ["src/b.ts", "src/lib/index.ts", "src/c.ts", "src/d.ts", "src/e.js", "src/t.ts"]) put(f);
    expect(importTargetsOnDisk("src/a.ts", dir)).toEqual(["src/b.ts", "src/c.ts", "src/d.ts", "src/e.js", "src/lib/index.ts", "src/t.ts"]);
  });
  it("is empty for a file that cannot be read and for a non-JS file", () => {
    expect(importTargetsOnDisk("src/none.ts", dir)).toEqual([]);
    put("a.py", "import b\n");
    expect(importTargetsOnDisk("a.py", dir)).toEqual([]);
  });
});

describe("planAdoptEdges", () => {
  it("gives the new component its forward edges and the governed components it imports their reverse edge", () => {
    put("src/a.ts", `import { b } from "./b.js";\n`);
    put("src/b.ts");
    const b = comp("b", ["src/b.ts"]);
    const plan = planAdoptEdges(comp("a", ["src/a.ts"]), [b], dir);
    expect(plan.entry.depends_on).toEqual(["b"]);
    expect(plan.neighbours.map((n) => [n.component_id, n.depended_on_by])).toEqual([["b", ["a"]]]);
    expect(b.depended_on_by).toEqual([]); // the input manifest is not modified
  });
  it("finds the governed components that ALREADY import the new component's file", () => {
    put("src/a.ts");
    put("src/x.ts", `import "./a.js";\n`);
    const plan = planAdoptEdges(comp("a", ["src/a.ts"]), [comp("x", ["src/x.ts"])], dir);
    expect(plan.entry.depended_on_by).toEqual(["x"]);
    expect(plan.neighbours[0]?.depends_on).toEqual(["a"]);
  });
  it("ignores the index row, self-imports and old entries with no edge fields", () => {
    put("src/a.ts", `import "./a2.js";\n`);
    put("src/a2.ts");
    const old = { ...comp("old", ["src/z.ts"]) } as Partial<ManifestEntry>;
    delete old.depends_on;
    delete old.depended_on_by;
    const index = comp("purix-codebase-index", ["src/a.ts"]);
    const plan = planAdoptEdges(comp("a", ["src/a.ts", "src/a2.ts"]), [index, old as ManifestEntry], dir);
    expect(plan.entry.depends_on).toEqual([]);
    expect(plan.neighbours).toEqual([]);
  });
});

describe("planRefreshEdges", () => {
  it("adds a new dependency, drops a removed one, and updates both reverse lists", () => {
    put("src/a.ts", `import "./c.js";\n`);
    put("src/b.ts");
    put("src/c.ts");
    const a = comp("a", ["src/a.ts"], { depends_on: ["b"] });
    const b = comp("b", ["src/b.ts"], { depended_on_by: ["a"] });
    const c = comp("c", ["src/c.ts"]);
    const plan = planRefreshEdges(a, [a, b, c], dir);
    expect(plan.entry.depends_on).toEqual(["c"]);
    const byId = Object.fromEntries(plan.neighbours.map((n) => [n.component_id, n.depended_on_by]));
    expect(byId).toEqual({ b: [], c: ["a"] });
  });
  it("changes nothing when the imports did not change", () => {
    put("src/a.ts", `import "./b.js";\n`);
    put("src/b.ts");
    const a = comp("a", ["src/a.ts"], { depends_on: ["b"] });
    const b = comp("b", ["src/b.ts"], { depended_on_by: ["a"] });
    expect(planRefreshEdges(a, [a, b], dir).neighbours).toEqual([]);
  });
});

describe("forwardDependencies / ownerMap", () => {
  it("owner map skips the index row; windows-style stored paths still match", () => {
    expect([...ownerMap([comp("purix-codebase-index", ["src/a.ts"]), comp("b", ["src\\b.ts"])]).entries()]).toEqual([["src/b.ts", "b"]]);
    put("src/a.ts", `import "./b.js";\n`);
    put("src/b.ts");
    expect(forwardDependencies(comp("a", ["src/a.ts"]), ownerMap([comp("b", ["src\\b.ts"])]), dir)).toEqual(["b"]);
  });
});

// ---- accuracy against the TypeScript compiler on Purix's own source -------------------------------------------------------------
function listTs(root: string, base: string, out: string[] = []): string[] {
  for (const name of readdirSync(join(root, base))) {
    const rel = base ? `${base}/${name}` : name;
    if (name === "node_modules" || name === "dist") continue;
    const st = statSync(join(root, rel));
    if (st.isDirectory()) listTs(root, rel, out);
    else if (/\.ts$/.test(name) && !name.endsWith(".d.ts")) out.push(rel);
  }
  return out;
}

describe("edge accuracy against TypeScript's module resolution (Purix core source)", () => {
  it("derives at least 90 percent of the true project-internal import edges, with few that are not", () => {
    const srcRoot = join(import.meta.dirname, "..");
    const files = listTs(srcRoot, "");
    const opts: ts.CompilerOptions = { module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext, target: ts.ScriptTarget.ES2022, allowJs: false };
    const host = ts.createCompilerHost(opts);
    const truth = new Set<string>();
    const derived = new Set<string>();
    for (const f of files) {
      const full = join(srcRoot, f);
      const pre = ts.preProcessFile(ts.sys.readFile(full) ?? "", true, true);
      for (const imp of pre.importedFiles) {
        if (!imp.fileName.startsWith(".")) continue;
        const r = ts.resolveModuleName(imp.fileName, full, opts, host).resolvedModule;
        if (!r || r.resolvedFileName.includes("node_modules") || r.resolvedFileName.endsWith(".d.ts")) continue;
        const rel = relative(srcRoot, r.resolvedFileName).split("\\").join("/");
        if (rel.startsWith("..") || rel === f) continue;
        truth.add(`${f}\0${rel}`);
      }
      for (const t of importTargetsOnDisk(f, srcRoot)) derived.add(`${f}\0${t}`);
    }
    const hit = [...truth].filter((e) => derived.has(e)).length;
    const recall = hit / truth.size;
    const precision = hit / derived.size;
    console.log(`edge accuracy on ${files.length} files: true edges ${truth.size}, derived ${derived.size}, recall ${(recall * 100).toFixed(1)}%, precision ${(precision * 100).toFixed(1)}%`);
    expect(truth.size).toBeGreaterThan(500);
    expect(recall).toBeGreaterThanOrEqual(0.9);
    expect(precision).toBeGreaterThanOrEqual(0.9);
  });
});
