// packages/core/src/entrypoints/change_set_verify.ts
//
// S5.2, second half (master plan, round 4, session L): verify the whole change set ONCE, and when that fails, say which step is guilty.
//
// One verification. `verifyInSandbox` already takes a list of files and checks them in one copy (secrets scan, security gate, syntax,
// compile, selected tests), so a set of five steps costs about one verification instead of five. Measured in scripts/measure-change-set.ts.
//
// Finding the guilty step. A failure of the combined result must point at a step, or the person cannot act on it. Two sources, and the
// result keeps both so they can be compared:
//   1. The failure text. Security-gate, secrets and syntax failures name the files they are about, and each file belongs to exactly one
//      step, so those are attributed directly and exactly, at no cost.
//   2. A search over prefixes. A compile or test failure may surface in a file no step touched (a caller of a function a step changed),
//      so the text alone cannot be trusted. The search verifies the result of the first k steps for a few values of k, by bisection, and
//      reports the step at which the set stops passing: the set passes with steps 1..k-1 and fails with 1..k. That is a true statement
//      about the set even when the steps interact; it names the step whose addition broke it, which, for two steps that only break
//      together, is the later one. At most ceil(log2(n)) extra verifications, and only on this failure path.
// The project before the set is assumed to pass (nothing can verify "no change"): when the search ends at the first step, the note says so.
//
// A check Purix could not run (tool missing, timeout, no sandbox) is not a failure of any step, so it names none (`infrastructureStopOf`).
import { verifyInSandbox } from "../sandbox/sandbox.js";
import type { VerificationResult } from "../verify/verify.js";
import { infrastructureStopOf, type InfrastructureStop } from "../recovery/infrastructure_stop.js";
import type { AppliedStep } from "./change_set_apply.js";

export type PassedVerification = Extract<VerificationResult, { status: "pass" }>;

export interface GuiltyStep {
  /** The steps the set's failure is attributed to. One, except when a policy block names files of several steps. */
  stepIds: string[];
  how: "named_in_failure" | "prefix_search" | "unknown";
  /** Steps whose files the failure text names. Reported next to a search result so the two can be compared. */
  namedInText: string[];
  /** Extra verifications the search ran. */
  extraVerifications: number;
  /** One or two sentences for the person. */
  explanation: string;
}

export type CombinedVerification =
  | { ok: true; verification: PassedVerification; verifyCalls: number; verifyMs: number; skipped?: undefined }
  | { ok: true; verification: undefined; verifyCalls: 0; verifyMs: 0; skipped: string }
  | { ok: false; reason: string; verifyCalls: number; verifyMs: number; policyBlock: boolean; infrastructure?: InfrastructureStop; guilty?: GuiltyStep; notInstalled?: { actionHint?: string } };

export type VerifyFn = typeof verifyInSandbox;

/** How many extra verifications the search may run. ceil(log2(10)) = 4 covers the step limit; more would mean the limit changed without this. */
export const MAX_BLAME_VERIFICATIONS = 4;

type ChangeFile = { path: string; new_content: string };

const norm = (p: string): string => p.replace(/\\/g, "/");

/** Every changed file of the given steps, in step order. */
function changesOf(steps: AppliedStep[]): ChangeFile[] {
  return steps.flatMap((s) => s.changes.map((c) => ({ path: c.path, new_content: c.after })));
}

/**
 * The language the one verification runs in: the set's single language when every step agrees, otherwise none, and the sandbox then groups by
 * file the way it always has (`.py` as Python, the rest by the project). Steps with no files (adopt, a no-op modify) have no say.
 */
export function languageForSet(steps: AppliedStep[]): string | undefined {
  const langs = new Set(steps.filter((s) => s.changes.length > 0).map((s) => s.language));
  if (langs.size === 1) {
    const only = [...langs][0];
    return only;
  }
  return undefined;
}

/** The component id the verification is run under: the first step with files. It names events and, with no language override, the project language. */
function verifyId(steps: AppliedStep[]): string {
  return (steps.find((s) => s.changes.length > 0) ?? steps[0])!.componentId;
}

export function stepsNamedIn(text: string, steps: AppliedStep[]): string[] {
  const t = norm(text);
  return steps.filter((s) => s.changes.some((c) => t.includes(norm(c.path)))).map((s) => s.id);
}

export function verifyChangeSetOnce(steps: AppliedStep[], baseDir: string, verify: VerifyFn = verifyInSandbox): CombinedVerification {
  const changes = changesOf(steps);
  if (changes.length === 0) {
    return { ok: true, verification: undefined, verifyCalls: 0, verifyMs: 0, skipped: "no file text changes (ownership only, or every step left its files identical): there is nothing to compile or test, and this is not a pass." };
  }
  const language = languageForSet(steps);
  const id = verifyId(steps);
  const started = Date.now();
  let calls = 1;
  const run = (list: ChangeFile[]): VerificationResult => verify(id, list, baseDir, language);
  const result = run(changes);
  const verifyMs = Date.now() - started;
  if (result.status === "pass") return { ok: true, verification: result, verifyCalls: calls, verifyMs };

  const stop = infrastructureStopOf(result);
  if (stop) {
    return {
      ok: false,
      reason: stop.reason,
      verifyCalls: calls,
      verifyMs,
      policyBlock: false,
      infrastructure: stop,
      ...(result.status === "not_installed" ? { notInstalled: result.actionHint !== undefined ? { actionHint: result.actionHint } : {} } : {}),
    };
  }
  if (result.status !== "fail") return { ok: false, reason: "verification did not produce a result. Nothing was changed. Run the command again; if it repeats, run `purix check`.", verifyCalls: calls, verifyMs, policyBlock: false };

  const withFiles = steps.filter((s) => s.changes.length > 0);
  const named = stepsNamedIn(result.reason, withFiles);
  // 1. Failures that are about named files (policy blocks, syntax) are attributed from the text: the text is the whole finding.
  if ((result.policyBlock || result.errorClass === "syntax") && named.length > 0) {
    return {
      ok: false,
      reason: result.reason,
      verifyCalls: calls,
      verifyMs,
      policyBlock: result.policyBlock === true,
      guilty: {
        stepIds: named,
        how: "named_in_failure",
        namedInText: named,
        extraVerifications: 0,
        explanation: `${result.policyBlock ? "The block" : "The syntax error"} is in file(s) that ${named.length === 1 ? "step" : "steps"} ${named.map((n) => `"${n}"`).join(", ")} wrote.`,
      },
    };
  }
  if (result.policyBlock) {
    return { ok: false, reason: result.reason, verifyCalls: calls, verifyMs, policyBlock: true, guilty: { stepIds: [], how: "unknown", namedInText: [], extraVerifications: 0, explanation: "The block does not name a file any step wrote, so no step is named." } };
  }

  // 2. Compile and test failures: bisect over prefixes of the steps that wrote files.
  let lo = 0; // the set of the first `lo` steps passes (lo = 0: the project as it is, assumed)
  let hi = withFiles.length; // the set of the first `hi` steps fails (known)
  let extra = 0;
  let undetermined: string | undefined;
  while (hi - lo > 1) {
    if (extra >= MAX_BLAME_VERIFICATIONS) {
      undetermined = `the search stopped after ${extra} extra verifications`;
      break;
    }
    const mid = Math.floor((lo + hi) / 2);
    const r = run(changesOf(withFiles.slice(0, mid)));
    calls += 1;
    extra += 1;
    if (r.status === "pass") lo = mid;
    else if (r.status === "fail" && !infrastructureStopOf(r)) hi = mid;
    else {
      undetermined = "a verification of part of the set could not run";
      break;
    }
  }
  const total = Date.now() - started;
  if (undetermined) {
    return {
      ok: false,
      reason: result.reason,
      verifyCalls: calls,
      verifyMs: total,
      policyBlock: false,
      guilty: { stepIds: [], how: "unknown", namedInText: named, extraVerifications: extra, explanation: `The set fails, but no single step could be named: ${undetermined}.${named.length ? ` The failure text names files of ${named.map((n) => `"${n}"`).join(", ")}.` : ""}` },
    };
  }
  const guilty = withFiles[hi - 1]!;
  const before = lo === 0 ? "the project as it was" : `steps ${withFiles.slice(0, lo).map((s) => `"${s.id}"`).join(", ")}`;
  const agrees = named.length === 0 ? "" : named.includes(guilty.id) ? ` The failure text also names a file this step wrote.` : ` The failure text names files of ${named.map((n) => `"${n}"`).join(", ")}, not of this step: the break shows up in code this step affects.`;
  const unverifiedBase = lo === 0 ? " The project before the set was not verified on its own, so if it already failed, this step is not to blame." : "";
  return {
    ok: false,
    reason: result.reason,
    verifyCalls: calls,
    verifyMs: total,
    policyBlock: false,
    guilty: {
      stepIds: [guilty.id],
      how: "prefix_search",
      namedInText: named,
      extraVerifications: extra,
      explanation: `The set passes with ${before} and fails once step "${guilty.id}" is added.${agrees}${unverifiedBase}`,
    },
  };
}
