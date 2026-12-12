// src/verify/breaking_change.test.ts
// S4.7: a removed export or a changed signature is a finding, and the stored edges name the components that depend on it.
import { describe, it } from "node:test";
import { expect } from "expect";
import { checkBreakingChange } from "./breaking_change";
import { reviewChange } from "./change_review";

const f = (path: string, before: string | null, after: string | null) => ({ path, before, after: after as string });
const msgs = (r: ReturnType<typeof checkBreakingChange>) => r.findings.map((x) => x.message);

describe("checkBreakingChange: removed exports", () => {
  it("flags a removed function, const, class and a name dropped from an export list", () => {
    const before = "export function a() {}\nexport const b = 1;\nexport class C {}\nfunction d() {}\nexport { d };\nexport function keep() {}\n";
    const after = "export function keep() {}\n";
    const r = checkBreakingChange([f("m.ts", before, after)], null);
    expect(r.findings.every((x) => x.rule === "breaking_change")).toBe(true);
    expect(msgs(r).join("\n")).toMatch(/"a".*removed/);
    for (const n of ["a", "b", "C", "d"]) expect(msgs(r).join("\n")).toContain(`"${n}"`);
    expect(msgs(r).join("\n")).not.toContain('"keep"');
  });
  it("does not flag an unchanged export, an added export, or a rename of a parameter", () => {
    const before = "export function a(x: number) { return x; }\n";
    const after = "export function a(y: number) { return y; }\nexport function extra() {}\n";
    expect(checkBreakingChange([f("m.ts", before, after)], null).findings).toEqual([]);
  });
  it("flags a CommonJS export that is gone", () => {
    const r = checkBreakingChange([f("m.js", "exports.a = 1;\nmodule.exports.b = 2;\n", "exports.a = 1;\n")], null);
    expect(msgs(r).join("\n")).toContain('"b"');
  });
  it("does nothing for a new file, a deleted file or a non-code file", () => {
    expect(checkBreakingChange([f("n.ts", null, "export const x = 1;"), f("d.ts", "export const y = 1;", null), f("r.md", "# a", "# b")], null).findings).toEqual([]);
  });
});

describe("checkBreakingChange: changed signatures", () => {
  it("flags a new required parameter, a removed parameter and a changed parameter type", () => {
    const cases: [string, string][] = [
      ["export function a(x: number) {}", "export function a(x: number, y: string) {}"],
      ["export function a(x: number, y: string) {}", "export function a(x: number) {}"],
      ["export function a(x: number) {}", "export function a(x: string) {}"],
      ["export const a = (x: number) => x;", "export const a = (x: number, y: number) => x + y;"],
    ];
    for (const [b, a] of cases) {
      const r = checkBreakingChange([f("m.ts", b, a)], null);
      expect(r.findings.length).toBe(1);
      expect(r.findings[0]?.message).toMatch(/signature/);
    }
  });
  it("accepts an added optional parameter or a default, which callers do not have to change for", () => {
    for (const a of ["export function a(x: number, y?: string) {}", "export function a(x: number, y = 'k') {}", "export function a(x: number, ...rest: string[]) {}"]) {
      expect(checkBreakingChange([f("m.ts", "export function a(x: number) {}", a)], null).findings).toEqual([]);
    }
  });
  it("reads plain JavaScript by parameter count", () => {
    expect(checkBreakingChange([f("m.js", "export function a(x) {}", "export function a(x, y) {}")], null).findings.length).toBe(1);
    expect(checkBreakingChange([f("m.js", "export function a(x) {}", "export function a(z) {}")], null).findings).toEqual([]);
  });
  it("flags a public class member that was removed", () => {
    const r = checkBreakingChange([f("m.ts", "export class C { run() {} stop() {} private x = 1; }", "export class C { run() {} }")], null);
    expect(msgs(r).join("\n")).toContain('"stop"');
    expect(msgs(r).join("\n")).not.toContain('"x"');
  });
});

describe("checkBreakingChange: who depends on it", () => {
  const removed = [f("m.ts", "export function a() {}", "")];
  it("names the dependent components when edges are stored", () => {
    const r = checkBreakingChange(removed, ["billing", "reports"]);
    expect(r.findings[0]?.message).toContain("billing, reports");
  });
  it("says 'dependents not known' when no edges are stored or no component is known", () => {
    for (const deps of [null, []]) expect(checkBreakingChange(removed, deps).findings[0]?.message).toContain("dependents not known");
  });
});

describe("reviewChange wiring", () => {
  it("returns breaking_change through the existing review and names dependents passed in", () => {
    const r = reviewChange({ baseDir: "/nonexistent", files: [f("m.ts", "export function a() {}", "export const z = 1;")], dependents: ["x"] });
    const hit = r.findings.find((x) => x.rule === "breaking_change");
    expect(hit?.message).toContain("x");
  });
});
