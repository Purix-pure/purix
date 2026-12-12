// packages/core/src/entrypoints/change_set.ts
//
// Session L's entry point (master plan, round 4): validate a change set, apply its steps in order, verify the combined result once, decide
// once, and hand back a verified set with the grouped diff to approve and the list a landing step takes.
//
// This module NEVER lands anything. It writes no project file and no manifest row, and calls neither `commitVersionedChange`, `writeScaffold`
// nor `writeManifest`. Landing the set atomically, with one change-set id on every step event, is session M's work (S5.5). What this module
// hands over is exactly the inputs the existing landing code takes, one item per step:
//   modify -> `CommitVersionedChangeParams`, built the way `purix modify` builds it.
//   create -> the `TopologyPlan` that `writeScaffold` and `buildManifestEntry` take, and the status `creationStatus` gives it.
//   adopt  -> the `AdoptedPlan` that `buildAdoptedEntry` returned (the manifest row, the neighbour edges).
// `commitVersionedChange` itself only lands a modify or an ingest (it records those two kinds), so create and adopt keep the inputs their own
// landing code takes today rather than being forced through it.
//
// What each outcome looks like to the caller:
//   ok: false, stage "validate"  the set itself is wrong (S5.1); `problems` lists all of them. No model was called.
//   ok: false, stage "intake" | "produce" | "cheap_check"   a step could not be applied; `stepId` names it. Nothing was verified.
//   ok: false, stage "verify"    the combined result failed (or could not be checked); `guilty` names the step when one can be named.
//   ok: true                      `decision` says whether a person must approve (human_confirm) or the set may go on (auto_commit); with an
//                                 abort that no override lifted, `landing` is empty.
import { randomUUID } from "node:crypto";
import type { CommitVersionedChangeParams } from "../manifest/commit_and_cascade.js";
import type { ManifestEntry, TopologyPlan, VerificationStatus } from "../manifest/schema.js";
import type { AdoptedPlan } from "../manifest/adopt.js";
import { recordOverrideAudit } from "../security/override_audit.js";
import type { TrustGateDecision } from "../gates/trustgate.js";
import type { InjectionSighting } from "../llm/injection_policy.js";
import {
  validateChangeSet,
  loadChangeSetContext,
  type ChangeSetContext,
  type ChangeSetEstimate,
  type ChangeSetProblem,
} from "./change_set_steps.js";
import { applyChangeSetSteps, defaultApplyDeps, type ApplyDeps, type AppliedStep } from "./change_set_apply.js";
import { verifyChangeSetOnce, type GuiltyStep, type PassedVerification, type VerifyFn } from "./change_set_verify.js";
import { buildGroupedDiff, decideChangeSet, recordSetDecision, recordSetOverride, type ChangeSetDecision, type ConsumedOverride, type GroupedDiff } from "./change_set_decision.js";
import { verifyInSandbox } from "../sandbox/sandbox.js";
import { prefetchDependencyLookup } from "../security/dep_lookup.js";
import { recordEvent } from "../manifest/events.js";

export type ChangeSetLandingItem =
  | { kind: "modify"; stepId: string; params: CommitVersionedChangeParams }
  | { kind: "create"; stepId: string; plan: TopologyPlan; verificationStatus: VerificationStatus }
  | { kind: "adopt"; stepId: string; adopted: AdoptedPlan };

export interface RunChangeSetInput {
  /** The steps, as written (S5.1 validates them; the type is `unknown` because they may arrive as JSON). */
  steps: unknown;
  baseDir: string;
  source: "cli" | "mcp";
  /** Recorded as the provenance agent of every modify step. */
  sourceAgent?: string | null;
  /** One reason that covers the budget estimate and a trust abort for this set. Recorded once, only if a gate used it. */
  override?: {
    reason: string;
    /**
     * Which of the two gates this reason may lift. Absent: both (the old behaviour). A front door with one flag per gate passes the one the person
     * named, so a reason given for the cost estimate never also lifts a trust abort, and the other way round.
     */
    gates?: ("BudgetGate" | "TrustGate")[];
  };
  /** The front door's own hold (see decideChangeSet). */
  holdDecision?: (d: TrustGateDecision) => TrustGateDecision;
}

export interface VerifiedChangeSet {
  /** Names this set. A landing step puts it on the audit event and on every step event. */
  changeSetId: string;
  steps: AppliedStep[];
  decision: ChangeSetDecision;
  /** undefined when no file text changed, which is not a pass: `verificationSkipped` says why. */
  verification: PassedVerification | undefined;
  verificationSkipped?: string;
  /** Verifications the run made: 1, or 0 when there was nothing to verify. */
  verifyCalls: number;
  verifyMs: number;
  diff: GroupedDiff;
  landing: ChangeSetLandingItem[];
  estimate: ChangeSetEstimate;
  injectionSightings: InjectionSighting[];
  notes: string[];
  /** The id of the one override record, when a gate used the override. */
  overrideRecordId?: string;
}

export type RunChangeSetResult =
  | { ok: true; set: VerifiedChangeSet }
  | {
      ok: false;
      stage: "validate" | "intake" | "produce" | "cheap_check" | "verify";
      reason: string;
      problems?: ChangeSetProblem[];
      stepId?: string;
      guilty?: GuiltyStep;
      infrastructure?: boolean;
      verifyCalls: number;
      overrideRecordId?: string;
    };

export interface ChangeSetDeps extends ApplyDeps {
  context: ChangeSetContext;
  verify: VerifyFn;
  newId: () => string;
  recordDecision: typeof recordSetDecision;
  recordOverride: typeof recordOverrideAudit;
}

export async function runChangeSet(input: RunChangeSetInput, depsIn: Partial<ChangeSetDeps> = {}): Promise<RunChangeSetResult> {
  const deps: ChangeSetDeps = {
    ...defaultApplyDeps(),
    context: depsIn.context ?? loadChangeSetContext(input.baseDir),
    verify: verifyInSandbox,
    newId: () => `cs_${randomUUID()}`,
    recordDecision: recordSetDecision,
    recordOverride: recordOverrideAudit,
    ...depsIn,
  };
  const consumed: ConsumedOverride[] = [];
  let overrideRecordId: string | undefined;
  const reason = input.override?.reason;
  const covers = (gate: "BudgetGate" | "TrustGate"): boolean => input.override?.gates === undefined || input.override.gates.includes(gate);
  // The override is recorded once, at the end, whatever the outcome: a gate that was stepped over is on record even if a later step failed.
  const finish = <T extends RunChangeSetResult>(result: T): T => {
    if (reason !== undefined && consumed.length > 0) {
      overrideRecordId = recordSetOverride(reason, consumed, deps.recordOverride);
      if (result.ok) result.set.overrideRecordId = overrideRecordId;
      else if (overrideRecordId) result.overrideRecordId = overrideRecordId;
    }
    return result;
  };

  // S5.1: plain code, before any model call.
  const hasReason = reason !== undefined && reason.trim() !== "";
  const validation = validateChangeSet(input.steps, deps.context, { acceptOverBudget: hasReason && covers("BudgetGate") });
  if (!validation.ok) {
    return finish({ ok: false, stage: "validate", reason: validation.problems.map((p) => p.message).join("\n"), problems: validation.problems, verifyCalls: 0 });
  }
  if (validation.estimate.overBudget) {
    consumed.push({ gate: "BudgetGate", finding: `the set needs about $${validation.estimate.reservedUsd.toFixed(2)} of model-call reservations and $${(validation.estimate.remainingUsd ?? 0).toFixed(2)} was left` });
  }

  // S5.2: apply in order (in memory), then verify the combined result once.
  const applied = await applyChangeSetSteps(validation.steps, { baseDir: input.baseDir, source: input.source, sourceAgent: input.sourceAgent ?? null }, deps);
  if (!applied.ok) return finish({ ok: false, stage: applied.stage, reason: applied.reason, stepId: applied.stepId, verifyCalls: 0 });

  // F1 (R10-Z, fixed in the merge): the security gate is synchronous and reads the dependency lookup cache, so the lookup of what the set adds
  // runs here first, as it does for modify. Off unless PURIX_DEP_LOOKUP is set; never throws; a failed lookup reads "not checked".
  const lookupFiles = applied.steps.flatMap((s) => s.changes.map((c) => ({ path: c.path, new_content: c.after })));
  const lookup = lookupFiles.length > 0 ? await prefetchDependencyLookup(lookupFiles, input.baseDir) : undefined;
  if (lookup) recordEvent("dependency_lookup", { component_id: applied.steps[0]!.componentId, operation: "change_set", detail: { ...lookup } });
  const combined = verifyChangeSetOnce(applied.steps, input.baseDir, deps.verify);
  if (!combined.ok) {
    return finish({
      ok: false,
      stage: "verify",
      reason: combined.reason,
      ...(combined.guilty ? { guilty: combined.guilty, ...(combined.guilty.stepIds.length === 1 ? { stepId: combined.guilty.stepIds[0]! } : {}) } : {}),
      ...(combined.infrastructure ? { infrastructure: true } : {}),
      verifyCalls: combined.verifyCalls,
    });
  }
  const verification = combined.verification;

  // S5.3: one decision, one grouped diff, one override record.
  const changeSetId = deps.newId();
  let decision = decideChangeSet({
    steps: applied.steps,
    verification,
    baseDir: input.baseDir,
    injectionSightings: applied.injectionSightings,
    ...(input.holdDecision ? { holdDecision: input.holdDecision } : {}),
  });
  deps.recordDecision(decision, applied.steps, changeSetId, verification);
  if (decision.action === "abort" && hasReason && covers("TrustGate")) {
    // Same rule as `purix modify --override-trust`: the override turns an abort into a person's decision, never into an automatic commit.
    consumed.push({ gate: "TrustGate", finding: decision.reason });
    decision = { ...decision, action: "human_confirm", reason: `override accepted (recorded): ${decision.reason}` };
  }
  const diff = buildGroupedDiff(applied.steps, verification, decision, applied.injectionSightings);
  const landing = decision.action === "abort" ? [] : buildLanding(applied.steps, input, verification);

  const set: VerifiedChangeSet = {
    changeSetId,
    steps: applied.steps,
    decision,
    verification,
    ...(combined.skipped !== undefined ? { verificationSkipped: combined.skipped } : {}),
    verifyCalls: combined.verifyCalls,
    verifyMs: combined.verifyMs,
    diff,
    landing,
    estimate: validation.estimate,
    injectionSightings: applied.injectionSightings,
    notes: [...validation.notes, ...applied.notes],
  };
  return finish({ ok: true, set });
}

/** One landing item per step, in step order, built the way each operation's own front door builds its landing input today. */
export function buildLanding(steps: AppliedStep[], input: Pick<RunChangeSetInput, "baseDir" | "sourceAgent">, verification: PassedVerification | undefined): ChangeSetLandingItem[] {
  const items: ChangeSetLandingItem[] = [];
  for (const s of steps) {
    if (s.operation === "adopt") {
      items.push({ kind: "adopt", stepId: s.id, adopted: s.adopted! });
    } else if (s.operation === "create") {
      const own = new Set(s.changes.map((c) => c.path.replace(/\\/g, "/")));
      // The same rule `creationStatus` applies (create_verify.ts), limited to this component's own files: "pass" only when the run reached
      // every file it creates with a test and every one is in a language Purix can check. It takes a whole-verification type with a field
      // a set does not carry, so the rule is written out here rather than the type bent.
      const untested = (verification?.notTested ?? []).filter((p) => own.has(p.replace(/\\/g, "/"))).length;
      const unchecked = (verification?.notChecked ?? []).filter((p) => own.has(p.replace(/\\/g, "/"))).length;
      items.push({ kind: "create", stepId: s.id, plan: s.plan!, verificationStatus: verification && untested === 0 && unchecked === 0 ? "pass" : "pending" });
    } else {
      if (s.changes.length === 0) continue; // a modify that changed nothing lands nothing
      const entry = s.entry as ManifestEntry;
      items.push({
        kind: "modify",
        stepId: s.id,
        params: {
          componentId: s.componentId,
          entry,
          beforeSnapshot: s.originalFiles!,
          finalFiles: s.finalFiles!,
          operation: s.verdict!.operation,
          patchRef: `v${entry.current_version + 1}-${s.verdict!.operation}`,
          contractChanged: s.verdict!.contractChanging,
          provenance: { source_type: "instruction", source_agent: input.sourceAgent ?? null },
          targetDir: input.baseDir,
          reRunCommandHint: `"purix change"`,
        },
      });
    }
  }
  return items;
}
