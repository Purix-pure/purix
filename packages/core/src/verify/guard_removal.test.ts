// src/verify/guard_removal.test.ts
// S4.8: deleted validation, authorisation checks, error handling or logging, found from the diff. Worded as a question, never a verdict.
import { describe, it } from "node:test";
import { expect } from "expect";
import { checkGuardRemoval } from "./guard_removal";
import { reviewChange } from "./change_review";

const f = (path: string, before: string | null, after: string | null) => ({ path, before, after: after as string });
const run = (path: string, before: string, after: string) => checkGuardRemoval([f(path, before, after)]).findings;

describe("checkGuardRemoval (TypeScript / JavaScript)", () => {
  it("flags a removed guard clause (early return or throw)", () => {
    const before = "export function pay(amount: number) {\n  if (amount <= 0) throw new Error('bad');\n  if (!ok()) { return null; }\n  return charge(amount);\n}\n";
    const after = "export function pay(amount: number) {\n  return charge(amount);\n}\n";
    const r = run("a.ts", before, after);
    expect(r.length).toBe(1);
    expect(r[0]?.rule).toBe("guard_removal");
    expect(r[0]?.message).toContain('"pay"');
    expect(r[0]?.message).toMatch(/validation/);
    expect(r[0]?.message).toMatch(/\?/); // a question, not a verdict
  });
  it("flags a removed validation call", () => {
    const r = run("a.ts", "function save(x) { validate(x); return db.put(x); }\n", "function save(x) { return db.put(x); }\n");
    expect(r.map((x) => x.message).join()).toMatch(/validation/);
  });
  it("flags a removed authorisation check", () => {
    const r = run("a.ts", "function del(u, id) { if (!isAdmin(u)) throw new Error('no'); return rm(id); }\n", "function del(u, id) { return rm(id); }\n");
    expect(r.map((x) => x.message).join()).toMatch(/authorisation/);
  });
  it("flags removed error handling (try/catch and .catch)", () => {
    const r1 = run("a.ts", "async function go() { try { await a(); } catch (e) { fix(e); } }\n", "async function go() { await a(); }\n");
    expect(r1.map((x) => x.message).join()).toMatch(/error handling/);
    const r2 = run("a.ts", "function go() { return a().catch(handle); }\n", "function go() { return a(); }\n");
    expect(r2.map((x) => x.message).join()).toMatch(/error handling/);
  });
  it("flags removed logging", () => {
    const r = run("a.ts", "function go() { logger.error('x'); return 1; }\n", "function go() { return 1; }\n");
    expect(r.map((x) => x.message).join()).toMatch(/logging/);
  });
  it("reads CommonJS-style functions: `proto.x = function`, `exports.x = () =>`, and object-literal members", () => {
    const g = "if (!x) throw new Error('x');";
    const forms: [string, string][] = [
      [`proto.run = function (x) { ${g} return 1; };`, "proto.run = function (x) { return 1; };"],
      [`exports.run = (x) => { ${g} return 1; };`, "exports.run = (x) => { return 1; };"],
      [`module.exports = { run: function (x) { ${g} return 1; } };`, "module.exports = { run: function (x) { return 1; } };"],
      [`module.exports = { run(x) { ${g} return 1; } };`, "module.exports = { run(x) { return 1; } };"],
    ];
    for (const [b, a] of forms) expect(run("a.js", b, a).length).toBe(1);
  });
  it("does not flag an unchanged function, an added guard, or a function that was removed whole", () => {
    const g = "function a(x) { if (!x) throw new Error('x'); try { b(); } catch (e) { logger.error(e); } }\n";
    expect(run("a.ts", g, g)).toEqual([]);
    expect(run("a.ts", "function a(x) { return x; }\n", g)).toEqual([]);
    expect(run("a.ts", g, "function other() {}\n")).toEqual([]);
  });
  it("does not flag a guard that moved to another function in the same file", () => {
    const before = "function a(x) { if (!x) throw new Error('x'); return 1; }\nfunction b() {}\n";
    const after = "function a(x) { return check(x); }\nfunction check(x) { if (!x) throw new Error('x'); return 1; }\n";
    expect(run("a.ts", before, after)).toEqual([]);
  });
  it("does not flag a renamed function whose guards stay (not the same name, nothing to compare)", () => {
    expect(run("a.ts", "function a(x) { if (!x) throw 1; }\n", "function z(x) { if (!x) throw 1; }\n")).toEqual([]);
  });
  it("ignores test files and new or deleted files", () => {
    const before = "function a(x) { if (!x) throw 1; }\n", after = "function a(x) { }\n";
    expect(run("a.test.ts", before, after)).toEqual([]);
    expect(checkGuardRemoval([f("n.ts", null, before), f("d.ts", before, null)]).findings).toEqual([]);
  });
});

describe("checkGuardRemoval (Python)", () => {
  it("flags removed raise / except / logging in a function that still exists", () => {
    const before = "def pay(a):\n    if a <= 0:\n        raise ValueError('bad')\n    try:\n        go(a)\n    except IOError:\n        logger.error('x')\n    return 1\n";
    const after = "def pay(a):\n    go(a)\n    return 1\n";
    const text = run("a.py", before, after).map((x) => x.message).join("\n");
    expect(text).toMatch(/validation/);
    expect(text).toMatch(/error handling/);
    expect(text).toMatch(/logging/);
  });
  it("does not flag an unchanged python function", () => {
    const s = "def a(x):\n    if not x:\n        raise ValueError()\n    return x\n";
    expect(run("a.py", s, s)).toEqual([]);
  });
});

describe("reviewChange wiring", () => {
  it("returns guard_removal through the existing review", () => {
    const r = reviewChange({ baseDir: "/nonexistent", files: [f("a.ts", "function a(x) { if (!x) throw 1; return 1; }\n", "function a(x) { return 1; }\n")] });
    expect(r.findings.some((x) => x.rule === "guard_removal")).toBe(true);
  });
});
