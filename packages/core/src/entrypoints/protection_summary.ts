// packages/core/src/entrypoints/protection_summary.ts
//
// S2.2 (master plan, round 2): one short answer to "what was checked, and what was not", built once from what a run actually did and
// shown by both front doors (the CLI at the end of a run, MCP in the result it files for approval and in the applied message).
// Pure: it reads the facts the pipeline already collected and invents none. A fact that was not recorded is said as "not recorded",
// never rounded up to "checked". The longer lines the doors already print (which files, why) stay; this is the two-line index over them.
// Wording rule R7: the phrase for "no test exercised this" belongs to verify/outcome.ts, so this module says "had no test".
//
// Round 4, session K: the lines for round 3's checks (E: changed lines run, mutation, tests that already failed; F: the review checks and the
// JavaScript type check; H: the policy profile and waivers). One rule decides every one of them: a line says "Checked" only when the check
// really ran in THIS run and had something to look at. A check that was off, unavailable or had nothing to examine gets no "Checked" line,
// and the facts come from what ran (the verification result, the review result, the changed files), never from a setting alone. A setting
// is used only to word a "Not checked" line (for example "off; set PURIX_MUTATION_CHECK=report"), never to claim a check.
import { mutationNote, type MutationSummary } from "../verify/mutation_run.js";

/** What the report-only review (verify/change_review.ts) did in this run, reduced to the facts the summary needs. */
export interface ReviewFacts {
  /** False when the review itself failed to run. Nothing in it is then Checked. */
  ran: boolean;
  /** The files the change writes that the review looked at. `existed` is false for a new file (nothing to compare with). */
  files: { path: string; existed: boolean; /** The new text imports an installed-looking package (the installed-package check has something to look at). */ importsPackage?: boolean; /** The edit adds a dependency to a manifest (the licence check has something to look at). */ addsDependency?: boolean }[];
  /** The review's own "could not judge" lines, unchanged. */
  notChecked: string[];
  /** Findings per rule, so a Checked line can say how many were noted (a Checked line is never read as "clean"). */
  findingsByRule: Record<string, number>;
  /** False when no dependency edges are stored for the component, so a removed export cannot be tied to its dependents. */
  dependentsKnown: boolean;
}

export interface ProtectionInput {
  /** A verification result was seen and it passed. False when the run never got one (nothing was recorded). */
  verificationPassed: boolean;
  isolation?: string;
  /** Paths the change writes (changed or new). */
  changedPaths: string[];
  /** Changed paths no test reached. */
  noTest?: string[];
  /** Changed paths in a language Purix cannot check. */
  unsupported?: string[];
  excludedForSafety?: string[];
  securityNotRead?: { path: string }[];
  /** Share of changed lines a passing run executed; undefined when it was not measured. */
  changedLineCoverage?: number;
  /** The test-integrity check ran and flagged something. */
  testIntegrityFlagged: boolean;
  /** False for a flow where the test-integrity check does not run at all (create has no earlier tests). Default true. */
  testIntegrityRan?: boolean;
  /** The coverage policy the run was held to. Shown only when a changed-line figure was actually measured. */
  coveragePolicy?: { policy: "off" | "warn" | "block"; minimum: number };
  /** What the mutation check returned. Absent when it did not run. */
  mutation?: MutationSummary;
  /** The mutation setting, used only to word the "Not checked" line when `mutation` is absent. */
  mutationSetting?: "off" | "report";
  /** Tests that failed on the changed copy and on the unmodified code (named, not held against the change). */
  preExistingFailures?: string[];
  review?: ReviewFacts;
  /** True only when this run took the plain-JavaScript branch that type-checks with checkJs (no tsconfig.json or jsconfig.json). */
  jsTypeCheckRan?: boolean;
  /** The team policy as it was read for this run (config/project_policy.ts). */
  policyProfile?: { name: string; source: "file" | "default-absent" | "default-invalid"; problems: string[] };
  /** Findings in this run's review that a waiver turned into "waived". */
  waived?: number;
  /**
   * S2.13: set only when the coverage policy was `block`, would have stopped this change, and a waiver or a one-run override let it through.
   * The sentence says who accepted it and why. It is never a pass, so it is shown as a note of its own and the measured figure is worded to match.
   */
  coverageAccepted?: string;
  /** R8-X (S6.10): one line per security note or review reason a waiver covered, from `waiverLines` (gates/waiver_wiring.ts). Each says who accepted it, until when and why. */
  waivedNotes?: string[];
}

export interface ProtectionSummary {
  checked: string[];
  notChecked: string[];
  /** Longer one-line notes printed under the two lines (E's mutation note). Absent when there are none. */
  notes?: string[];
}

const files = (n: number) => `${n} changed file${n === 1 ? "" : "s"}`;
const items = (n: number) => `${n} item${n === 1 ? "" : "s"}`;

const JS_EXT = /\.(?:[cm]?[jt]sx?)$/;
const PY_EXT = /\.py$/;
const norm = (p: string): string => p.replace(/\\/g, "/");
// The same test-file rule the checks themselves use is not importable here without a cycle, so this is the conservative reading: a name that
// looks like a test is treated as one, which can only remove a "Checked" line, never add one.
const looksLikeTest = (p: string): boolean => /(?:^|\/)(?:__tests__|tests?)\/|\.(?:test|spec)\.[cm]?[jt]sx?$|(?:^|\/)test_[^/]*\.py$|_test\.py$|(?:^|\/)conftest\.py$/.test(norm(p));
const isManifest = (p: string): boolean => /(?:^|\/)package\.json$/.test(norm(p)) || /(?:^|\/)requirements[^/]*\.txt$/.test(norm(p));

type Family = "api" | "breaking" | "guard" | "env" | "licence";
const FAMILY_NOT_RUN: Record<Family, RegExp> = {
  api: /^installed-package API check/,
  breaking: /^removed exports and changed signatures \(the TypeScript library could not be loaded\)/,
  guard: /^removed guards \(the TypeScript library could not be loaded\)/,
  env: /^undeclared-environment-variable check \(it could not run/,
  licence: /^licence check \(it could not run/,
};
const FAMILY_PARTIAL: Record<Family, RegExp> = {
  api: /^Names and members from|type declarations|deprecat/i,
  breaking: /^removed exports and changed signatures in |^names re-exported by/,
  guard: /^removed guards in /,
  env: /^environment-variable declarations beyond/,
  licence: /^licence of /,
};
const FAMILY_NAME: Record<Family, string> = {
  api: "installed-package names and members",
  breaking: "removed exports and changed signatures",
  guard: "removed guards",
  env: "new environment variables",
  licence: "licences of added dependencies",
};
const FAMILY_RULES: Record<Family, string[]> = {
  api: ["api_surface", "version_fit"],
  breaking: ["breaking_change"],
  guard: ["guard_removal"],
  env: ["undeclared_env"],
  licence: ["licence"],
};
const FAMILY_CHECKED: Record<Family, string> = {
  api: "installed-package names, members and deprecations compared with their type declarations",
  breaking: "removed exports and changed signatures looked for",
  guard: "removed validation, authorisation, error handling and logging looked for",
  env: "new environment variables compared with the project's own declarations",
  licence: "licence of each added dependency compared with the team policy",
};

/** Which files each review check examines. Mirrors the checks' own file filters, so a line is claimed only for a family with a file to look at. */
function appliesTo(f: Family, file: ReviewFacts["files"][number]): boolean {
  const p = norm(file.path);
  switch (f) {
    case "api": return JS_EXT.test(p) && file.importsPackage === true;
    case "breaking": return JS_EXT.test(p) && file.existed && !looksLikeTest(p);
    case "guard": return (JS_EXT.test(p) || PY_EXT.test(p)) && file.existed && !looksLikeTest(p);
    case "env": return (JS_EXT.test(p) || PY_EXT.test(p)) && !looksLikeTest(p);
    case "licence": return isManifest(p) && file.addsDependency === true;
  }
}

function reviewLines(r: ReviewFacts, checked: string[], notChecked: string[]): void {
  if (!r.ran) {
    notChecked.push("the report-only review checks did not run (see Review notes)");
    return;
  }
  for (const family of ["api", "breaking", "guard", "env", "licence"] as Family[]) {
    if (!r.files.some((f) => appliesTo(family, f))) continue;
    const mine = r.notChecked.filter((n) => FAMILY_NOT_RUN[family].test(n));
    if (mine.length > 0) {
      notChecked.push(`${FAMILY_NAME[family]}: the check could not run (see Review notes)`);
      continue;
    }
    const noted = FAMILY_RULES[family].reduce((n, rule) => n + (r.findingsByRule[rule] ?? 0), 0);
    checked.push(`${FAMILY_CHECKED[family]}${noted > 0 ? ` (${noted} noted in Review notes)` : ""}`);
    const partial = r.notChecked.filter((n) => FAMILY_PARTIAL[family].test(n) && !FAMILY_NOT_RUN[family].test(n)).length;
    if (partial > 0) notChecked.push(`${FAMILY_NAME[family]}: ${items(partial)} could not be judged (listed in Review notes)`);
    if (family === "breaking" && !r.dependentsKnown) notChecked.push("which other components use the changed exports (none are recorded for this component)");
  }
}

function mutationLines(i: ProtectionInput, checked: string[], notChecked: string[], notes: string[]): void {
  const m = i.mutation;
  if (m === undefined) {
    if (i.mutationSetting === "off") notChecked.push("edits to changed lines caught by a test (off; set PURIX_MUTATION_CHECK=report)");
    else if (i.mutationSetting === "report") notChecked.push("edits to changed lines caught by a test (asked for, but no result was recorded for this run)");
    return;
  }
  if (m.tried === 0) {
    notChecked.push(`edits to changed lines caught by a test (${m.note ?? "nothing could be tried"})`);
  } else {
    const unjudged = m.errored + m.timedOut;
    checked.push(`${m.killed} of ${m.tried} small edits to the changed lines made a test fail`);
    if (unjudged > 0) notChecked.push(`${unjudged} of ${m.tried} small edits to the changed lines could not be judged (crashed or timed out)`);
  }
  const note = mutationNote(m);
  if (note !== undefined) notes.push(note);
}

export function buildProtectionSummary(i: ProtectionInput): ProtectionSummary {
  const checked: string[] = [];
  const notChecked: string[] = [];
  const total = i.changedPaths.length;
  const unsupported = new Set(i.unsupported ?? []);
  const noTest = new Set(i.noTest ?? []);

  if (!i.verificationPassed) {
    notChecked.push("verification result not recorded for this run");
  } else {
    checked.push(`sandbox verification passed${i.isolation === undefined ? "" : ` (isolation: ${i.isolation})`}`);
    // The security gate runs inside verification and blocks on a finding, so a pass means it let the change through.
    checked.push("security gate passed");
    const reached = i.changedPaths.filter((p) => !noTest.has(p) && !unsupported.has(p)).length;
    if (reached > 0) checked.push(`tests reached ${reached} of ${files(total)}`);
    if (i.changedLineCoverage !== undefined) {
      const pol = i.coveragePolicy;
      const label = i.coverageAccepted !== undefined ? ` (policy: ${pol?.policy ?? "block"}${pol ? `, minimum ${Math.round(pol.minimum * 100)}%` : ""}; below the minimum, accepted: see the note below)` : pol === undefined ? "" : pol.policy === "block" ? ` (policy: block, minimum ${Math.round(pol.minimum * 100)}%)` : ` (policy: ${pol.policy})`;
      checked.push(`${Math.round(i.changedLineCoverage * 100)}% of changed lines ran in a test${label}`);
    } else notChecked.push("changed-line coverage not recorded");
    if (i.isolation === "none") notChecked.push("sandbox containment (checks ran on this machine without isolation)");
  }
  if (i.testIntegrityRan !== false) {
    if (!i.testIntegrityFlagged) checked.push("no existing test was weakened or removed");
    else notChecked.push("test integrity: a test was changed in a way the check flagged (see above)");
  }

  const nNoTest = [...noTest].filter((p) => !unsupported.has(p)).length;
  if (nNoTest > 0) notChecked.push(`${files(nNoTest)} had no test`);
  if (unsupported.size > 0) notChecked.push(`${files(unsupported.size)} in a language Purix cannot check`);
  const excluded = i.excludedForSafety?.length ?? 0;
  if (excluded > 0) notChecked.push(`${excluded} credential-looking file${excluded === 1 ? "" : "s"} left out of the verification copy`);
  const unread = i.securityNotRead?.length ?? 0;
  if (unread > 0) notChecked.push(`${unread} file${unread === 1 ? "" : "s"} the security rules did not read`);
  // Round 3's checks (session K, round 4). Each helper adds a line only from a fact of this run.
  const notes: string[] = [];
  if (i.verificationPassed && i.jsTypeCheckRan === true) checked.push("JavaScript type check (checkJs; the project has no tsconfig.json or jsconfig.json)");
  if (i.verificationPassed) mutationLines(i, checked, notChecked, notes);
  const pre = i.preExistingFailures ?? [];
  if (pre.length > 0) notChecked.push(`${pre.length} test${pre.length === 1 ? "" : "s"} already failed before the change and ${pre.length === 1 ? "was" : "were"} not held against it: ${pre.join("; ")}`);
  if (i.review) reviewLines(i.review, checked, notChecked);
  const pp = i.policyProfile;
  if (pp?.source === "file") {
    checked.push(`team policy profile: ${pp.name} (from purix.policy.json)`);
    const ignored = pp.problems.filter((p) => /looser than/.test(p)).length;
    if (ignored > 0) notChecked.push(`${ignored} setting${ignored === 1 ? "" : "s"} in purix.policy.json ${ignored === 1 ? "was" : "were"} ignored because ${ignored === 1 ? "it was" : "they were"} looser than the profile`);
  } else if (pp?.source === "default-invalid") {
    notChecked.push(`team policy purix.policy.json was not used (${pp.problems.join("; ")}); the ${pp.name} profile applied`);
  }
  if (i.coverageAccepted !== undefined) notes.push(`⚠ ${i.coverageAccepted}`);
  for (const n of i.waivedNotes ?? []) notes.push(`⚠ ${n}`);
  const waived = i.waived ?? 0;
  if (waived > 0) notChecked.push(`${waived} finding${waived === 1 ? "" : "s"} waived by the team (purix.waivers.json); ${waived === 1 ? "it is" : "they are"} counted as waived, not as passes`);
  return { checked, notChecked, ...(notes.length > 0 ? { notes } : {}) };
}

/** The lines both doors show. Same text everywhere, so a person reads one wording whichever door ran. */
export function formatProtectionSummary(s: ProtectionSummary): string[] {
  return [
    `  Protection summary`,
    `    Checked: ${s.checked.length > 0 ? s.checked.join("; ") : "nothing"}`,
    `    Not checked: ${s.notChecked.length > 0 ? s.notChecked.join("; ") : "nothing was recorded as unchecked"}`,
    ...(s.notes ?? []).map((n) => `    ${n}`),
  ];
}
