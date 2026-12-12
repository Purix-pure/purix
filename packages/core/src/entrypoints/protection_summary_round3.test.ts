// Session K, task 2 (round 4): the "Checked" and "Not checked" lines for round 3's checks. Written before the code.
// The rule under test: a line says "Checked" only when the check really ran in THIS run and had something to look at. A check that was
// off, unavailable, or had nothing to examine never gets a "Checked" line, and the facts come from what ran, not from configuration.
import { describe, it } from "node:test";
import { expect } from "expect";
import { buildProtectionSummary, formatProtectionSummary, type ReviewFacts } from "./protection_summary.js";
import type { MutationSummary } from "../verify/mutation_run.js";

const base = { verificationPassed: true, isolation: "bubblewrap", changedPaths: ["a.ts"], testIntegrityFlagged: false };
const joined = (a: string[]) => a.join(" | ");
const review = (over: Partial<ReviewFacts> = {}): ReviewFacts => ({ ran: true, files: [{ path: "a.ts", existed: true, importsPackage: true }], notChecked: [], findingsByRule: {}, dependentsKnown: true, ...over });
const mut = (over: Partial<MutationSummary> = {}): MutationSummary => ({ tried: 10, killed: 8, survived: [{ file: "a.ts", line: 3, operator: "relational", description: "> became >=" }, { file: "a.ts", line: 9, operator: "logical", description: "&& became ||" }], errored: 0, timedOut: 0, notRun: 0, invalid: 0, ms: 1200, ...over });

describe("changed-line coverage line carries the policy it ran under (E's wording)", () => {
  it("warn", () => {
    const s = buildProtectionSummary({ ...base, changedLineCoverage: 0.5, coveragePolicy: { policy: "warn", minimum: 0.9 } });
    expect(s.checked).toContain("50% of changed lines ran in a test (policy: warn)");
  });
  it("block names the minimum", () => {
    const s = buildProtectionSummary({ ...base, changedLineCoverage: 0.95, coveragePolicy: { policy: "block", minimum: 0.9 } });
    expect(s.checked).toContain("95% of changed lines ran in a test (policy: block, minimum 90%)");
  });
  it("a policy with no measured figure says nothing about the policy and still reports 'not recorded'", () => {
    const s = buildProtectionSummary({ ...base, coveragePolicy: { policy: "block", minimum: 0.9 } });
    expect(joined(s.checked)).not.toMatch(/policy/);
    expect(s.notChecked).toContain("changed-line coverage not recorded");
  });
  it("no policy given keeps the old wording exactly", () => {
    expect(buildProtectionSummary({ ...base, changedLineCoverage: 1 }).checked).toContain("100% of changed lines ran in a test");
  });
});

describe("mutation line (E)", () => {
  it("off: a Not checked line that says how to turn it on, never a Checked line", () => {
    const s = buildProtectionSummary({ ...base, mutationSetting: "off" });
    expect(s.notChecked).toContain("edits to changed lines caught by a test (off; set PURIX_MUTATION_CHECK=report)");
    expect(joined(s.checked)).not.toMatch(/small edits/);
  });
  it("asked for but no result recorded: not checked, and says so", () => {
    const s = buildProtectionSummary({ ...base, mutationSetting: "report" });
    expect(s.notChecked).toContain("edits to changed lines caught by a test (asked for, but no result was recorded for this run)");
    expect(joined(s.checked)).not.toMatch(/small edits/);
  });
  it("ran: Checked with the counts from the run, and the note carries what survived", () => {
    const s = buildProtectionSummary({ ...base, mutation: mut(), mutationSetting: "report" });
    expect(s.checked).toContain("8 of 10 small edits to the changed lines made a test fail");
    expect(s.notes?.[0]).toMatch(/^Mutation check: 8 of 10 small edits/);
    expect(s.notes?.[0]).toContain("a.ts:3 (> became >=)");
    expect(s.notChecked.join(" ")).not.toMatch(/edits to changed lines caught/);
  });
  it("ran but nothing could be tried: Not checked, with E's own reason", () => {
    const s = buildProtectionSummary({ ...base, mutation: mut({ tried: 0, killed: 0, survived: [], note: "no test ran the changed lines" }), mutationSetting: "report" });
    expect(s.notChecked).toContain("edits to changed lines caught by a test (no test ran the changed lines)");
    expect(joined(s.checked)).not.toMatch(/small edits/);
  });
  it("some mutants could not be judged: the Checked count is only those that were judged", () => {
    const s = buildProtectionSummary({ ...base, mutation: mut({ tried: 10, killed: 5, survived: [], errored: 3, timedOut: 2 }), mutationSetting: "report" });
    expect(s.checked).toContain("5 of 10 small edits to the changed lines made a test fail");
    expect(s.notChecked).toContain("5 of 10 small edits to the changed lines could not be judged (crashed or timed out)");
  });
  it("the note is printed by the formatter, so every door that prints the summary prints it", () => {
    const lines = formatProtectionSummary(buildProtectionSummary({ ...base, mutation: mut(), mutationSetting: "report" }));
    expect(lines.some((l) => l.includes("Mutation check: 8 of 10"))).toBe(true);
  });
});

describe("tests that already failed before the change (E)", () => {
  it("are named under Not checked, because they proved nothing about this change, and never under Checked", () => {
    const s = buildProtectionSummary({ ...base, preExistingFailures: ["math adds", "io reads"] });
    expect(s.notChecked).toContain("2 tests already failed before the change and were not held against it: math adds; io reads");
    expect(joined(s.checked)).not.toMatch(/already failed/);
  });
  it("one test, singular; none, no line", () => {
    expect(buildProtectionSummary({ ...base, preExistingFailures: ["x"] }).notChecked).toContain("1 test already failed before the change and was not held against it: x");
    expect(joined(buildProtectionSummary({ ...base, preExistingFailures: [] }).notChecked)).not.toMatch(/already failed/);
  });
});

describe("review checks of round 3 (F): Checked only when the check ran and had a file to look at", () => {
  it("a changed TypeScript file that existed before gets all four code checks", () => {
    const s = buildProtectionSummary({ ...base, review: review() });
    expect(joined(s.checked)).toMatch(/installed-package names/);
    expect(joined(s.checked)).toMatch(/removed exports and changed signatures/);
    expect(joined(s.checked)).toMatch(/removed validation, authorisation, error handling and logging/);
    expect(joined(s.checked)).toMatch(/environment variables/);
    expect(joined(s.checked)).not.toMatch(/licence/);
  });
  it("a new file has nothing to compare, so no removed-export and no removed-guard line", () => {
    const s = buildProtectionSummary({ ...base, review: review({ files: [{ path: "a.ts", existed: false, importsPackage: true }] }) });
    expect(joined(s.checked)).not.toMatch(/removed exports/);
    expect(joined(s.checked)).not.toMatch(/removed validation/);
    expect(joined(s.checked)).toMatch(/installed-package names/);
  });
  it("a Python file is covered by the guard and environment checks only", () => {
    const s = buildProtectionSummary({ ...base, changedPaths: ["a.py"], review: review({ files: [{ path: "a.py", existed: true, importsPackage: true }] }) });
    expect(joined(s.checked)).toMatch(/removed validation/);
    expect(joined(s.checked)).toMatch(/environment variables/);
    expect(joined(s.checked)).not.toMatch(/installed-package names/);
    expect(joined(s.checked)).not.toMatch(/removed exports/);
  });
  it("a test file is skipped by the guard and environment checks", () => {
    const s = buildProtectionSummary({ ...base, changedPaths: ["a.test.ts"], review: review({ files: [{ path: "a.test.ts", existed: true }] }) });
    expect(joined(s.checked)).not.toMatch(/removed validation/);
    expect(joined(s.checked)).not.toMatch(/environment variables/);
  });
  it("a file in another language has no round 3 review line at all", () => {
    const s = buildProtectionSummary({ ...base, changedPaths: ["a.go"], review: review({ files: [{ path: "a.go", existed: true }] }) });
    expect(joined(s.checked)).not.toMatch(/installed-package names|removed exports|removed validation|environment variables|licence of/);
  });
  it("package.json and requirements files get the licence check", () => {
    const s = buildProtectionSummary({ ...base, changedPaths: ["package.json"], review: review({ files: [{ path: "package.json", existed: true, addsDependency: true }] }) });
    expect(joined(s.checked)).toMatch(/licence of each added dependency/);
    const py = buildProtectionSummary({ ...base, changedPaths: ["requirements-dev.txt"], review: review({ files: [{ path: "requirements-dev.txt", existed: true, addsDependency: true }] }) });
    expect(joined(py.checked)).toMatch(/licence of each added dependency/);
  });
  it("a TypeScript file that imports no package has nothing for the installed-package check to look at, so that line is not claimed", () => {
    const s = buildProtectionSummary({ ...base, review: review({ files: [{ path: "a.ts", existed: true, importsPackage: false }] }) });
    expect(joined(s.checked)).not.toMatch(/installed-package names/);
    expect(joined(s.checked)).toMatch(/removed exports/);
  });
  it("a package.json edit that adds no dependency has nothing for the licence check, so that line is not claimed", () => {
    const s = buildProtectionSummary({ ...base, changedPaths: ["package.json"], review: review({ files: [{ path: "package.json", existed: true, addsDependency: false }] }) });
    expect(joined(s.checked)).not.toMatch(/licence of/);
  });
  it("without the flag the summary cannot know, so it does not claim", () => {
    const s = buildProtectionSummary({ ...base, review: review({ files: [{ path: "a.ts", existed: true }] }) });
    expect(joined(s.checked)).not.toMatch(/installed-package names/);
  });
  it("the review did not run: no review line is Checked, and the summary says the review was not run", () => {
    const s = buildProtectionSummary({ ...base, review: review({ ran: false, notChecked: ["the review checks could not run (boom)"] }) });
    expect(joined(s.checked)).not.toMatch(/installed-package names|removed exports|removed validation|environment variables|licence of/);
    expect(s.notChecked).toContain("the report-only review checks did not run (see Review notes)");
  });
  it("one check that could not run is dropped from Checked and named under Not checked, the others stay", () => {
    const s = buildProtectionSummary({ ...base, review: review({ notChecked: ["installed-package API check (the TypeScript library could not be loaded)"] }) });
    expect(joined(s.checked)).not.toMatch(/installed-package names/);
    expect(joined(s.notChecked)).toMatch(/installed-package names and members: the check could not run/);
    expect(joined(s.checked)).toMatch(/removed exports/);
  });
  it("a partial gap (untyped package) keeps the Checked line and adds a Not checked line with the count", () => {
    const s = buildProtectionSummary({ ...base, review: review({ notChecked: ['Names and members from "ms": no type declarations are installed', 'Names and members from "leftpad": no type declarations are installed'] }) });
    expect(joined(s.checked)).toMatch(/installed-package names/);
    expect(s.notChecked).toContain("installed-package names and members: 2 items could not be judged (listed in Review notes)");
  });
  it("export * and unknown dependents are not-checked facts", () => {
    const s = buildProtectionSummary({ ...base, review: review({ dependentsKnown: false, notChecked: ['names re-exported by "export * from" in a.ts'] }) });
    expect(s.notChecked).toContain("removed exports and changed signatures: 1 item could not be judged (listed in Review notes)");
    expect(s.notChecked).toContain("which other components use the changed exports (none are recorded for this component)");
  });
  it("findings count is appended so a Checked line is never read as 'clean'", () => {
    const s = buildProtectionSummary({ ...base, review: review({ findingsByRule: { guard_removal: 2, api_surface: 1, version_fit: 1 } }) });
    expect(s.checked.find((l) => /removed validation/.test(l))).toMatch(/\(2 noted in Review notes\)$/);
    expect(s.checked.find((l) => /installed-package names/.test(l))).toMatch(/\(2 noted in Review notes\)$/);
    expect(s.checked.find((l) => /removed exports/.test(l))).not.toMatch(/noted/);
  });
  it("a check never lists itself as Checked when the verification result was not recorded", () => {
    const s = buildProtectionSummary({ ...base, verificationPassed: false, review: review() });
    // The review does not depend on the sandbox, so it may still be said; the sandbox lines must not be.
    expect(joined(s.checked)).not.toMatch(/sandbox verification passed/);
    expect(joined(s.checked)).toMatch(/installed-package names/);
  });
});

describe("JavaScript type check without a tsconfig (F, S4.5)", () => {
  it("Checked only when the caller says that branch ran", () => {
    expect(buildProtectionSummary({ ...base, jsTypeCheckRan: true }).checked).toContain("JavaScript type check (checkJs; the project has no tsconfig.json or jsconfig.json)");
    expect(joined(buildProtectionSummary({ ...base }).checked)).not.toMatch(/checkJs/);
    expect(joined(buildProtectionSummary({ ...base, jsTypeCheckRan: false }).checked)).not.toMatch(/checkJs/);
  });
  it("a run with no verification result never says it", () => {
    expect(joined(buildProtectionSummary({ ...base, verificationPassed: false, jsTypeCheckRan: true }).checked)).not.toMatch(/checkJs/);
  });
});

describe("team policy profile and waivers (H)", () => {
  it("a valid file in force is Checked, with the profile name and the file", () => {
    const s = buildProtectionSummary({ ...base, policyProfile: { name: "strict", source: "file", problems: [] } });
    expect(s.checked).toContain("team policy profile: strict (from purix.policy.json)");
  });
  it("no file: nothing is claimed either way", () => {
    const s = buildProtectionSummary({ ...base, policyProfile: { name: "standard", source: "default-absent", problems: [] } });
    expect(joined(s.checked)).not.toMatch(/policy/);
    expect(joined(s.notChecked)).not.toMatch(/policy/);
  });
  it("a file that could not be used is Not checked, with why, and the profile is not claimed", () => {
    const s = buildProtectionSummary({ ...base, policyProfile: { name: "standard", source: "default-invalid", problems: ["schema must be 1"] } });
    expect(s.notChecked).toContain("team policy purix.policy.json was not used (schema must be 1); the standard profile applied");
    expect(joined(s.checked)).not.toMatch(/team policy profile/);
  });
  it("a file with a looser number than its profile says which numbers were ignored", () => {
    const s = buildProtectionSummary({ ...base, policyProfile: { name: "strict", source: "file", problems: ["diff_budget.warn_lines 900 is looser than the strict profile (200); a policy can only make Purix stricter, so 200 is used"] } });
    expect(s.checked).toContain("team policy profile: strict (from purix.policy.json)");
    expect(s.notChecked.join(" ")).toMatch(/1 setting in purix\.policy\.json was ignored because it was looser than the profile/);
  });
  it("waived findings are Not checked and counted, never passes", () => {
    const s = buildProtectionSummary({ ...base, waived: 2 });
    expect(s.notChecked).toContain("2 findings waived by the team (purix.waivers.json); they are counted as waived, not as passes");
    expect(buildProtectionSummary({ ...base, waived: 1 }).notChecked.some((l) => /^1 finding waived by the team/.test(l))).toBe(true);
    expect(joined(buildProtectionSummary({ ...base, waived: 0 }).notChecked)).not.toMatch(/waived/);
  });
});

describe("test integrity on a flow that has no earlier tests (create)", () => {
  it("testIntegrityRan false: neither 'no existing test was weakened' nor a flag line", () => {
    const s = buildProtectionSummary({ ...base, testIntegrityRan: false });
    expect(joined(s.checked)).not.toMatch(/weakened/);
    expect(joined(s.notChecked)).not.toMatch(/test integrity/);
  });
  it("default is unchanged", () => {
    expect(buildProtectionSummary(base).checked).toContain("no existing test was weakened or removed");
  });
});

describe("the wording rules", () => {
  it("never uses the phrase R7 reserves, with every optional fact turned on", () => {
    const s = buildProtectionSummary({
      ...base, changedLineCoverage: 0.4, coveragePolicy: { policy: "warn", minimum: 0.9 }, mutation: mut(), mutationSetting: "report", preExistingFailures: ["t"],
      review: review({ findingsByRule: { guard_removal: 1 } }), jsTypeCheckRan: true, policyProfile: { name: "strict", source: "file", problems: [] }, waived: 1,
    });
    expect(JSON.stringify(s).toLowerCase()).not.toContain("not tested");
  });
  it("an empty optional fact adds no line to a plain pass (old callers see the old summary)", () => {
    const s = buildProtectionSummary({ ...base, changedLineCoverage: 1 });
    expect(s.notChecked).toEqual([]);
    expect(s.notes).toBeUndefined();
  });
});
