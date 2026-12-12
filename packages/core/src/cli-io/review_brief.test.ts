// S4.9 (round 3, session G): the review brief at the top of a diff. Built only from facts already held: the changed files, the files with
// no test, the review findings. No model. These tests failed first, when review_brief.ts did not exist.
import { describe, test } from "node:test";
import { expect } from "expect";
import { buildReviewBrief, formatReviewBrief } from "./review_brief.js";

const f = (path: string, before: string | null, after: string | null) => ({ path, before, after });
const lines = (n: number, prefix = "line") => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`).join("\n") + "\n";

describe("review brief", () => {
  test("says what changed: file count, added and removed lines, and the files", () => {
    const b = buildReviewBrief({ files: [f("a.ts", "x\n", "y\nz\n"), f("b.ts", null, "n\n")], notTested: [], findings: [] });
    expect(b.changed).toEqual({ files: 2, added: 3, removed: 1, paths: ["a.ts", "b.ts"] });
  });

  test("an unchanged file is not counted", () => {
    const b = buildReviewBrief({ files: [f("a.ts", "x\n", "x\n"), f("b.ts", "1\n", "2\n")], notTested: [], findings: [] });
    expect(b.changed.files).toBe(1);
  });

  test("says which files had no test, in the shared wording, or says nothing was missed only when the caller reported none", () => {
    expect(buildReviewBrief({ files: [f("a.ts", "1\n", "2\n")], notTested: ["a.ts"], findings: [] }).notTested).toEqual(["a.ts"]);
    expect(buildReviewBrief({ files: [f("a.ts", "1\n", "2\n")], notTested: undefined, findings: [] }).notTested).toBeNull();
  });

  test("exactly three places at most, review findings first, then untested files, then the biggest changes; no file twice", () => {
    const b = buildReviewBrief({
      files: [f("big.ts", lines(30), lines(30, "new")), f("mid.ts", lines(5), lines(5, "m")), f("small.ts", "a\n", "b\n"), f("untested.ts", "a\n", "b\n")],
      notTested: ["untested.ts"],
      findings: [{ rule: "unresolved_import", path: "small.ts", message: "import './gone' resolves to nothing" }],
    });
    expect(b.readFirst.map((p) => p.path)).toEqual(["small.ts", "untested.ts", "big.ts"]);
    expect(b.readFirst[0]!.why).toContain("unresolved_import");
    expect(b.readFirst[1]!.why).toContain("no test");
    expect(b.readFirst[2]!.why).toContain("largest change");
  });

  test("each place carries the first changed line of the new text, or none for a deleted file", () => {
    const b = buildReviewBrief({ files: [f("a.ts", "one\ntwo\nthree\n", "one\nTWO\nthree\n"), f("gone.ts", "x\n", null)], notTested: [], findings: [] });
    expect(b.readFirst.find((p) => p.path === "a.ts")!.line).toBe(2);
    expect(b.readFirst.find((p) => p.path === "gone.ts")!.line).toBeUndefined();
  });

  test("a change with fewer than three files gives fewer places, never padding", () => {
    expect(buildReviewBrief({ files: [f("a.ts", "1\n", "2\n")], notTested: [], findings: [] }).readFirst.length).toBe(1);
  });

  test("a finding for a path that is not in the change is ignored", () => {
    const b = buildReviewBrief({ files: [f("a.ts", "1\n", "2\n")], notTested: [], findings: [{ rule: "unresolved_import", path: "other.ts", message: "m" }] });
    expect(b.readFirst.map((p) => p.path)).toEqual(["a.ts"]);
  });

  test("the text form has the three parts, and says the brief is built from checks, not read by a model", () => {
    const t = formatReviewBrief(buildReviewBrief({ files: [f("a.ts", "1\n", "2\n")], notTested: ["a.ts"], findings: [] })).join("\n");
    expect(t).toContain("Review brief");
    expect(t).toContain("Changed: 1 file, +1 / -1 lines");
    expect(t).toContain("no test is related to a.ts");
    expect(t).toContain("Read first:");
    expect(t).toContain("a.ts:1");
  });

  test("an empty change gives no brief", () => {
    expect(formatReviewBrief(buildReviewBrief({ files: [], notTested: [], findings: [] }))).toEqual([]);
  });
});
