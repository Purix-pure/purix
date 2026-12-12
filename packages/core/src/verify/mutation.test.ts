// S4.2: the mutants made for the changed lines.
import { describe, it } from "node:test";
import { expect } from "expect";
import { applyMutant, generateMutants, parsesCleanly, isMutableSource } from "./mutation.js";

const lines = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const gen = (src: string, changed?: number[], skip: number[] = []) => generateMutants("src/a.ts", src, changed ?? lines(src.split("\n").length), new Set(skip));
const one = (src: string) => {
  const r = gen(src);
  expect(r.mutants).toHaveLength(1);
  return { m: r.mutants[0]!, text: applyMutant(src, r.mutants[0]!) };
};

describe("generateMutants: one small edit per changed line", () => {
  it("relational: a boundary and an equality are flipped", () => {
    expect(one("export const f = (n: number) => n < 10;\n").text).toContain("n <= 10");
    expect(one("export const f = (a: number, b: number) => a === b;\n").text).toContain("a !== b");
  });
  it("logical and arithmetic", () => {
    expect(one("export const f = (a: boolean, b: boolean) => a && b;\n").text).toContain("a || b");
    expect(one("export const f = (a: number, b: number) => a + b;\n").text).toContain("a - b");
    expect(one("export const f = (a: number, b: number) => a * b;\n").text).toContain("a / b");
  });
  it("a ! is dropped and a boolean literal is flipped", () => {
    expect(one("export const f = (a: boolean) => !a;\n").text).toContain("=> a;");
    expect(one("export const f = () => true;\n").text).toContain("=> false");
  });
  it("a returned value becomes undefined", () => {
    const { m, text } = one("export function f(a: number) {\n  return a * 2 + 1;\n}\n".replace("a * 2 + 1", "g(a)"));
    expect(m.operator).toBe("return");
    expect(text).toContain("return undefined;");
  });
  it("takes ONE mutant per line, by fixed priority (relational before arithmetic), and the same input gives the same mutants", () => {
    const src = "export const f = (a: number, b: number) => a + 1 < b - 1;\n";
    const r = gen(src);
    expect(r.mutants).toHaveLength(1);
    expect(r.mutants[0]!.operator).toBe("relational");
    expect(gen(src)).toEqual(r);
  });
  it("only the changed lines, and not the lines the caller says no test ran", () => {
    const src = "export const a = (x: number) => x < 1;\nexport const b = (x: number) => x < 2;\nexport const c = (x: number) => x < 3;\n";
    expect(gen(src, [2]).mutants.map((m) => m.line)).toEqual([2]);
    expect(gen(src, [1, 2, 3], [2]).mutants.map((m) => m.line)).toEqual([1, 3]);
    expect(gen(src, []).mutants).toEqual([]);
  });
  it("leaves alone: string concatenation with +, log lines, types, comments and strings", () => {
    expect(gen('export const f = (n: number) => "a" + n;\n').mutants).toEqual([]);
    expect(gen("export function f(n: number) {\n  console.log(n < 3);\n}\n").mutants).toEqual([]);
    expect(gen("export type T = { a: 1 < 2 extends true ? true : false };\n").mutants).toEqual([]);
    expect(gen('// a < b && c\nexport const s = "a < b";\n').mutants).toEqual([]);
  });
  it("every mutant it returns still parses, and it never returns a no-op", () => {
    const src = "export function f(a: number, b: number): boolean {\n  if (a < b && !b) return true;\n  return a === b;\n}\n";
    for (const m of gen(src).mutants) {
      expect(parsesCleanly("src/a.ts", applyMutant(src, m))).toBe(true);
      expect(applyMutant(src, m)).not.toBe(src);
    }
  });
  it("reads TSX and JavaScript, and refuses anything else", () => {
    expect(generateMutants("a.tsx", "export const A = (p: { n: number }) => <b>{p.n > 1 ? 1 : 2}</b>;\n", [1]).mutants).toHaveLength(1);
    expect(generateMutants("a.js", "export const f = (a) => a == 1;\n", [1]).mutants[0]!.description).toBe("== became !=");
    expect(isMutableSource("a.py")).toBe(false);
    expect(generateMutants("a.py", "x = a < b\n", [1]).mutants).toEqual([]);
  });
});
