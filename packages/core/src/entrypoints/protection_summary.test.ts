import { describe, it } from "node:test";
import { expect } from "expect";
import { buildProtectionSummary, formatProtectionSummary } from "./protection_summary.js";

const base = { verificationPassed: true, isolation: "bubblewrap", changedPaths: ["a.ts", "b.ts"], testIntegrityFlagged: false };

describe("buildProtectionSummary (S2.2)", () => {
  it("a full pass says what was checked and records nothing as unchecked, except what was not measured", () => {
    const s = buildProtectionSummary({ ...base, changedLineCoverage: 1 });
    expect(s.checked).toEqual(["sandbox verification passed (isolation: bubblewrap)", "security gate passed", "tests reached 2 of 2 changed files", "100% of changed lines ran in a test", "no existing test was weakened or removed"]);
    expect(s.notChecked).toEqual([]);
  });
  it("an unmeasured fact is 'not recorded', never 'checked'", () => {
    const s = buildProtectionSummary(base);
    expect(s.notChecked).toContain("changed-line coverage not recorded");
    expect(s.checked.join(" ")).not.toMatch(/changed lines ran/);
  });
  it("no verification result: nothing is claimed as passed", () => {
    const s = buildProtectionSummary({ ...base, verificationPassed: false });
    expect(s.checked.join(" ")).not.toMatch(/passed/);
    expect(s.notChecked).toContain("verification result not recorded for this run");
  });
  it("files with no test, unsupported files, left-out files and unread files are each counted and not double counted", () => {
    const s = buildProtectionSummary({ ...base, changedPaths: ["a.ts", "b.ts", "c.zz"], noTest: ["b.ts", "c.zz"], unsupported: ["c.zz"], excludedForSafety: [".npmrc"], securityNotRead: [{ path: "a.ts" }], changedLineCoverage: 0.5 });
    expect(s.checked).toContain("tests reached 1 of 3 changed files");
    expect(s.notChecked).toEqual(expect.arrayContaining(["1 changed file had no test", "1 changed file in a language Purix cannot check", "1 credential-looking file left out of the verification copy", "1 file the security rules did not read"]));
  });
  it("isolation none and a flagged test change are unchecked, not checked", () => {
    const s = buildProtectionSummary({ ...base, isolation: "none", testIntegrityFlagged: true });
    expect(s.notChecked.join(" ")).toMatch(/sandbox containment/);
    expect(s.notChecked.join(" ")).toMatch(/test integrity/);
    expect(s.checked).not.toContain("no existing test was weakened or removed");
  });
  it("the wording never uses the phrase R7 reserves", () => {
    const all = JSON.stringify([buildProtectionSummary({ ...base, noTest: ["a.ts"] }), formatProtectionSummary(buildProtectionSummary(base))]);
    expect(all.toLowerCase()).not.toContain("not tested");
  });
  it("formats the same three lines every time", () => {
    expect(formatProtectionSummary({ checked: [], notChecked: [] })).toEqual(["  Protection summary", "    Checked: nothing", "    Not checked: nothing was recorded as unchecked"]);
  });
});
