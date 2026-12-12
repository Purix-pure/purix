// src/verify/post_test_checks.ts
//
// The checks that run after the selected tests have PASSED in the verification copy (R3-E: S4.1 and S4.2). The sandbox calls this once, and
// it is the only thing the sandbox has to know about them. It returns what to add to the pass, or, only for an explicit coverage policy of
// `block`, a reason to stop.
//
// The mutation check never blocks; the coverage policy blocks only when `block` was chosen on purpose (purix.policy.json or PURIX_COVERAGE_POLICY=block),
// and even then a waiver or a one-run override with a recorded reason lifts it (acceptBlock below), never silently.
import { loadProjectPolicy, type ProjectPolicy } from "../config/project_policy.js";
import { applyWaivers, loadWaivers, type LoadedWaivers } from "../gates/waivers.js";
import { recordOverrideAudit } from "../security/override_audit.js";
import type { ChangedCoverageSummary } from "./changed_line_coverage.js";
import { coverageSettings, evaluateCoveragePolicy, takeCoverageOverride, type CoverageAcceptance, type CoverageDecision, type CoverageSettings } from "./coverage_policy.js";
import { isMutableSource } from "./mutation.js";
import { isPythonMutableSource } from "./python_mutation.js";
import { isPythonTestPath, isPytestFile } from "./python_test_discovery.js";
import { mutationSetting, runMutationCheck, type MutationFile, type MutationSummary } from "./mutation_run.js";

export interface PostTestInput {
  /** The verification copy holding the change. */
  root: string;
  coverage: ChangedCoverageSummary | undefined;
  /** Changed source file -> changed lines (what the coverage request is built from). JS/TS and other languages may both be here. */
  changedLines: Record<string, number[]>;
  /** Test files the passing runs selected, relative to `root`. */
  testFiles: string[];
  /** Wall time of the passing run(s) of those tests. */
  testRunMs: number;
  /**
   * The REAL project folder, not the verification copy. The policy file and the waivers are read from here, so a change cannot waive its own
   * coverage by adding a waiver to the files it writes into the copy. Without it the standard profile applies and no waiver is read.
   */
  projectDir?: string;
  /** Test seams. Production passes nothing. */
  policy?: ProjectPolicy;
  settings?: CoverageSettings;
  mutationOn?: boolean;
  runMutation?: typeof runMutationCheck;
  waivers?: LoadedWaivers;
  now?: Date;
  takeOverride?: () => string | undefined;
  audit?: (gate: string, reason: string, finding: string) => { id: string };
}

export interface PostTestOutcome {
  /** Set only when the coverage policy is `block` and the change is under the minimum. */
  block?: string;
  /** What the policy said, when it said anything (a warn or a block). */
  coverageDecision?: CoverageDecision;
  mutation?: MutationSummary;
}

const JS_TEST_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$/i;

/**
 * A `block` the policy chose, looked at against the two audited ways past it. Returns the decision to use instead (action "warn", never a pass,
 * saying who accepted it and why), or the block unchanged with a note on why nothing lifted it. A waiver is tried first: it costs nothing and is
 * the team's standing decision. The one-run override is read only when no waiver covers the change, and its reason is written to the audit
 * record FIRST: when that cannot be done the block stands.
 */
function acceptBlock(input: PostTestInput, decision: CoverageDecision, policy: ProjectPolicy | undefined): CoverageDecision {
  const summary = input.coverage;
  const detail = decision.message ?? "";
  const notes: string[] = [];

  const waivers = input.waivers ?? (input.projectDir !== undefined ? loadWaivers(input.projectDir, input.now ?? new Date(), (policy ?? loadProjectPolicy(input.projectDir)).settings.waiverMaxDays) : undefined);
  if (waivers && summary) {
    const files = Object.entries(summary.uncovered).filter(([, lines]) => lines.length > 0).map(([file]) => file);
    const applied = applyWaivers(files.map((file) => ({ rule: "coverage", path: file, message: file })), waivers);
    if (applied.waived.length > 0 && applied.open.length === 0) {
      const used = new Map(applied.waived.map((w) => [w.waiver.id, w.waiver]));
      const accepted: CoverageAcceptance = { kind: "waiver", waivers: [...used.values()].map((w) => ({ id: w.id, owner: w.owner, expires: w.expires, reason: w.reason })) };
      const who = accepted.waivers.map((w) => `${w.id} by ${w.owner} until ${w.expires}: ${w.reason}`).join("; ");
      return { ...decision, action: "warn", wouldHaveBlocked: true, accepted, message: `The coverage policy would have stopped this change; it is accepted by waiver (${who}). Not a pass: ${detail}` };
    }
    if (applied.waived.length > 0) notes.push(`a waiver covers ${applied.waived.map((w) => w.finding.path).join(", ")} but not ${applied.open.map((f) => f.path).join(", ")}, and a waiver must cover every file with lines no test ran`);
    if (applied.expiredMatches.length > 0) notes.push(`a waiver for ${applied.expiredMatches.map((e) => e.finding.path).join(", ")} ended and is no longer honoured`);
  }

  const reason = (input.takeOverride ?? takeCoverageOverride)();
  if (reason !== undefined) {
    try {
      const entry = (input.audit ?? recordOverrideAudit)("CoveragePolicy", reason, detail.slice(0, 500));
      const accepted: CoverageAcceptance = { kind: "override", reason, auditId: entry.id };
      return { ...decision, action: "warn", wouldHaveBlocked: true, accepted, message: `The coverage policy would have stopped this change; it was accepted for this run with a recorded reason (${reason}). Not a pass: ${detail}` };
    } catch (err) {
      notes.push(`the override reason could not be written to the audit record (${err instanceof Error ? err.message : String(err)}), so the block stands`);
    }
  }
  return notes.length > 0 ? { ...decision, message: `${detail} (${notes.join("; ")})` } : decision;
}

export function runPostTestChecks(input: PostTestInput): PostTestOutcome {
  const policy = input.policy ?? (input.projectDir !== undefined ? loadProjectPolicy(input.projectDir) : undefined);
  const settings = input.settings ?? coverageSettings(undefined, policy);
  const out: PostTestOutcome = {};

  let decision = evaluateCoveragePolicy(input.coverage, settings);
  if (decision.action === "block" && decision.message) decision = acceptBlock(input, decision, policy);
  if (decision.action !== "none" || decision.message) out.coverageDecision = decision;
  if (decision.action === "block" && decision.message) return { ...out, block: decision.message };

  if (input.mutationOn ?? mutationSetting(policy) === "report") {
    const run = input.runMutation ?? runMutationCheck;
    const files: MutationFile[] = Object.entries(input.changedLines)
      .filter(([path]) => isMutableSource(path) || (isPythonMutableSource(path) && !isPythonTestPath(path)))
      .map(([path, changedLines]) => ({ path, changedLines, skipLines: input.coverage?.uncovered[path] ?? [] }));
    if (files.length > 0) {
      out.mutation = run({ root: input.root, files, testFiles: input.testFiles.filter((t) => JS_TEST_FILE.test(t)), pythonTestFiles: input.testFiles.filter((t) => isPytestFile(t)), initialRunMs: input.testRunMs });
    }
  }
  return out;
}
