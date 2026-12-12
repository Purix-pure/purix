// src/verify/coverage_policy.ts
//
// S4.1: what to do with the changed-line coverage the passing run already measured (changed_line_coverage.ts). Three settings, read from
// PURIX_COVERAGE_POLICY:
//   off   - coverage is not asked for and nothing is said.
//   warn  - (the default) the lines no test ran are named; nothing is blocked. Exactly what happened before this file existed.
//   block - the change is stopped when too small a share of its changed lines were run by a test. Opt-in; it is never the default.
//
// "Not measured" is never counted as covered. A changed file the report did not mention, or a runner with no coverage producer, adds nothing to
// either side of the share and is named in `notMeasured`. So `block` cannot be passed by hiding a file from the report, and it cannot stop a
// change on a file nobody could measure either: that reads "not checked", not "failed".
//
// WHERE THE SETTINGS COME FROM (round 4, E2). The team's policy file `purix.policy.json` (config/project_policy.ts) holds them in its profile: the
// policy is `warn` in every profile, and the minimum is 0.90 for strict, 0.75 for standard and none for relaxed. The environment variables
// PURIX_COVERAGE_POLICY and PURIX_COVERAGE_MIN override the profile, with one limit: a value the team wrote in the FILE can be raised by an
// environment variable but not lowered by one. An environment variable leaves no record, so it cannot be the way past a block the team chose; the
// ways past it are the two audited ones below (a waiver, and a one-run override with a reason). Where the file says nothing, an environment variable
// sets the value freely, as it always did.
//
// The 0.90 is Google's published per-commit figure ("90% is a good lower threshold" for a commit; 60% / 75% / 90% are their project-wide "acceptable /
// commendable / exemplary"): Arguelles, Ivanković and Bender, "Code Coverage Best Practices", Google Testing Blog, 2020. The 0.75 for standard is the
// author's choice (the project-wide figure, not a per-commit one). Both are starting points a team is meant to change, not findings.
//
// TWO AUDITED WAYS PAST A `block` (the plan's rule: every block has an audited override):
//  1. A waiver: `purix waive add --rule coverage --reason ... --owner ... --expires YYYY-MM-DD [--path <glob>]` (gates/waivers.ts). It is committed,
//     it has an owner and an end date, adding it is written to the audit chain, and it must cover EVERY file that has lines no test ran.
//  2. A one-run override: `setCoverageOverride(reason)`, armed by a front door from a per-gate flag, like the security gate's. It is used once, the
//     reason is written to the audit chain BEFORE the block is lifted, and if it cannot be written the block stands.
// Either way the change is not "passed": the result says the policy would have stopped it, and who accepted that, for what reason.
import { purixEnv } from "../platform/env.js";
import { PROFILE_SETTINGS, type CoverageMode, type ProjectPolicy } from "../config/project_policy.js";
import type { ChangedCoverageSummary } from "./changed_line_coverage.js";

export type CoveragePolicy = CoverageMode;

/** The minimum when no policy file says otherwise: the standard profile's. Only `block` reads it. */
export const DEFAULT_COVERAGE_MIN = PROFILE_SETTINGS.standard.coverage.minimum;
const RANK: Record<CoveragePolicy, number> = { off: 0, warn: 1, block: 2 };

export interface CoverageSettings {
  policy: CoveragePolicy;
  /** Share of measured changed lines a test must have run, 0 to 1. Only `block` reads it. */
  minimum: number;
  /** Set when the policy or the minimum was present but not understood; the profile's value was used instead. */
  invalid?: string[];
  /** Set when an environment variable would have LOOSENED a value the team wrote in purix.policy.json: it was not applied. */
  ignored?: string[];
  /** True when the team's file set the policy itself (so an environment variable cannot lower it). Decides what the block message offers. */
  teamSetPolicy?: boolean;
}

type CoverageEnvName = "PURIX_COVERAGE_POLICY" | "PURIX_COVERAGE_MIN";

/**
 * Reads the two settings: the project's profile first, then the environment variables over it (see the top of this file for the one limit).
 * `policy` is the loaded purix.policy.json; without it the standard profile applies. A value that is not understood is reported in `invalid` and
 * the profile's value is used, never silently stricter.
 */
export function coverageSettings(env: (name: CoverageEnvName) => string | undefined = purixEnv, policy?: ProjectPolicy): CoverageSettings {
  const base = policy?.settings.coverage ?? PROFILE_SETTINGS.standard.coverage;
  const fileSetPolicy = policy?.fileSets.coveragePolicy === true;
  const fileSetMin = policy?.fileSets.coverageMinimum === true;
  const invalid: string[] = [];
  const ignored: string[] = [];

  const rawPolicy = (env("PURIX_COVERAGE_POLICY") ?? "").trim().toLowerCase();
  let mode: CoveragePolicy = base.policy;
  if (rawPolicy === "off" || rawPolicy === "warn" || rawPolicy === "block") {
    if (fileSetPolicy && RANK[rawPolicy] < RANK[base.policy]) {
      ignored.push(`PURIX_COVERAGE_POLICY=${rawPolicy} is looser than the "${base.policy}" the team set in purix.policy.json, so it was not applied; accept a block with a waiver or an override that records a reason`);
    } else mode = rawPolicy;
  } else if (rawPolicy !== "") invalid.push(`PURIX_COVERAGE_POLICY=${rawPolicy} is not off, warn or block; using ${base.policy}`);

  const rawMin = (env("PURIX_COVERAGE_MIN") ?? "").trim();
  let minimum = base.minimum;
  if (rawMin !== "") {
    const n = Number(rawMin);
    if (!Number.isFinite(n) || n < 0 || n > 1) invalid.push(`PURIX_COVERAGE_MIN=${rawMin} is not a number from 0 to 1; using ${base.minimum}`);
    else if (fileSetMin && n < base.minimum) ignored.push(`PURIX_COVERAGE_MIN=${rawMin} is lower than the ${base.minimum} the team set in purix.policy.json, so it was not applied`);
    else minimum = n;
  }
  return {
    policy: mode,
    minimum,
    ...(invalid.length > 0 ? { invalid } : {}),
    ...(ignored.length > 0 ? { ignored } : {}),
    ...(fileSetPolicy ? { teamSetPolicy: true } : {}),
  };
}

// --- The one-run override (the second audited way past a block) ---------------------------------------------------------------------------

let invocationCoverageOverride: string | undefined;

/**
 * Arms a one-run override of the coverage block, with the reason the person gave. A front door calls this from a per-gate flag, as it does for
 * the security gate (setSecurityOverride). Pass undefined to clear it. It is read, and cleared, by takeCoverageOverride.
 */
export function setCoverageOverride(reason?: string): void {
  invocationCoverageOverride = reason === undefined || reason.trim() === "" ? undefined : reason.trim();
}

/** The armed reason, once. Reading it clears it, so a second block in the same run is not lifted by the same reason. */
export function takeCoverageOverride(): string | undefined {
  const r = invocationCoverageOverride;
  invocationCoverageOverride = undefined;
  return r;
}

/** Who accepted a block that the policy would have made, and why. Set only on a decision that the policy would have stopped. */
export type CoverageAcceptance =
  | { kind: "override"; reason: string; auditId: string }
  | { kind: "waiver"; waivers: { id: string; owner: string; expires: string; reason: string }[] };

export interface CoverageDecision {
  policy: CoveragePolicy;
  /** "block" only when policy is block, something was measured, and the share run is under the minimum. */
  action: "none" | "warn" | "block";
  /** Share of measured changed lines a test ran. Absent when nothing was measured. Lines whose branch ran only one way count as run here: they are named, not blocked on. */
  shareRun?: number;
  linesNoTestRan: number;
  measuredLines: number;
  /** Changed files nobody measured. Never counted as covered. */
  notMeasured: string[];
  /** Why this decision, in words. Set for warn and block when there is something to say. */
  message?: string;
  /** True when the policy WOULD have stopped this change and a waiver or an override let it through. `action` is then "warn". Never read it as a pass. */
  wouldHaveBlocked?: true;
  accepted?: CoverageAcceptance;
}

function listUncovered(c: ChangedCoverageSummary): string {
  const parts = Object.entries(c.uncovered).slice(0, 5).map(([file, lines]) => `${file}:${lines.slice(0, 8).join(",")}${lines.length > 8 ? ",…" : ""}`);
  return parts.join("; ");
}

export function evaluateCoveragePolicy(summary: ChangedCoverageSummary | undefined, settings: CoverageSettings): CoverageDecision {
  const none = (extra: Partial<CoverageDecision> = {}): CoverageDecision => ({
    policy: settings.policy,
    action: "none",
    linesNoTestRan: 0,
    measuredLines: 0,
    notMeasured: summary?.notMeasured ?? [],
    ...extra,
  });
  if (settings.policy === "off" || !summary) return none();

  const measured = summary.total;
  const noTest = Object.values(summary.uncovered).reduce((n, lines) => n + lines.length, 0);
  const notMeasured = summary.notMeasured;
  const notMeasuredText = notMeasured.length > 0 ? ` Not measured, so not counted as covered: ${notMeasured.slice(0, 5).join(", ")}${summary.whyNotMeasured ? ` (${summary.whyNotMeasured})` : ""}.` : "";

  if (measured === 0) {
    return none({ ...(notMeasured.length > 0 ? { message: `Coverage of the changed lines could not be measured, so this was not checked.${notMeasuredText}` } : {}) });
  }
  const shareRun = (measured - noTest) / measured;
  const base = { policy: settings.policy, shareRun, linesNoTestRan: noTest, measuredLines: measured, notMeasured };
  if (noTest === 0) return { ...base, action: "none", ...(notMeasured.length > 0 ? { message: notMeasuredText.trim() } : {}) };

  const pct = (n: number) => `${Math.round(n * 100)}%`;
  if (settings.policy === "block" && shareRun < settings.minimum) {
    return {
      ...base,
      action: "block",
      message:
        `Stopped by the coverage policy: tests ran ${pct(shareRun)} of the ${measured} changed executable line(s), under the ${pct(settings.minimum)} minimum. ` +
        `No test ran: ${listUncovered(summary)}.${notMeasuredText} Add a test that runs those lines. To go on without one, record why: ` +
        `purix waive add --rule coverage --reason "<why>" --owner "<who>" --expires YYYY-MM-DD` +
        `${settings.teamSetPolicy ? "" : ", or set PURIX_COVERAGE_POLICY=warn for this run"}.` +
        `${settings.ignored && settings.ignored.length > 0 ? ` Note: ${settings.ignored.join("; ")}.` : ""}`,
    };
  }
  return { ...base, action: "warn", message: `Changed lines no test ran: ${listUncovered(summary)}. Information only, nothing is blocked.${notMeasuredText}` };
}
