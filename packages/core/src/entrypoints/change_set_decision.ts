// packages/core/src/entrypoints/change_set_decision.ts
//
// S5.3 (master plan, round 4, session L): one trust decision for the whole set, one grouped diff to approve, one override record.
//
// The decision. Every step is judged by the rules its own operation has today, and the set takes the strictest answer (abort, then
// human_confirm, then auto_commit). A modify step goes through `evaluateTrustGate` exactly as `purix modify` does, with its own confidence,
// its own test-integrity result and its own coverage fact. A create step and an adopt step are never auto-committed: `purix create` and
// `purix adopt` both always ask a person today, so a set holding one asks too. The deterministic floor (paths that always need a person) is
// applied once, on every path the set touches, after the strictest-wins step, and an injection tripwire hit holds the set the same way it
// holds a single change. Nothing here can lower a decision: the floor and the hold only raise one.
//
// The coverage fact is the set's (one verification ran, so one figure exists), given to every modify step. A per-step share would need the
// per-line report split by step, which the combined run does not produce, and inventing it would be a guess.
//
// The grouped diff. One text, every step's diff in full under its own header, then the set-level brief and protection summary. It shows what
// was and was not tested and what could not be checked, from the verification's own fields; a fact that was not recorded says so.
//
// The override. One reason covers every gate of the set that asked for one (the budget estimate before work starts, a trust abort), and is
// recorded once, naming each gate it covered, by `recordSetOverride`. The security gate keeps its own existing override and its own record:
// that gate runs inside the verification and consumes the armed reason itself, so folding it in here would record it twice.
import { recordOverrideAudit } from "../security/override_audit.js";
import { recordGovernanceEvent } from "../security/audit_events.js";
import {
  checkDeterministicOverrideFloor,
  loadDofPatterns,
  hasTestCoverage,
  type DofCheckResult,
  type TrustGateAction,
  type TrustGateDecision,
} from "../gates/trustgate.js";
import { applyTrustWaivers } from "../gates/trust_waivers.js";
import { chainWaiverUseAudit, type WaiverUseAudit, type WaiverUseRecord } from "../gates/security_waivers.js";
import { holdUnlessAutoCommitOn, projectWaivers, waiveSecurityAdvisories, waiverLines, type AdvisoryLike } from "../gates/waiver_wiring.js";
import type { LoadedWaivers, Waiver } from "../gates/waivers.js";
import { holdForInjection, onlySeen, type InjectionSighting } from "../llm/injection_policy.js";
import { formatChangeSetDiff } from "../cli-io/diff_format.js";
import { buildReviewBrief, formatReviewBrief } from "../cli-io/review_brief.js";
import { checkDiffBudget } from "../verify/change_review.js";
import { buildProtectionSummary, formatProtectionSummary, type ProtectionSummary } from "./protection_summary.js";
import type { AppliedStep } from "./change_set_apply.js";
import type { PassedVerification } from "./change_set_verify.js";

export interface StepDecision {
  stepId: string;
  operation: AppliedStep["operation"];
  action: TrustGateAction;
  reason: string;
}

export interface ChangeSetDecision {
  action: TrustGateAction;
  reason: string;
  perStep: StepDecision[];
  /** The steps whose answer set the set's answer (all those tied at the strictest). */
  decidedBy: string[];
  floor: DofCheckResult;
  /** True when the tripwire fired, whatever else decided. */
  injectionHeld: boolean;
  /** R8-X (S6.10): the waivers that decided this outcome, per step. Absent unless the whole set auto-commits because of them. */
  waived?: { stepId: string; rule: string; waiver: Waiver }[];
  /** R8-X (S6.10): security notes of the verification that a waiver covered, each recorded once when the set was decided. */
  securityWaived?: { advisory: AdvisoryLike; waiver: Waiver }[];
}

const RANK: Record<TrustGateAction, number> = { auto_commit: 0, human_confirm: 1, abort: 2 };

const ALWAYS_ASKS: Record<"create" | "adopt", string> = {
  create: "creating a component always needs a person's approval (as `purix create` does)",
  adopt: "bringing a file under governance always needs a person's approval (as `purix adopt` does)",
};

export interface DecideInput {
  steps: AppliedStep[];
  /** undefined when nothing was verified (ownership only). */
  verification: PassedVerification | undefined;
  baseDir: string;
  injectionSightings: InjectionSighting[];
  /** The front door's own hold, if it has one (the same hook the single-component path takes). Runs last and may only raise. */
  holdDecision?: (d: TrustGateDecision) => TrustGateDecision;
  /** Waivers of the real project. Default: read from `baseDir`. Pass an empty set to decide without any. */
  waivers?: LoadedWaivers;
  /** Where a waiver use is recorded. Default: the audit chain. */
  waiverAudit?: WaiverUseAudit;
  /** Internal: decide again without trust waivers (a waiver that did not decide the outcome). Security notes keep theirs. */
  noTrustWaivers?: boolean;
}

const stepPaths = (s: AppliedStep): string[] => [...new Set([...(s.entry ? s.entry.files : s.plan ? s.plan.files.map((f) => f.path) : s.adopted ? s.adopted.entry.files : []), ...s.changes.map((c) => c.path)])];
const NO_WAIVERS: LoadedWaivers = { state: "absent", active: [], expired: [], problems: [] };

export function decideChangeSet(input: DecideInput): ChangeSetDecision {
  const { steps, verification, baseDir } = input;
  const coverage = verification?.changedCoverage?.ratio;
  // R8-X (S6.10): each modify step goes through the audited waivers (which apply the floor to the step's own paths). A use is held back
  // until the set's final answer is known: it is recorded only if the set commits because of it, and then the set is decided again
  // without any waiver, so a waiver that changed nothing is neither shown nor recorded.
  const allWaivers = input.waivers ?? projectWaivers(baseDir);
  const loaded = input.noTrustWaivers ? NO_WAIVERS : allWaivers;
  const buffered: WaiverUseRecord[] = [];
  const used: { stepId: string; rule: string; waiver: Waiver }[] = [];
  const stepFloors: DofCheckResult[] = [];
  const perStep: StepDecision[] = steps.map((s) => {
    if (s.operation !== "modify") {
      return { stepId: s.id, operation: s.operation, action: "human_confirm", reason: ALWAYS_ASKS[s.operation] };
    }
    const r = applyTrustWaivers({
      confidence: s.verdict!.confidence,
      contractChanging: s.verdict!.contractChanging,
      hasCoverage: hasTestCoverage(s.changes.map((c) => ({ path: c.path })), baseDir),
      testIntegrity: { flagged: s.testIntegrity.flagged, reason: s.testIntegrity.findings.map((f) => `${f.path}: ${f.reason}`).join("; ") },
      injectionSuspected: s.verdict!.injectionSuspected,
      ...(verification ? { isolation: verification.isolation } : {}),
      ...(coverage !== undefined ? { changedLineCoverage: coverage } : {}),
    }, stepPaths(s), loaded, { baseDir, audit: { record: (rec) => { buffered.push(rec); } } });
    stepFloors.push(r.floor);
    for (const u of r.waived) used.push({ stepId: s.id, ...u });
    const d = r.decision;
    return { stepId: s.id, operation: s.operation, action: d.action, reason: d.reason };
  });

  const top = Math.max(...perStep.map((p) => RANK[p.action]));
  const decidedBy = perStep.filter((p) => RANK[p.action] === top);
  const lead = decidedBy[0]!;
  let decision: TrustGateDecision = {
    action: lead.action,
    reason: decidedBy.length === 1 ? `step "${lead.stepId}": ${lead.reason}` : `${decidedBy.length} steps (${decidedBy.map((d) => `"${d.stepId}"`).join(", ")}); first: ${lead.reason}`,
  };

  const seen = onlySeen(input.injectionSightings);
  decision = holdForInjection(decision, seen);

  // The floor was applied to each modify step's own paths above. Create and adopt steps always ask. The record still carries one floor
  // answer for every path the set touches, so it is read here for the record only: it decides nothing.
  const paths = [...new Set(steps.flatMap(stepPaths))];
  const floor = stepFloors.find((f) => f.hit) ?? checkDeterministicOverrideFloor(paths, loadDofPatterns(baseDir));
  if (input.holdDecision) {
    const held = input.holdDecision(decision);
    if (RANK[held.action] >= RANK[decision.action]) decision = held; // a hold may raise a decision, never lower it
  }
  if (used.length > 0) {
    if (decision.action !== "auto_commit") return decideChangeSet({ ...input, waivers: allWaivers, noTrustWaivers: true });
    try {
      for (const rec of buffered) (input.waiverAudit ?? chainWaiverUseAudit).record(rec);
    } catch {
      return decideChangeSet({ ...input, waivers: allWaivers, noTrustWaivers: true });
    }
  }
  decision = holdUnlessAutoCommitOn(decision, baseDir);
  const sec = waiveSecurityAdvisories((verification as { securityAdvisories?: { path: string; line: number; category: string; message: string }[] } | undefined)?.securityAdvisories, allWaivers, input.waiverAudit);
  return { action: decision.action, reason: decision.reason, perStep, decidedBy: decidedBy.map((d) => d.stepId), floor, injectionHeld: seen.length > 0, ...(used.length > 0 ? { waived: used } : {}), ...(sec.waived.length > 0 ? { securityWaived: sec.waived.map((x) => ({ advisory: x.advisory, waiver: x.waiver })) } : {}) };
}

/** One audit-chain record for the set's decision, in the shape `recordTrustGateDecision` writes, with the per-step answers added. Never throws. */
export function recordSetDecision(
  decision: ChangeSetDecision,
  steps: AppliedStep[],
  changeSetId: string,
  verification: PassedVerification | undefined,
  append?: (payload: object) => unknown,
): boolean {
  const modify = steps.filter((s) => s.verdict);
  const lowest = modify.length > 0 ? Math.min(...modify.map((s) => s.verdict!.confidence)) : null;
  return recordGovernanceEvent(
    "gate_decision",
    {
      gate: "TrustGate",
      action: decision.action,
      reason: decision.reason,
      source: "change_set",
      change_set_id: changeSetId,
      component_ids: steps.map((s) => s.componentId),
      files: [...new Set(steps.flatMap((s) => s.changes.map((c) => c.path)))].slice(0, 200),
      floor: decision.floor,
      steps: decision.perStep,
      inputs: {
        // The lowest confidence among modify steps; null when the set has none (create and adopt carry no model confidence).
        confidence: lowest,
        contract_changing: modify.some((s) => s.verdict!.contractChanging),
        has_coverage: modify.length > 0 ? modify.every((s) => hasTestCoverage(s.changes.map((c) => ({ path: c.path })))) : null,
        test_integrity_flagged: steps.some((s) => s.testIntegrity.flagged),
        injection_suspected: modify.some((s) => s.verdict!.injectionSuspected),
        isolation: verification?.isolation ?? null,
        changed_line_coverage: verification?.changedCoverage?.ratio ?? null,
        test_baseline: null,
      },
    },
    append ? { append } : {},
  );
}

/** A gate of the set an override reason was used for, and what it would have stopped. */
export interface ConsumedOverride {
  gate: "BudgetGate" | "TrustGate";
  finding: string;
}

/**
 * The one override record of a set: a single reason, naming each gate it covered. Returns the record's id, or undefined when no gate used
 * the override (nothing is recorded for an override nobody needed). Throws when the reason is empty, as `recordOverrideAudit` does: an
 * override without a reason is never honoured, so the caller must not have used it.
 */
export function recordSetOverride(reason: string, consumed: ConsumedOverride[], record: typeof recordOverrideAudit = recordOverrideAudit): string | undefined {
  if (consumed.length === 0) return undefined;
  const entry = record("ChangeSet", reason, consumed.map((c) => `${c.gate}: ${c.finding}`).join(" | "));
  return entry.id;
}

export interface GroupedDiff {
  /** The text a person approves: header, every step's diff in full, then the set's brief and protection summary. */
  text: string;
  brief: string[];
  protection: ProtectionSummary;
  /** The one size note for the whole set (the per-step size notes are left out of each step). */
  setReviewLines: string[];
}

export function buildGroupedDiff(steps: AppliedStep[], verification: PassedVerification | undefined, decision: ChangeSetDecision, sightings: InjectionSighting[]): GroupedDiff {
  const files = steps.flatMap((s) => s.changes.map((c) => ({ path: c.path, before: c.before, after: c.after })));
  const findings = steps.flatMap((s) => s.reviewFindings);
  const sizeNotes = checkDiffBudget(files).map((f) => `[${f.rule}] ${f.message}`);
  const notTested = verification ? verification.notTested ?? [] : undefined;
  const brief = formatReviewBrief(buildReviewBrief({ files, notTested, findings }));
  const protection = buildProtectionSummary({
    verificationPassed: verification !== undefined,
    ...(verification?.isolation !== undefined ? { isolation: verification.isolation } : {}),
    changedPaths: files.map((f) => f.path),
    ...(notTested ? { noTest: notTested } : {}),
    ...(verification?.notChecked ? { unsupported: verification.notChecked } : {}),
    ...(verification?.excludedForSafety ? { excludedForSafety: verification.excludedForSafety } : {}),
    ...(verification?.securityNotRead ? { securityNotRead: verification.securityNotRead } : {}),
    ...(verification?.changedCoverage?.ratio !== undefined ? { changedLineCoverage: verification.changedCoverage.ratio } : {}),
    testIntegrityFlagged: steps.some((s) => s.testIntegrity.flagged),
    ...(verification?.coverageDecision?.wouldHaveBlocked && verification.coverageDecision.message ? { coverageAccepted: verification.coverageDecision.message } : {}),
    ...(decision.securityWaived || decision.waived ? { waivedNotes: waiverLines(decision.securityWaived ?? [], decision.waived ?? []) } : {}),
  });

  const out: string[] = [];
  out.push(`Change set: ${steps.length} step${steps.length === 1 ? "" : "s"}. One approval covers all of them.`);
  out.push(`Decision: ${decision.action} — ${decision.reason}`);
  const seen = onlySeen(sightings);
  if (seen.length > 0) out.push(`Instruction-like text was found: ${seen.map((s) => `${s.where}: ${s.hits.slice(0, 3).map((h) => `"${h}"`).join("; ")}`).join(" | ")}. This is a tripwire and can be a false alarm.`);
  out.push("");
  steps.forEach((s, i) => {
    const d = decision.perStep.find((p) => p.stepId === s.id)!;
    out.push(`── Step ${i + 1} of ${steps.length}: ${s.operation} "${s.componentId}" (id ${s.id}) — ${d.action}`);
    if (s.instruction) out.push(`   Asked: ${s.instruction}`);
    if (s.interpretedAs && s.interpretedAs !== s.instruction) out.push(`   Understood as: ${s.interpretedAs}`);
    for (const a of s.assumptions ?? []) out.push(`   Assumed: ${a}`);
    for (const n of s.notes) out.push(`   Note: ${n}`);
    if (s.changes.length > 0) {
      out.push(formatChangeSetDiff(s.changes.map((c) => ({ path: c.path, before: c.before, after: c.after }))));
      const own = new Set(s.changes.map((c) => c.path.replace(/\\/g, "/")));
      const untested = (verification?.notTested ?? []).filter((p) => own.has(p.replace(/\\/g, "/")));
      if (verification === undefined) out.push("   Tested: not recorded");
      else out.push(untested.length > 0 ? `   Had no test: ${untested.join(", ")}` : `   Every changed file here was reached by a test.`);
    } else if (s.operation === "adopt") {
      out.push(`   No file text changes: ${s.adopted!.entry.files.join(", ")} will be registered as "${s.componentId}".`);
    } else {
      out.push("   No file text changes.");
    }
    for (const l of s.reviewLines) out.push(l);
    out.push("");
  });
  out.push("── Whole set");
  out.push(...brief);
  if (sizeNotes.length > 0) out.push(...sizeNotes.map((n) => `  ${n}`));
  out.push(...formatProtectionSummary(protection));
  return { text: out.join("\n"), brief, protection, setReviewLines: sizeNotes };
}
