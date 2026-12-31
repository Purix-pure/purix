// packages/core/src/entrypoints/modify_pipeline.ts
//
// S1.1 (master plan, round 2): the part of a modify that both front doors ran as near-copies, in one place. It starts after the
// instruction has been restated (prepareModifyIntent) and ends at the TrustGate decision:
//   classify + compile -> verify in a sandbox copy (or escalate) -> test-integrity check -> review notes -> coverage check ->
//   TrustGate, escalation rule, optional hold, Deterministic Override Floor -> decision logged.
// What stays in each door, because the two doors really do differ and the plan's "pure move" does not hold here:
//   - how a person is asked: the CLI asks in the terminal and applies in the same run; MCP files a request, a person runs
//     `purix approve`, and a repeat call applies the stored result;
//   - what is printed (the CLI streams lines through the hooks below; MCP returns one text);
//   - the checks that come before this function (drift, idempotency, injection scans) and the writing after it.
// No new behaviour: every event detail and every argument each door passed before is passed here the same way. Where the two doors
// differed, the difference is an input (`events`, `verify`, `holdDecision`), not a new rule. Those differences are listed in
// docs/internal/history/HANDOFF-2026-11-27-R2-A.md as parity gaps for a later, deliberate change.
import { classifyAndCompile } from "../recovery/classify_and_compile.js";
import { resolveVerification } from "../recovery/resolve_verification.js";
import { runEscalation } from "../recovery/escalate.js";
import { recordAnchorOutcome } from "../verify/anchor_events.js";
import { partialLinePathsFor } from "../verify/partial_line_record.js";
import { runChangeReview } from "../verify/change_review.js";
import { compareIntentToFiles, formatIntentScope, holdForUnexplainedFiles, surpriseStopEnabled } from "../verify/intent_scope.js";
import { createConfigStore } from "../state/config.js";
import { buildReviewBrief, formatReviewBrief } from "../cli-io/review_brief.js";
import { recordEvent } from "../manifest/events.js";
import { resolveLanguage, getLanguageProvider } from "../language/registry.js";
import { hasTestCoverage, recordTrustGateDecision, type TrustGateDecision } from "../gates/trustgate.js";
import { exportSurfaceChanged } from "../verify/surface_changed.js";
import { decideTrust, projectWaivers, waiveSecurityAdvisories, waiverLines } from "../gates/waiver_wiring.js";
import type { DofCheckResult } from "../gates/trustgate.js";
import { buildProtectionSummary, type ProtectionSummary } from "./protection_summary.js";
import { round3Facts } from "./review_stage.js";
import type { ManifestEntry } from "../manifest/schema.js";
import type { RefinedIntent } from "../llm/classify.js";

type FileIn = { path: string; content: string };
type FileOut = { path: string; new_content: string };
type Classified = Awaited<ReturnType<typeof classifyAndCompile>>;
type Resolved = Awaited<ReturnType<typeof resolveVerification>>;
type ResolvedOk = Extract<Resolved, { finalFiles: unknown }>;
type ResolvedFailure = Exclude<Resolved, ResolvedOk>;
type Escalated = Awaited<ReturnType<typeof runEscalation>>;
/** The passing verification a run ended with, as the verifier reported it. */
export type PassedVerificationResult = Extract<ResolvedOk["verification"], { status: "pass" }>;

export interface TestIntegrityOutcome {
  flagged: boolean;
  findings: { path: string; reason: string }[];
}

/** What a passing verification said about the run. All undefined when no verification passed (the run was never checked that way). */
export interface VerificationFacts {
  isolation?: string;
  /** F06-04: share of changed lines a passing run ran. Goes to the decision log; it never decides. */
  coverageRatio?: number;
  notTested?: string[];
  testSearchCut?: boolean;
  testSearchCutFiles?: string[];
  excludedForSafety?: string[];
  securityNotes?: { advisories?: { path: string; line: number; category: string }[]; notRead?: { path: string; reason: string }[] };
  notChecked?: string[];
  /** Anchors written by repair or escalation during the run that started or ended inside a line. */
  runPartialLinePaths?: string[];
}

/** Calls a door can hang on the run. Every one is optional; the CLI uses them to print as it goes, MCP uses none. */
export interface ModifyPipelineHooks {
  /** After classify + compile, once the "classification" event is recorded. */
  onClassified?(c: Classified): void;
  /** After the anchor outcome is recorded: the compile-time partial-line paths. */
  onCompiled?(info: { compiled: Classified["compiled"]; partialLinePaths: string[] | undefined }): void;
  /** The compiler had no transform; escalation is about to run. */
  onNoTransform?(reason: string): void;
  /** Verification (or escalation) finished with usable files. `verification` is the passing result, or undefined when none passed. */
  onVerified?(info: { verification: PassedVerificationResult | undefined; runPartialLinePaths: string[] | undefined; fromEscalation: boolean }): void;
  /** The test-integrity check flagged something (the event is already recorded). */
  onTestIntegrityFlag?(outcome: TestIntegrityOutcome): void;
  /** The report-only review notes (only called when there are some). */
  onReview?(lines: string[]): void;
}

export interface ModifyPipelineInput {
  componentId: string;
  entry: ManifestEntry;
  baseDir: string;
  /** The files as they are on disk now. */
  originalFiles: FileIn[];
  /** The instruction after prepareModifyIntent restated it: what the classifier and escalation are given. */
  refined: RefinedIntent;
  /** The developer's own words, for the one place a door passes them to verification (MCP). */
  rawInstruction: string;
  source: "cli" | "mcp";
  /** The `stage` label verification records, and the instruction it hands to escalation. CLI: "direct_patch" + refined; MCP: "mcp_modify" + raw. */
  verify: { stageLabel: string; escalationInstruction: string };
  /** Extra keys added to every event the engine records for this door (MCP: source, agent_id). */
  eventExtra?: Record<string, unknown>;
  /**
   * Parity gap 2 (round 3): the "classification" event's detail is now the same for both doors (confidence, contract_changing,
   * suspicious_injected_instruction, interpreted_as, assumptions, plus `eventExtra`). A door that passes this overrides it; neither does.
   */
  classificationDetail?(verdict: Classified["verdict"]): Record<string, unknown>;
  /** Parity gap 1 (round 3): idiom findings are recorded for both doors. Kept so older callers compile; `false` is the only value that does anything. */
  recordIdiomEvent?: boolean;
  /** MCP: instruction or file text looked like an injection attempt; the decision is raised, never lowered. */
  injectionSeen?: boolean;
  /** Applied after the TrustGate and the escalation rule, before the floor. MCP: holdForInjection. */
  holdDecision?(decision: TrustGateDecision): TrustGateDecision;
  /** The `source` the decision is logged under. CLI: "instruction". MCP: "mcp". */
  decisionSource: string;
}

export interface ModifyPipelineOk {
  ok: true;
  classified: Classified;
  finalFiles: FileOut[];
  /** Files whose content differs from what was on disk, or that are new. */
  changedFiles: FileOut[];
  fromEscalation: boolean;
  facts: VerificationFacts;
  /** The passing verification itself, for callers that need more than the facts (idiom findings). */
  verification: PassedVerificationResult | undefined;
  testIntegrity: TestIntegrityOutcome;
  reviewLines: string[];
  /** S4.9 (round 3): the review brief for the top of the diff, from facts held here. No model. */
  briefLines: string[];
  hasCoverage: boolean;
  /** S2.2: what was checked and what was not, built once here from the facts above and shown by both doors. */
  protection: ProtectionSummary;
  decision: TrustGateDecision;
  floor: DofCheckResult;
  /** F04-04 / C3: paths whose replaced text was only part of a line, from the compile and from repair or escalation. */
  partialLinePaths: string[] | undefined;
  /** Compile-time partial-line paths alone (what the CLI printed before the diff). */
  compilePartialLinePaths: string[] | undefined;
}

export interface ModifyPipelineStop {
  ok: false;
  stage: "escalation" | "verification";
  classified: Classified;
  /** The failure exactly as escalation or verification returned it (reason, infrastructure). */
  failure: Pick<Escalated, "reason" | "infrastructure"> | ResolvedFailure;
}

/**
 * Parity gap 3 (round 3): the run ended without a usable result. The inner steps already record their own attempts (each carries a
 * `stage` such as "self_heal" or the door's label); this is the one event that says the whole run stopped, with the door's stage label
 * and identity. MCP recorded it before and the CLI did not; it is recorded here for both. `final: true` tells the two kinds apart.
 */
/** The project's `scope_stop_on_surprise` setting (S2.11). Unreadable or absent means off. */
function readScopeStopSetting(baseDir: string): unknown {
  try {
    return createConfigStore(baseDir).get("scope_stop_on_surprise");
  } catch {
    return undefined;
  }
}

function recordFinalStop(componentId: string, operation: string, stage: string, reason: string, extra: Record<string, unknown>): void {
  recordEvent("verification_failure", { component_id: componentId, operation, detail: { stage, reason, final: true, ...extra } });
}

export async function runModifyPipeline(input: ModifyPipelineInput, hooks: ModifyPipelineHooks = {}): Promise<ModifyPipelineOk | ModifyPipelineStop> {
  const { componentId, entry, baseDir, originalFiles, refined, source, eventExtra = {} } = input;
  const extra = eventExtra;
  const modelFiles = originalFiles.map((f) => ({ path: f.path, content: f.content }));

  // AI-11: classify and compile together; a first edit that does not apply gets one cheap re-ask before escalation.
  const classified = await classifyAndCompile(componentId, refined.explicit_instruction, modelFiles);
  const { verdict, compiled } = classified;
  const classificationDetail = input.classificationDetail
    ? input.classificationDetail(verdict)
    : {
        confidence: verdict.confidence,
        contract_changing: verdict.contract_changing,
        suspicious_injected_instruction: verdict.suspicious_injected_instruction,
        ...extra,
        interpreted_as: refined.explicit_instruction,
        assumptions: refined.assumptions,
      };
  recordEvent("classification", { component_id: componentId, operation: verdict.operation, detail: classificationDetail });
  hooks.onClassified?.(classified);

  // Node 4: Patch Compiler. `compiled.ok` means a deterministic transform exists; otherwise escalation.
  recordAnchorOutcome(entry.component_id, compiled);
  const compilePartialLinePaths = partialLinePathsFor(compiled, false);
  hooks.onCompiled?.({ compiled, partialLinePaths: compilePartialLinePaths });

  let finalFiles: FileOut[];
  let fromEscalation: boolean;
  let verification: PassedVerificationResult | undefined;
  let runPartialLinePaths: string[] | undefined;

  if (!compiled.ok) {
    const compileReason = compiled.reason;
    hooks.onNoTransform?.(compileReason);
    const esc = await runEscalation(componentId, verdict.operation, refined.explicit_instruction, originalFiles, compileReason, baseDir);
    if (!esc.ok) {
      recordFinalStop(componentId, verdict.operation, input.verify.stageLabel, esc.reason ?? "escalation failed", extra);
      return { ok: false, stage: "escalation", classified, failure: esc };
    }
    finalFiles = esc.files!.map((f) => ({ path: f.path, new_content: f.new_content }));
    fromEscalation = true;
    runPartialLinePaths = esc.partialLinePaths;
    verification = esc.verification?.status === "pass" ? (esc.verification as PassedVerificationResult) : undefined;
  } else {
    const candidateFiles = originalFiles.map((f) => {
      const changed = compiled.files.find((c) => c.path === f.path);
      return { path: f.path, new_content: changed ? changed.new_content : f.content };
    });
    const resolved = await resolveVerification(componentId, verdict.operation, originalFiles, candidateFiles, input.verify.stageLabel, input.verify.escalationInstruction, baseDir);
    if (!("finalFiles" in resolved)) {
      recordFinalStop(componentId, verdict.operation, input.verify.stageLabel, resolved.reason ?? "verification failed", extra);
      return { ok: false, stage: "verification", classified, failure: resolved };
    }
    finalFiles = resolved.finalFiles;
    fromEscalation = resolved.fromEscalation;
    runPartialLinePaths = resolved.partialLinePaths;
    verification = resolved.verification.status === "pass" ? (resolved.verification as PassedVerificationResult) : undefined;
    if (verification && input.recordIdiomEvent !== false) {
      recordEvent("idiom_findings", { component_id: componentId, operation: verdict.operation, detail: { count: verification.idiomFindings.length } });
    }
  }
  hooks.onVerified?.({ verification, runPartialLinePaths, fromEscalation });

  // R8-X (S6.10): waivers come from the REAL project (baseDir), never from the verified copy. A waived security note is shown as waived.
  const waivers = projectWaivers(baseDir);
  const secWaiver = waiveSecurityAdvisories(verification?.securityAdvisories, waivers);
  const facts: VerificationFacts = verification
    ? {
        isolation: verification.isolation,
        coverageRatio: verification.changedCoverage?.ratio,
        notTested: verification.notTested,
        testSearchCut: verification.testSearchCut,
        testSearchCutFiles: verification.testSearchCutFiles,
        excludedForSafety: verification.excludedForSafety,
        securityNotes: { advisories: secWaiver.open.length > 0 ? secWaiver.open : undefined, notRead: verification.securityNotRead },
        notChecked: verification.notChecked,
        runPartialLinePaths,
      }
    : { runPartialLinePaths };

  // Node 3c: Test-Integrity Check (§6.4). Deterministic; runs before the TrustGate.
  const changedFiles = finalFiles.filter((f) => {
    const orig = originalFiles.find((o) => o.path === f.path);
    return orig ? orig.content !== f.new_content : true;
  });
  const lang = resolveLanguage(componentId, baseDir);
  const provider = getLanguageProvider(lang);
  const checker = await provider?.getTestIntegrityChecker?.();
  const testFilesBefore = originalFiles.filter((f) => checker?.isTestFile(f.path) ?? f.path.includes(".test."));
  const testFilesAfter = finalFiles.filter((f) => checker?.isTestFile(f.path) ?? f.path.includes(".test.")).map((f) => ({ path: f.path, content: f.new_content }));
  const testIntegrity: TestIntegrityOutcome = checker
    ? checker.check(testFilesBefore, testFilesAfter)
    : { flagged: true, findings: [{ path: "unknown", reason: `no test integrity checker registered for language ${lang} — failing closed` }] };
  if (testIntegrity.flagged) {
    recordEvent("test_integrity_flag", { component_id: componentId, operation: verdict.operation, detail: { findings: testIntegrity.findings, ...extra } });
    hooks.onTestIntegrityFlag?.(testIntegrity);
  }

  // Review checks (S2.6, S2.10, S2.11): report-only, they do not change the decision below.
  const reviewResult = runChangeReview({ componentId, operation: verdict.operation, source, baseDir, componentFiles: entry.files, originalFiles, finalFiles });
  const reviewLines = reviewResult.lines;
  // S2.11 remainder (round 3): the touched files against the request, by word match. A note, never a block (the stop below is off by default).
  const before = new Map(originalFiles.map((f) => [f.path.replace(/\\/g, "/"), f.content]));
  // The model's answer can be raised here, never lowered: a changed export is a contract change whatever the model said.
  if (!verdict.contract_changing && exportSurfaceChanged(before, finalFiles)) verdict.contract_changing = true;
  const intentScope = compareIntentToFiles({
    intent: `${input.rawInstruction}\n${refined.explicit_instruction}`,
    files: finalFiles.map((f) => ({ path: f.path, before: before.get(f.path.replace(/\\/g, "/")) ?? null, after: f.new_content })),
    componentFiles: entry.files,
  });
  reviewLines.push(...formatIntentScope(intentScope));
  if (reviewLines.length > 0) hooks.onReview?.(reviewLines);

  const hasCoverage = hasTestCoverage(changedFiles, baseDir);
  if (!hasCoverage) {
    recordEvent("coverage_gate_flag", { component_id: componentId, operation: verdict.operation, detail: { changed_files: changedFiles.map((f) => f.path), ...extra } });
  }
  recordEvent("gate_evaluation", { component_id: componentId, operation: verdict.operation, detail: { path: "instruction", ...extra } });

  // TrustGate (§6.2): three independent gates feeding one decision.
  const trustInput = {
    confidence: verdict.confidence,
    contractChanging: verdict.contract_changing,
    injectionSuspected: verdict.suspicious_injected_instruction || input.injectionSeen === true,
    isolation: facts.isolation,
    ...(facts.coverageRatio !== undefined ? { changedLineCoverage: facts.coverageRatio } : {}),
    hasCoverage,
    testIntegrity: { flagged: testIntegrity.flagged, reason: testIntegrity.findings.map((f) => `${f.path}: ${f.reason}`).join("; ") || undefined },
  };
  // R8-X (S6.10): the audited waivers and the deterministic floor are part of `decideTrust`, so the floor is not called again here.
  // The holds (escalation-authored fix, the door's own hold, files the request did not explain) run after the waivers and only raise.
  const trust = decideTrust(trustInput, entry.files, baseDir, {
    loaded: waivers,
    hold: (d) => {
      let held = d;
      // An escalation-authored fix never auto-commits: the original confidence described the classifier's edits, not what escalation produced.
      if (fromEscalation && held.action === "auto_commit") {
        held = { action: "human_confirm", reason: `escalation-authored fix always requires confirmation, regardless of the original classifier confidence` };
      }
      if (input.holdDecision) held = input.holdDecision(held);
      return holdForUnexplainedFiles(held, intentScope.unexplained, surpriseStopEnabled(readScopeStopSetting(baseDir)));
    },
  });
  const decision = trust.decision;
  const floored = { decision, floor: trust.floor };
  recordTrustGateDecision(trustInput, decision, { source: input.decisionSource, componentIds: [componentId], files: entry.files, floor: floored.floor });

  return {
    ok: true,
    classified,
    finalFiles,
    changedFiles,
    fromEscalation,
    facts,
    verification,
    testIntegrity,
    reviewLines,
    briefLines: formatReviewBrief(buildReviewBrief({
      files: finalFiles.map((f) => ({ path: f.path, before: before.get(f.path.replace(/\\/g, "/")) ?? null, after: f.new_content })),
      notTested: facts.notTested ?? (verification !== undefined ? [] : undefined),
      findings: reviewResult.result.findings,
    })),
    hasCoverage,
    protection: buildProtectionSummary({
      verificationPassed: verification !== undefined,
      isolation: facts.isolation,
      changedPaths: changedFiles.map((f) => f.path),
      noTest: facts.notTested,
      unsupported: facts.notChecked,
      excludedForSafety: facts.excludedForSafety,
      securityNotRead: facts.securityNotes?.notRead,
      changedLineCoverage: facts.coverageRatio,
      testIntegrityFlagged: testIntegrity.flagged,
      waivedNotes: waiverLines(secWaiver.waived.map((x) => ({ advisory: x.advisory, waiver: x.waiver })), trust.waived),
      // Session K, round 4: round 3's checks, from this run's verification and review.
      ...round3Facts({ baseDir, componentId, verification, review: reviewResult.result, files: changedFiles.map((f) => { const b = before.get(f.path.replace(/\\/g, "/")); return { path: f.path, existed: b !== undefined, before: b ?? null, after: f.new_content }; }) }),
    }),
    decision,
    floor: floored.floor,
    partialLinePaths: partialLinePathsFor(compiled, fromEscalation, runPartialLinePaths),
    compilePartialLinePaths,
  };
}
