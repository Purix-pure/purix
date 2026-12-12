// packages/core/src/entrypoints/review_stage.ts
//
// S1.1 remainder (master plan, round 3, session G): the part of a result that modify already had and create and ingest did not,
// in one place both front doors call.
//   - the report-only review notes (S2.6 import resolution, S2.10 new exports need a test, S2.11 scope and size), through the same
//     `runChangeReview` modify uses, with the operation name the event store already uses for each flow ("create", "diff_ingest");
//   - the protection summary (S2.2), built from the facts the verification returned, by the same `buildProtectionSummary`.
// Nothing here decides anything. A note never blocks, and a fact that was not recorded is said as "not recorded".
//
// What is NOT shared, and why: create plans a whole component and has no "before" text; ingest classifies a diff and plans deletions;
// each of those has its own steps ahead of verification. Folding them into runModifyPipeline would have meant a second set of input
// shapes for the classifier, so the review and the summary are what both flows share with modify today (see the R3-G handoff).
import { reviewChange, formatReview, runChangeReview, type ReviewResult } from "../verify/change_review.js";
import { buildReviewBrief, formatReviewBrief } from "../cli-io/review_brief.js";
import { buildProtectionSummary, type ProtectionInput, type ProtectionSummary, type ReviewFacts } from "./protection_summary.js";
import { mutationSetting } from "../verify/mutation_run.js";
import { coverageSettings } from "../verify/coverage_policy.js";
import { hasProjectTsConfig, isPlainJsFile } from "../verify/js_check.js";
import { loadProjectPolicy } from "../config/project_policy.js";
import { readManifest } from "../manifest/store.js";
import type { VerificationResult } from "../verify/verify.js";

type Source = "cli" | "mcp";

export interface CreateReviewInput {
  componentId: string;
  /** The planned files, as they would be written. */
  files: { path: string; content: string }[];
  baseDir: string;
  source: Source;
  /** Write the `change_review` event (counts and paths only). Default true; tests turn it off. */
  record?: boolean;
}

export interface IngestReviewInput {
  componentId: string;
  /** The component's own files. */
  componentFiles: string[];
  baseDir: string;
  source: Source;
  originalFiles: { path: string; content: string }[];
  finalFiles: { path: string; new_content: string }[];
  record?: boolean;
}

export interface StageReview {
  lines: string[];
  result: ReviewResult;
}

/** Review notes for a component that does not exist yet. Every planned file is new, and all of them belong to the component. */
export function reviewCreatedComponent(i: CreateReviewInput): StageReview {
  const paths = i.files.map((f) => f.path);
  if (i.record === false) {
    const result = reviewChange({ baseDir: i.baseDir, componentFiles: paths, files: i.files.map((f) => ({ path: f.path, before: null, after: f.content })) });
    return { lines: formatReview(result), result };
  }
  return runChangeReview({
    componentId: i.componentId,
    operation: "create",
    source: i.source,
    baseDir: i.baseDir,
    componentFiles: paths,
    originalFiles: [],
    finalFiles: i.files.map((f) => ({ path: f.path, new_content: f.content })),
  });
}

/** Review notes for an ingested diff. Same call modify makes, with operation "diff_ingest". */
export function reviewIngestedChange(i: IngestReviewInput): StageReview {
  if (i.record === false) {
    const before = new Map(i.originalFiles.map((f) => [f.path.replace(/\\/g, "/"), f.content]));
    const result = reviewChange({
      baseDir: i.baseDir,
      componentFiles: i.componentFiles,
      files: i.finalFiles.map((f) => ({ path: f.path, before: before.get(f.path.replace(/\\/g, "/")) ?? null, after: f.new_content })),
    });
    return { lines: formatReview(result), result };
  }
  return runChangeReview({ componentId: i.componentId, operation: "diff_ingest", source: i.source, baseDir: i.baseDir, componentFiles: i.componentFiles, originalFiles: i.originalFiles, finalFiles: i.finalFiles });
}

/** Round 3's facts for the protection summary, all read from this run (see protection_summary.ts for the one rule they follow). */
export type Round3Facts = Pick<ProtectionInput, "coveragePolicy" | "mutation" | "mutationSetting" | "preExistingFailures" | "review" | "jsTypeCheckRan" | "policyProfile" | "waived" | "coverageAccepted">;

export interface Round3Input {
  baseDir: string;
  componentId: string;
  /** The passing verification, or undefined when the run never got one. */
  verification: Extract<VerificationResult, { status: "pass" }> | undefined;
  /** The review the run made. Absent: the review is left out of the summary rather than guessed. */
  review?: ReviewResult;
  /** The files the change writes. `existed` is false for a file the change creates. `before`/`after` let the facts say whether a check had anything to look at. */
  files: { path: string; existed: boolean; before?: string | null; after?: string | null }[];
}

// These two predicates mirror the gates inside verify/api_surface.ts ("nothing to do for a file that imports no installed-looking package")
// and verify/licence_check.ts (only an ADDED dependency is judged). Those modules are not session K's to edit; if either gate changes, change
// the mirror too (listed under "Wiring for the merger" in the R4-K handoff).
const IMPORTS_PACKAGE = /(?:from\s*|import\s*\(?\s*|require\s*\(\s*)["'][^./#][^"']*["']/;
const jsDepNames = (text: string | null | undefined): Set<string> => {
  const out = new Set<string>();
  if (text === null || text === undefined) return out;
  try {
    const j = JSON.parse(text) as Record<string, unknown>;
    for (const k of ["dependencies", "devDependencies", "optionalDependencies"]) {
      const d = j[k];
      if (d && typeof d === "object") for (const n of Object.keys(d)) out.add(n);
    }
  } catch { /* an unreadable package.json adds nothing */ }
  return out;
};
const pyDepNames = (text: string | null | undefined): Set<string> => {
  const out = new Set<string>();
  for (const line of (text ?? "").split(/\r?\n/)) {
    const t = line.trim();
    if (t === "" || t.startsWith("#") || t.startsWith("-") || /^[a-z]+:\/\//i.test(t)) continue;
    const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(t);
    if (m) out.add(m[1]!);
  }
  return out;
};
function addsDependency(path: string, before: string | null | undefined, after: string | null | undefined): boolean {
  if (after === null || after === undefined || before === after) return false;
  const p = path.replace(/\\/g, "/");
  const names = /(^|\/)package\.json$/.test(p) ? jsDepNames : /(^|\/)requirements[^/]*\.txt$/.test(p) ? pyDepNames : undefined;
  if (!names) return false;
  const old = names(before);
  for (const n of names(after)) if (!old.has(n)) return true;
  return false;
}

/**
 * Session K, round 4: one function every door calls, so the "Checked" and "Not checked" lines for round 3's checks cannot drift.
 * Every field is a fact of this run: what the verification returned, what the review returned, which files changed. The two settings it reads
 * (coverage policy, mutation) are passed along only so a line can say which policy a measured figure was held to, or why a check did not run.
 */
export function round3Facts(i: Round3Input): Round3Facts {
  const policy = loadProjectPolicy(i.baseDir);
  const cov = coverageSettings(undefined, policy); // merge R5: E2's profile-aware settings, so the line names the policy and minimum the verification really used
  const out: Round3Facts = {
    coveragePolicy: { policy: cov.policy, minimum: cov.minimum },
    mutationSetting: mutationSetting(),
    jsTypeCheckRan: i.verification !== undefined && !hasProjectTsConfig(i.baseDir) && i.files.some((f) => isPlainJsFile(f.path)),
    policyProfile: { name: policy.profile, source: policy.source, problems: policy.problems },
  };
  if (i.verification?.mutation) out.mutation = i.verification.mutation;
  if (i.verification?.preExistingFailures) out.preExistingFailures = i.verification.preExistingFailures;
  // S2.13: a pass that carries a coverage decision means the policy would have stopped it and a waiver or an override let it through.
  const cd = i.verification?.coverageDecision;
  if (cd?.wouldHaveBlocked && cd.message) out.coverageAccepted = cd.message;
  if (i.review) {
    const ran = !(i.review.findings.length === 0 && i.review.notChecked.some((n) => n.startsWith("the review checks could not run")));
    const findingsByRule: Record<string, number> = {};
    for (const f of i.review.findings) findingsByRule[f.rule] = (findingsByRule[f.rule] ?? 0) + 1;
    const files = i.files.map((f) => ({
      path: f.path,
      existed: f.existed,
      importsPackage: typeof f.after === "string" && IMPORTS_PACKAGE.test(f.after),
      addsDependency: addsDependency(f.path, f.before, f.after),
    }));
    out.review = { ran, files, notChecked: i.review.notChecked, findingsByRule, dependentsKnown: dependentsKnown(i.componentId) } satisfies ReviewFacts;
    const waived = i.review.findings.filter((f) => f.message.startsWith("[waived by")).length;
    if (waived > 0) out.waived = waived;
  }
  return out;
}

function dependentsKnown(componentId: string): boolean {
  try {
    return (readManifest(componentId)?.depended_on_by ?? []).length > 0;
  } catch {
    return false;
  }
}

export interface StageProtectionInput {
  verificationPassed: boolean;
  isolation?: string;
  /** Paths the change writes (changed or new). */
  paths: string[];
  notTested?: string[];
  notChecked?: string[];
  excludedForSafety?: string[];
  securityNotRead?: { path: string }[];
  coverage?: number;
  testIntegrityFlagged?: boolean;
  /** Round 3's facts, from `round3Facts`. Absent: the summary has the earlier lines only. */
  round3?: Round3Facts;
  /** R8-X (S6.10): the security notes a waiver covered, as `waiverLines` words them. */
  waivedNotes?: string[];
}

function summarize(i: StageProtectionInput, testIntegrityRan = true): ProtectionSummary {
  return buildProtectionSummary({
    ...(i.round3 ?? {}),
    testIntegrityRan,
    verificationPassed: i.verificationPassed,
    isolation: i.isolation,
    changedPaths: i.paths,
    noTest: i.notTested,
    unsupported: i.notChecked,
    excludedForSafety: i.excludedForSafety,
    securityNotRead: i.securityNotRead,
    changedLineCoverage: i.coverage,
    testIntegrityFlagged: i.testIntegrityFlagged === true,
    ...(i.waivedNotes && i.waivedNotes.length > 0 ? { waivedNotes: i.waivedNotes } : {}),
  });
}

/** Create has no earlier tests, so the test-integrity check does not run for it and the summary says nothing about it (it used to say "no existing test was weakened", true only because there were none). */
export const protectionForCreate = (i: StageProtectionInput): ProtectionSummary => summarize(i, false);
export const protectionForIngest = (i: StageProtectionInput): ProtectionSummary => summarize(i);

// ---- S4.9 for create and ingest (session K, round 4) ------------------------------------------------------------------------------
// The review brief modify already shows above its diff, built the same way: from the files, the verification's "no test reached" list and the
// review findings. Nothing here reads a model or adds a check. `notTested` is undefined (so the brief says "not reported") when the run never
// got a passing verification, exactly as modify does.
type Passed = Extract<VerificationResult, { status: "pass" }>;
const briefNotTested = (v: Passed | undefined): string[] | undefined => (v === undefined ? undefined : v.notTested ?? []);

export function briefForCreate(i: { files: { path: string; content: string }[]; verification: Passed | undefined; review: ReviewResult }): string[] {
  return formatReviewBrief(buildReviewBrief({
    files: i.files.map((f) => ({ path: f.path, before: null, after: f.content })),
    notTested: briefNotTested(i.verification),
    findings: i.review.findings,
  }));
}

export function briefForIngest(i: {
  originalFiles: { path: string; content: string }[];
  finalFiles: { path: string; new_content: string }[];
  deletedPaths: string[];
  verification: Passed | undefined;
  review: ReviewResult;
}): string[] {
  const before = new Map(i.originalFiles.map((f) => [f.path, f.content]));
  return formatReviewBrief(buildReviewBrief({
    files: [
      ...i.finalFiles.map((f) => ({ path: f.path, before: before.get(f.path) ?? null, after: f.new_content })),
      ...i.deletedPaths.map((path) => ({ path, before: before.get(path) ?? null, after: null as string | null })),
    ],
    notTested: briefNotTested(i.verification),
    findings: i.review.findings,
  }));
}
