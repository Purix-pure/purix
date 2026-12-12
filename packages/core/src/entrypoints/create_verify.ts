// packages/core/src/entrypoints/create_verify.ts
//
// P1 of the master plan (S1.3): a new component is verified the way an edited one is, in a copy, BEFORE anything is written.
//
// Before this, `purix create` and `purix_create` wrote the plan's files into the real project and then compiled them, rolling back
// on failure (scaffold.ts). That ran no security gate, no syntax pre-check and no tests, and a file the gate would have blocked had
// already been on disk. New code is where invented packages and wrong APIs appear, and it got the least checking.
//
// `verifyInSandbox` already handles files that do not exist yet (modify's "added file" case): it scans them for secrets, runs the
// security gate, parses them, and compiles and tests them in a copy of the project. This module is the one place both doors (CLI and
// MCP) call it from, so a check added to the verifier reaches create through here and is not added twice.
import type { TopologyPlan, VerificationStatus } from "../manifest/schema.js";
import { verifyInSandbox, type SandboxVerificationResult } from "../sandbox/sandbox.js";
import { detectScaffoldLanguage } from "./scaffold.js";
import { infrastructureOf, infrastructureStopOf, stopMessage } from "../recovery/infrastructure_stop.js";
import type { InfrastructureKind } from "../verify/outcome.js";
import { recordEvent } from "../manifest/events.js";
import { prefetchDependencyLookup } from "../security/dep_lookup.js";
import { searchCutDetail, securityNotesDetail } from "../verify/discovery_cut.js";
import { metricsDetail } from "../verify/metrics_detail.js";

export type PassedVerification = Extract<SandboxVerificationResult, { status: "pass" }>;

export type CreateVerification =
  | { ok: true; verification: PassedVerification }
  /**
   * Nothing was written. `infrastructure` is set only when the check could not run (a tool is missing, a timeout, no sandbox): that is
   * the machine, not the plan, and `reason` already says so.
   */
  | { ok: false; reason: string; infrastructure?: { kind: InfrastructureKind; actionHint?: string } };

/**
 * Verifies a planned component in a copy of the project. Writes nothing into `targetDir`, whatever the result.
 *
 * `language` is the language the caller already settled (the CLI's preflight, the MCP server's planning language). Without it the
 * language comes from the plan's file extensions and then from the project, as writeScaffold does, and an ambiguous project fails
 * closed instead of being guessed.
 */
export async function prefetchLookupForPlan(plan: TopologyPlan, targetDir: string): Promise<void> {
  // F1 (R10-Z, fixed in the merge): fills the dependency lookup cache that the synchronous gate reads. Off unless PURIX_DEP_LOOKUP is set; never throws.
  const lookup = await prefetchDependencyLookup(plan.files.map((f) => ({ path: f.path, new_content: f.starter_content })), targetDir);
  if (lookup) recordEvent("dependency_lookup", { component_id: plan.component_id, operation: "create", detail: { ...lookup } });
}

export function verifyNewComponent(plan: TopologyPlan, targetDir: string, language?: string): CreateVerification {
  let lang = language;
  if (lang === undefined) {
    try {
      lang = detectScaffoldLanguage(plan.files, plan.component_id, targetDir);
    } catch (err) {
      return { ok: false, reason: `Could not determine a language for "${plan.component_id}": ${err instanceof Error ? err.message : String(err)} Nothing was written.` };
    }
  }

  const verification = verifyInSandbox(
    plan.component_id,
    plan.files.map((f) => ({ path: f.path, new_content: f.starter_content })),
    targetDir,
    lang,
  );

  if (verification.status === "pass") return { ok: true, verification };

  // A check that could not run is not a failure of the plan, and is said so (same words as modify).
  const stop = infrastructureStopOf(verification);
  if (stop) return { ok: false, reason: stopMessage(stop), infrastructure: infrastructureOf(stop) };
  return { ok: false, reason: verification.reason };
}

/**
 * The stored status of a component that was just created. "pass" only when the run exercised every file it created with a test and
 * every file was in a language Purix can check. Anything less stays "pending", so the stored mark never says more than what ran.
 * (An edit stores "pass" and lists the gap in its verification event; a brand-new component has no earlier state to fall back on.)
 */
export function creationStatus(v: PassedVerification): VerificationStatus {
  const untested = v.notTested?.length ?? 0;
  const unchecked = v.notChecked?.length ?? 0;
  return untested === 0 && unchecked === 0 ? "pass" : "pending";
}

/**
 * Records the passing verification as the same `verification_pass` event modify records, so `purix check`, the evidence export and
 * the status views read a created component the same way as an edited one. Call it after the manifest row exists (the event store
 * is opened by the first write).
 */
export function recordCreateVerification(componentId: string, v: PassedVerification): void {
  recordEvent("verification_pass", {
    component_id: componentId,
    operation: "create",
    detail: {
      stage: "create_sandbox",
      isolation: v.isolation,
      ...(v.notTested ? { not_tested: v.notTested } : {}),
      ...searchCutDetail(v),
      ...securityNotesDetail(v),
      ...metricsDetail(v),
    },
  });
}
