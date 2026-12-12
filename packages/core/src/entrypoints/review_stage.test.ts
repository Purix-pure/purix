// S1.1 remainder (round 3, session G): create and ingest get the same report-only review notes and the same protection summary as
// modify, from one place. These tests failed first, when review_stage.ts did not exist.
import { describe, test, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeRmSync } from "../platform/fs_retry.js";
import { reviewCreatedComponent, reviewIngestedChange, protectionForCreate, protectionForIngest, round3Facts, briefForCreate, briefForIngest } from "./review_stage.js";
import type { ReviewResult } from "../verify/change_review.js";
import type { VerificationResult } from "../verify/verify.js";

describe("review stage for create and ingest", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "purix-review-stage-")); writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "p", dependencies: {} })); });
  afterEach(() => safeRmSync(dir));

  test("create: a new import that resolves to nothing is a note, and nothing blocks", () => {
    const r = reviewCreatedComponent({ componentId: "widget", files: [{ path: "widget.ts", content: 'import { x } from "./missing.js";\nexport const w = x;\n' }], baseDir: dir, source: "cli", record: false });
    expect(r.lines.join("\n")).toContain("[unresolved_import]");
    expect(r.lines.join("\n")).toContain("widget.ts");
  });

  test("create: a new exported function with no test in the plan is a note (S2.10)", () => {
    const r = reviewCreatedComponent({ componentId: "widget", files: [{ path: "widget.ts", content: "export function widget(): number {\n  return 1;\n}\n" }], baseDir: dir, source: "mcp", record: false });
    expect(r.lines.join("\n")).toContain("[new_export_untested]");
  });

  test("create: a clean plan with its own test has no notes, and the component's own files are never surprise files", () => {
    const r = reviewCreatedComponent({
      componentId: "widget",
      files: [
        { path: "widget.ts", content: "export function widget(): number {\n  return 1;\n}\n" },
        { path: "widget.test.ts", content: 'import { widget } from "./widget.js";\ntest("widget", () => { widget(); });\n' },
      ],
      baseDir: dir, source: "cli", record: false,
    });
    expect(r.lines.filter((l) => l.includes("[surprise_file]") || l.includes("[unresolved_import]") || l.includes("[new_export_untested]"))).toEqual([]);
  });

  test("ingest: a file outside the component that the diff adds is a surprise file", () => {
    mkdirSync(join(dir, "src"), { recursive: true });
    const r = reviewIngestedChange({
      componentId: "billing", componentFiles: ["billing.ts"], baseDir: dir, source: "mcp", record: false,
      originalFiles: [{ path: "billing.ts", content: "export const a = 1;\n" }],
      finalFiles: [{ path: "billing.ts", new_content: "export const a = 2;\n" }, { path: "other.ts", new_content: "export const b = 1;\n" }],
    });
    expect(r.lines.join("\n")).toContain("[surprise_file]");
    expect(r.lines.join("\n")).toContain("other.ts");
  });

  test("the protection summary for create says a plan with no test had none, and never says more than what ran", () => {
    const withTest = protectionForCreate({ verificationPassed: true, isolation: "bwrap", paths: ["a.ts"], notTested: [], notChecked: [], coverage: 1 });
    expect(withTest.checked.join(";")).toContain("tests reached 1 of 1 changed file");
    const none = protectionForCreate({ verificationPassed: true, isolation: "none", paths: ["a.ts"], notTested: ["a.ts"], notChecked: [] });
    expect(none.notChecked.join(";")).toContain("1 changed file had no test");
    expect(none.notChecked.join(";")).toContain("sandbox containment");
    const neverRan = protectionForCreate({ verificationPassed: false, paths: ["a.ts"] });
    expect(neverRan.notChecked.join(";")).toContain("verification result not recorded");
    expect(neverRan.checked.join(";")).not.toContain("sandbox verification passed");
  });

  test("the protection summary for ingest reads the verification the same way, and a flagged test change is not-checked", () => {
    const s = protectionForIngest({ verificationPassed: true, isolation: "none", paths: ["billing.ts"], notTested: ["billing.ts"], notChecked: [], testIntegrityFlagged: true });
    expect(s.checked.join(";")).not.toContain("no existing test was weakened");
    expect(s.notChecked.join(";")).toContain("test integrity");
  });
});

// Session K, task 2 (round 4): the facts for round 3's lines are read from what ran, by one function all three doors call.
describe("round3Facts: facts of this run, not settings", () => {
  let dir: string;
  const passed = { status: "pass", isolation: "bubblewrap" } as unknown as Extract<VerificationResult, { status: "pass" }>;
  const emptyReview: ReviewResult = { findings: [], notChecked: [] };
  const saved: Record<string, string | undefined> = {};
  const setEnv = (k: string, v: string | undefined) => { if (!(k in saved)) saved[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; };
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "purix-round3-facts-")); writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "p" })); });
  afterEach(() => { safeRmSync(dir); for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });

  test("verification result facts pass straight through: mutation, pre-existing failures", () => {
    const mutation = { tried: 3, killed: 3, survived: [], errored: 0, timedOut: 0, notRun: 0, invalid: 0, ms: 5 };
    const f = round3Facts({ baseDir: dir, componentId: "w", verification: { ...passed, mutation, preExistingFailures: ["t1"] }, review: emptyReview, files: [{ path: "a.ts", existed: true }] });
    expect(f.mutation).toBe(mutation);
    expect(f.preExistingFailures).toEqual(["t1"]);
  });

  test("the mutation setting is passed only to word a 'not checked' line", () => {
    setEnv("PURIX_MUTATION_CHECK", undefined);
    expect(round3Facts({ baseDir: dir, componentId: "w", verification: passed, files: [] }).mutationSetting).toBe("off");
    setEnv("PURIX_MUTATION_CHECK", "report");
    expect(round3Facts({ baseDir: dir, componentId: "w", verification: passed, files: [] }).mutationSetting).toBe("report");
  });

  test("the coverage policy comes with its minimum", () => {
    setEnv("PURIX_COVERAGE_POLICY", "block");
    setEnv("PURIX_COVERAGE_MIN", "0.8");
    expect(round3Facts({ baseDir: dir, componentId: "w", verification: passed, files: [] }).coveragePolicy).toEqual({ policy: "block", minimum: 0.8 });
  });

  test("checkJs ran only for plain JavaScript in a project with no tsconfig or jsconfig, and only with a passing verification", () => {
    const js = [{ path: "a.js", existed: true }];
    expect(round3Facts({ baseDir: dir, componentId: "w", verification: passed, files: js }).jsTypeCheckRan).toBe(true);
    expect(round3Facts({ baseDir: dir, componentId: "w", verification: undefined, files: js }).jsTypeCheckRan).toBe(false);
    expect(round3Facts({ baseDir: dir, componentId: "w", verification: passed, files: [{ path: "a.ts", existed: true }] }).jsTypeCheckRan).toBe(false);
    writeFileSync(join(dir, "jsconfig.json"), "{}");
    expect(round3Facts({ baseDir: dir, componentId: "w", verification: passed, files: js }).jsTypeCheckRan).toBe(false);
  });

  test("the team policy is read as it is: absent, valid, or unusable", () => {
    expect(round3Facts({ baseDir: dir, componentId: "w", verification: passed, files: [] }).policyProfile?.source).toBe("default-absent");
    writeFileSync(join(dir, "purix.policy.json"), JSON.stringify({ schema: 1, profile: "strict" }));
    expect(round3Facts({ baseDir: dir, componentId: "w", verification: passed, files: [] }).policyProfile).toMatchObject({ name: "strict", source: "file" });
    writeFileSync(join(dir, "purix.policy.json"), "{ not json");
    expect(round3Facts({ baseDir: dir, componentId: "w", verification: passed, files: [] }).policyProfile?.source).toBe("default-invalid");
  });

  test("waived findings are counted from the review's own findings", () => {
    const review: ReviewResult = { findings: [{ rule: "licence", message: "[waived by ana until 2027-01-01: legal ok] x is GPL" }, { rule: "licence", message: "y is AGPL" }], notChecked: [] };
    expect(round3Facts({ baseDir: dir, componentId: "w", verification: passed, review, files: [] }).waived).toBe(1);
  });

  test("a review that could not run is said as not run, not as empty", () => {
    const review: ReviewResult = { findings: [], notChecked: ["the review checks could not run (boom)"] };
    expect(round3Facts({ baseDir: dir, componentId: "w", verification: passed, review, files: [{ path: "a.ts", existed: true }] }).review?.ran).toBe(false);
    expect(round3Facts({ baseDir: dir, componentId: "w", verification: passed, review: emptyReview, files: [{ path: "a.ts", existed: true }] }).review?.ran).toBe(true);
  });

  test("the review facts say which files gave a check something to look at: a package import, an added dependency", () => {
    const f = round3Facts({
      baseDir: dir, componentId: "w", verification: passed, review: emptyReview,
      files: [
        { path: "a.ts", existed: true, before: "export const a = 1;\n", after: 'import { x } from "lodash";\nexport const a = x;\n' },
        { path: "b.ts", existed: true, before: "export const b = 1;\n", after: 'import { y } from "./a.js";\nexport const b = y;\n' },
        { path: "package.json", existed: true, before: JSON.stringify({ dependencies: { a: "1" } }), after: JSON.stringify({ dependencies: { a: "1", b: "2" } }) },
        { path: "other/package.json", existed: true, before: JSON.stringify({ dependencies: { a: "1" } }), after: JSON.stringify({ dependencies: { a: "2" } }) },
        { path: "requirements.txt", existed: true, before: "flask==3\n", after: "flask==3\nrequests>=2\n" },
      ],
    });
    const by = Object.fromEntries(f.review!.files.map((x) => [x.path, x]));
    expect(by["a.ts"]!.importsPackage).toBe(true);
    expect(by["b.ts"]!.importsPackage).toBe(false);
    expect(by["package.json"]!.addsDependency).toBe(true);
    expect(by["other/package.json"]!.addsDependency).toBe(false);
    expect(by["requirements.txt"]!.addsDependency).toBe(true);
  });

  test("no review result at all leaves the review out of the summary instead of guessing", () => {
    expect(round3Facts({ baseDir: dir, componentId: "w", verification: passed, files: [] }).review).toBeUndefined();
  });

  test("findings are counted per rule", () => {
    const review: ReviewResult = { findings: [{ rule: "guard_removal", message: "a" }, { rule: "guard_removal", message: "b" }, { rule: "api_surface", message: "c" }], notChecked: [] };
    expect(round3Facts({ baseDir: dir, componentId: "w", verification: passed, review, files: [] }).review?.findingsByRule).toEqual({ guard_removal: 2, api_surface: 1 });
  });

  test("protectionForCreate does not claim the test-integrity check (create has no earlier tests) and carries round 3 facts through", () => {
    const s = protectionForCreate({ verificationPassed: true, isolation: "bwrap", paths: ["a.ts"], notTested: [], notChecked: [], coverage: 1, round3: { mutationSetting: "off", waived: 1 } });
    expect(s.checked.join(";")).not.toContain("weakened");
    expect(s.notChecked.join(";")).toContain("edits to changed lines caught by a test (off;");
    expect(s.notChecked.join(";")).toContain("1 finding waived");
  });

  test("protectionForIngest keeps the test-integrity line", () => {
    const s = protectionForIngest({ verificationPassed: true, isolation: "bwrap", paths: ["a.ts"], notTested: [], notChecked: [], coverage: 1 });
    expect(s.checked.join(";")).toContain("no existing test was weakened or removed");
  });
});

// Session K, task 3 (S4.9 for create and ingest): the review brief above each diff, from facts the pipeline already holds. No model.
describe("review brief for create and ingest", () => {
  const passed = (notTested?: string[]) => ({ status: "pass", isolation: "bubblewrap", ...(notTested ? { notTested } : {}) }) as unknown as Extract<VerificationResult, { status: "pass" }>;
  const plan = [
    { path: "widget.ts", content: "export function widget(): number {\n  return 1;\n}\n" },
    { path: "widget.test.ts", content: 'import { widget } from "./widget.js";\ntest("w", () => { widget(); });\n' },
  ];

  test("create: what changed, which file had no test, and where to read first (a finding first, then no test, then size)", () => {
    const review: ReviewResult = { findings: [{ rule: "new_export_untested", path: "widget.ts", message: "widget has no test" }], notChecked: [] };
    const lines = briefForCreate({ files: plan, verification: passed(["widget.ts"]), review });
    expect(lines[0]).toBe("Review brief (built from the checks above, not read by a model)");
    expect(lines[1]).toContain("Changed: 2 files, +5 / -0 lines (widget.ts, widget.test.ts)");
    expect(lines.join("\n")).toContain("widget.ts");
    expect(lines.join("\n")).toMatch(/Read first:\n\s+1\. widget\.ts:1 — new_export_untested: widget has no test/);
    expect(lines.join("\n")).toMatch(/2\. widget\.test\.ts:1 — largest change/);
  });

  test("create: no verification result is 'not reported', never 'no changed file was reported without a test'", () => {
    const lines = briefForCreate({ files: plan, verification: undefined, review: { findings: [], notChecked: [] } });
    expect(lines.join("\n")).toContain("Tests: not reported for this change");
    expect(lines.join("\n")).not.toContain("no changed file was reported without one");
  });

  test("create: a verified plan whose files all have a test says so", () => {
    const lines = briefForCreate({ files: plan, verification: passed(), review: { findings: [], notChecked: [] } });
    expect(lines.join("\n")).toContain("Tests: no changed file was reported without one");
  });

  test("create: no files, no brief", () => {
    expect(briefForCreate({ files: [], verification: passed(), review: { findings: [], notChecked: [] } })).toEqual([]);
  });

  test("ingest: edited files and deleted files are both counted, and a deleted file can be one of the places to read first", () => {
    const lines = briefForIngest({
      originalFiles: [{ path: "a.ts", content: "export const a = 1;\n" }, { path: "old.ts", content: "l1\nl2\nl3\nl4\nl5\n" }],
      finalFiles: [{ path: "a.ts", new_content: "export const a = 2;\n" }],
      deletedPaths: ["old.ts"],
      verification: passed(["a.ts"]),
      review: { findings: [], notChecked: [] },
    });
    const text = lines.join("\n");
    expect(text).toContain("Changed: 2 files, +1 / -6 lines (a.ts, old.ts)");
    expect(text).toMatch(/1\. a\.ts:1 — no test reached this file/);
    expect(text).toMatch(/2\. old\.ts — largest change \(5 changed lines\)/);
  });

  test("ingest: an unchanged file is not part of the brief", () => {
    const lines = briefForIngest({
      originalFiles: [{ path: "a.ts", content: "x\n" }],
      finalFiles: [{ path: "a.ts", new_content: "x\n" }, { path: "b.ts", new_content: "y\n" }],
      deletedPaths: [],
      verification: passed(),
      review: { findings: [], notChecked: [] },
    });
    expect(lines[1]).toContain("Changed: 1 file, +1 / -0 lines (b.ts)");
  });
});
