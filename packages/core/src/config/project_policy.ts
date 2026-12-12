// src/config/project_policy.ts
//
// S6.3: ONE committed policy file for a team, `purix.policy.json` at the project root, with three profiles: relaxed, standard, strict.
// (Not `.purix/policy.json`: that is the older per-machine allow/deny file in policy.ts, which is not committed.)
//
//   { "schema": 1, "profile": "strict",
//     "diff_budget": { "warn_lines": 300, "large_lines": 800 },     optional, may only LOWER the profile's numbers
//     "licences": { "deny": ["MPL-2.0"] },                          optional, ADDS to the profile's denied licences
//     "waiver_max_days": 60,                                        optional, may only LOWER the profile's cap
//     "coverage": { "policy": "block", "minimum": 0.9 },            optional, may only RAISE: warn to block, and a higher minimum
//     "mutation_check": "report" }                                  optional, may only turn the check ON
//
// RULES (the plan's, in order of strength):
//  1. A profile can only make Purix STRICTER than the floor, never weaker. The floor (gates/trustgate.ts) is not read, written or
//     named here: no key in this file reaches it, and an unknown key makes the whole file invalid. The profiles parameterise only the
//     OPTIONAL checks, and even the loosest profile keeps every one of them on.
//  2. Inside a profile, a file can tighten a setting and never loosen it: a larger diff budget or a longer waiver cap is ignored and
//     reported as a problem.
//  3. A missing or unreadable file is the `standard` profile, and `describeProjectPolicy` says so. It is never a weaker profile.
//
// WHERE THE NUMBERS COME FROM. Diff budget: standard is 400 / 1,000 changed lines (the Cisco/SmartBear review study and Google's
// engineering guidance, as in verify/change_review.ts); strict uses the lower end of the 200-to-400 range for the warning; relaxed
// doubles the standard numbers. Licence classes: the classification Google publishes (opensource.google/docs/thirdparty/licenses and
// its licenseclassifier): forbidden = AGPL and non-commercial CC; restricted = GPL, LGPL, CC-BY-SA; reciprocal = MPL, EPL, CDDL.
// Waiver caps (365 / 180 / 90 days) are MY CHOICE; no published figure was found. Change them here.
// Coverage (S4.1, round 4). The policy (off, warn, block) is `warn` in every profile: `block` is never the default, a team asks for it in the file. The
// MINIMUM is read only when the policy is `block`. strict 0.90 is the one figure with a per-commit source: Google's "per-commit coverage goals of 99% are
// reasonable, and 90% is a good lower threshold" (Arguelles, Ivankovic and Bender, "Code Coverage Best Practices", Google Testing Blog, 2020). standard 0.75
// is MY CHOICE: Google's 75% is a whole-project "commendable" guideline, not a per-commit figure, so nothing published backs it for a commit. relaxed has NO
// minimum (0): a team on relaxed that sets `block` must also set a minimum, or `block` stops nothing (and the policy says so). Mutation (S4.2) is off in
// every profile; it costs time, and its cost on a real project is not yet measured.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const PROJECT_POLICY_FILE = "purix.policy.json";

export type ProfileName = "relaxed" | "standard" | "strict";
/** What to do with the coverage of the changed lines (verify/coverage_policy.ts reads it). Ordered by strength: off < warn < block. */
export type CoverageMode = "off" | "warn" | "block";
const COVERAGE_RANK: Record<CoverageMode, number> = { off: 0, warn: 1, block: 2 };
export type LicenceClass = "forbidden" | "restricted" | "reciprocal";

export interface ProfileSettings {
  diffBudget: { warnLines: number; largeLines: number };
  licence: { deny: LicenceClass[]; denyIds: string[] };
  /** The longest a waiver may run from the day it is made, in days. */
  waiverMaxDays: number;
  /** S4.1. `minimum` is a share of the changed lines, 0 to 1, read only when `policy` is `block`; 0 means no minimum. */
  coverage: { policy: CoverageMode; minimum: number };
  /** S4.2. "report" makes small edits to the changed lines in the verification copy and reports which no test noticed. Information only. */
  mutationCheck: "off" | "report";
}

export const PROFILE_SETTINGS: Record<ProfileName, ProfileSettings> = {
  relaxed: { diffBudget: { warnLines: 800, largeLines: 2000 }, licence: { deny: ["forbidden"], denyIds: [] }, waiverMaxDays: 365, coverage: { policy: "warn", minimum: 0 }, mutationCheck: "off" },
  standard: { diffBudget: { warnLines: 400, largeLines: 1000 }, licence: { deny: ["forbidden", "restricted"], denyIds: [] }, waiverMaxDays: 180, coverage: { policy: "warn", minimum: 0.75 }, mutationCheck: "off" },
  strict: { diffBudget: { warnLines: 200, largeLines: 500 }, licence: { deny: ["forbidden", "restricted", "reciprocal"], denyIds: [] }, waiverMaxDays: 90, coverage: { policy: "warn", minimum: 0.9 }, mutationCheck: "off" },
};

export interface ProjectPolicy {
  profile: ProfileName;
  /** file: read and valid. default-absent: no file. default-invalid: a file was there and could not be used. */
  source: "file" | "default-absent" | "default-invalid";
  problems: string[];
  settings: ProfileSettings;
  /**
   * Which of the three round-4 settings the FILE itself set (not the profile). The environment variables read the same settings, and they may
   * loosen only what the team did not set: a value the team wrote down is changed through an audited override, not an environment variable.
   */
  fileSets: { coveragePolicy: boolean; coverageMinimum: boolean; mutationCheck: boolean };
}

const KNOWN = new Set(["schema", "profile", "diff_budget", "licences", "waiver_max_days", "coverage", "mutation_check"]);
const clone = (s: ProfileSettings): ProfileSettings => ({ diffBudget: { ...s.diffBudget }, licence: { deny: [...s.licence.deny], denyIds: [...s.licence.denyIds] }, waiverMaxDays: s.waiverMaxDays, coverage: { ...s.coverage }, mutationCheck: s.mutationCheck });
const NOTHING_SET = { coveragePolicy: false, coverageMinimum: false, mutationCheck: false };
const fallback = (source: ProjectPolicy["source"], problems: string[]): ProjectPolicy => ({ profile: "standard", source, problems, settings: clone(PROFILE_SETTINGS.standard), fileSets: { ...NOTHING_SET } });

export function loadProjectPolicy(baseDir: string = process.cwd()): ProjectPolicy {
  const path = join(baseDir, PROJECT_POLICY_FILE);
  if (!existsSync(path)) return fallback("default-absent", []);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf-8"));
  } catch (err) {
    return fallback("default-invalid", [`${PROJECT_POLICY_FILE} is not valid JSON (${err instanceof Error ? err.message : String(err)})`]);
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return fallback("default-invalid", [`${PROJECT_POLICY_FILE} must be a JSON object`]);
  const o = raw as Record<string, unknown>;
  const problems: string[] = [];
  if (o["schema"] !== 1) problems.push("schema must be 1");
  for (const k of Object.keys(o)) if (!KNOWN.has(k)) problems.push(`unknown key "${k}" (a misspelt rule would be silently ignored, and no key can reach the trust-gate floor)`);
  const profile = o["profile"] ?? "standard";
  if (profile !== "relaxed" && profile !== "standard" && profile !== "strict") problems.push('profile must be "relaxed", "standard" or "strict"');
  if (problems.length > 0) return fallback("default-invalid", problems);

  const base = PROFILE_SETTINGS[profile as ProfileName];
  const settings = clone(base);
  const tighten = (key: string, requested: unknown, current: number, apply: (n: number) => void): void => {
    if (typeof requested !== "number" || !Number.isInteger(requested) || requested < 1) {
      problems.push(`${key} must be a whole number, 1 or more`);
    } else if (requested > current) {
      problems.push(`${key} ${requested} is looser than the ${profile} profile (${current}); a policy can only make Purix stricter, so ${current} is used`);
    } else apply(requested);
  };
  const db = o["diff_budget"];
  if (db !== undefined) {
    if (db === null || typeof db !== "object" || Array.isArray(db)) problems.push("diff_budget must be an object");
    else {
      const d = db as Record<string, unknown>;
      if (d["warn_lines"] !== undefined) tighten("diff_budget.warn_lines", d["warn_lines"], base.diffBudget.warnLines, (n) => (settings.diffBudget.warnLines = n));
      if (d["large_lines"] !== undefined) tighten("diff_budget.large_lines", d["large_lines"], base.diffBudget.largeLines, (n) => (settings.diffBudget.largeLines = n));
      if (settings.diffBudget.warnLines > settings.diffBudget.largeLines) settings.diffBudget.warnLines = settings.diffBudget.largeLines;
    }
  }
  const lic = o["licences"];
  if (lic !== undefined) {
    const deny = lic !== null && typeof lic === "object" && !Array.isArray(lic) ? (lic as Record<string, unknown>)["deny"] : undefined;
    if (!Array.isArray(deny) || !deny.every((x) => typeof x === "string" && x.trim() !== "")) problems.push("licences.deny must be a list of SPDX identifiers");
    else settings.licence.denyIds = [...new Set(deny.map((x) => (x as string).trim()))].sort();
  }
  if (o["waiver_max_days"] !== undefined) tighten("waiver_max_days", o["waiver_max_days"], base.waiverMaxDays, (n) => (settings.waiverMaxDays = n));

  // S4.1 / S4.2. Here "tighter" runs the other way for a share (a HIGHER minimum is stricter) and for the two switches (block over warn, report over off).
  const fileSets = { ...NOTHING_SET };
  const cov = o["coverage"];
  if (cov !== undefined) {
    if (cov === null || typeof cov !== "object" || Array.isArray(cov)) problems.push("coverage must be an object");
    else {
      const c = cov as Record<string, unknown>;
      for (const k of Object.keys(c)) if (k !== "policy" && k !== "minimum") problems.push(`unknown key "coverage.${k}"`);
      if (c["policy"] !== undefined) {
        const want = c["policy"];
        if (want !== "off" && want !== "warn" && want !== "block") problems.push('coverage.policy must be "off", "warn" or "block"');
        else if (COVERAGE_RANK[want] < COVERAGE_RANK[base.coverage.policy]) {
          problems.push(`coverage.policy "${want}" is looser than the ${profile} profile ("${base.coverage.policy}"); a policy can only make Purix stricter, so "${base.coverage.policy}" is used`);
        } else {
          settings.coverage.policy = want;
          fileSets.coveragePolicy = true;
        }
      }
      if (c["minimum"] !== undefined) {
        const want = c["minimum"];
        if (typeof want !== "number" || !Number.isFinite(want) || want < 0 || want > 1) problems.push("coverage.minimum must be a number from 0 to 1");
        else if (want < base.coverage.minimum) {
          problems.push(`coverage.minimum ${want} is lower than the ${profile} profile (${base.coverage.minimum}); a policy can only make Purix stricter, so ${base.coverage.minimum} is used`);
        } else {
          settings.coverage.minimum = want;
          fileSets.coverageMinimum = true;
        }
      }
      if (settings.coverage.policy === "block" && settings.coverage.minimum === 0) problems.push("coverage.policy is block but there is no minimum (the " + profile + " profile has none), so nothing is ever stopped; set coverage.minimum");
    }
  }
  if (o["mutation_check"] !== undefined) {
    const want = o["mutation_check"];
    if (want !== "off" && want !== "report") problems.push('mutation_check must be "off" or "report"');
    else {
      settings.mutationCheck = want;
      fileSets.mutationCheck = want === "report";
    }
  }
  return { profile: profile as ProfileName, source: "file", problems, settings, fileSets };
}

/** One plain sentence for doctor and the result lines. */
export function describeProjectPolicy(p: ProjectPolicy): string {
  if (p.source === "default-absent") return `no ${PROJECT_POLICY_FILE}: using the standard profile`;
  if (p.source === "default-invalid") return `${PROJECT_POLICY_FILE} could not be used (${p.problems.join("; ")}): using the standard profile`;
  return `profile ${p.profile} from ${PROJECT_POLICY_FILE}${p.problems.length > 0 ? ` (${p.problems.join("; ")})` : ""}`;
}
