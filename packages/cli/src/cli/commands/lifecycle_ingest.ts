// src/cli/commands/lifecycle_ingest.ts
//
// H2: `purix ingest` (the Diff Ingestion Path, §3.1), moved out of registerLifecycleCommands unchanged so lifecycle.ts holds only create and modify.
// C1: this is the agent's own edit path, the default for an agent that has already written its change. Purix checks the edit in a copy and applies
// it only if the checks pass, and makes NO model call of its own (no classifier, no repair): the agent that wrote the edit pays for its model, not
// Purix. Purix's own model writes a change only through `purix change` / `purix modify`, the fallback for when no edit is given.
import { confirm } from "@purix/core/cli-io/confirm";
import { warnRecordProblems } from "./landed.js";
import { isRuleRead } from "@purix/core/gates/waivers";
import { formatStopLines } from "../change_summary.js";
import { type SecurityNotes, warnIfUnisolated, printNotTested, printNotChecked, printExcludedForSafety, printSecurityNotes, loadIngestRuntime } from "./lifecycle_runtime.js";

export async function runIngest(componentId: string, diffFile: string, opts: { agent?: string }): Promise<void> {
  const {
    confirmGated,
    readManifest,
    UNCLASSIFIED_EDIT,
    EDIT_PATH_AGENT,
    scanDiffForInjectionAttempts,
    checkDrift,
    recordEvent,
    ingestDiffFromFile,
    planDeletions,
    holdDeletionForHuman,
    resolveLanguage,
    getLanguageProvider,
    hasTestCoverage,
    recordTrustGateDecision,
    decideTrust,
    projectWaivers,
    waiveSecurityAdvisories,
    waiverLines,
    assertAuthorizedToApprove,
    resolveVerification,
    commitVersionedChange,
    reVerifyCascadeDependents,
    formatChangeSetDiff,
  } = await loadIngestRuntime();
  const sourceAgent = opts.agent ?? null;

  // Node 2: State Resolver — identical requirement as the Instruction Path.
  const entry = readManifest(componentId);
  if (!entry) {
    console.error(`No manifest entry for "${componentId}". This diff needs a component to land against — run "purix change" to build it first, or link it under the right one.`);
    process.exitCode = 1;
    return;
  }

  // Node 2a: Drift Detector — shared convergence point (§3.2).
  const drift = await checkDrift(entry, process.cwd());
  if (drift.drifted) {
    console.error(`\n⚠ "${componentId}" has drifted from its last known state. Run "purix migration accept-drift ${componentId}" first, then retry this ingest.`);
    process.exitCode = 1;
    return;
  }
  const originalFiles = drift.liveFiles;

  {
    const { preflightVerification, formatPreflight } = await import("@purix/core/verify/preflight");
    const blocked = formatPreflight(preflightVerification(entry.files ?? [], process.cwd()));
    if (blocked) {
      console.error(`\n🛑 ${blocked}`);
      process.exitCode = 1;
      return;
    }
  }

  // Node 0: Diff Ingestion
  const ingested = await ingestDiffFromFile(diffFile, sourceAgent, process.cwd());
  if (!ingested.ok) {
    const ingestReason = (ingested).reason;
    console.error(`\n🛑 Diff didn't apply: ${ingestReason} Fix or regenerate the diff, then run the ingest again. Nothing was changed.`);
    process.exitCode = 1;
    return;
  }

  // A diff may delete files of this component (never a test file, never the last file); it always needs a person's confirmation.
  const deleteChecker = await getLanguageProvider(resolveLanguage(componentId, process.cwd()))?.getTestIntegrityChecker?.();
  const deletionPlan = planDeletions({
    ingested: ingested.files,
    tracked: entry.files,
    originalFiles,
    isTestFile: (p: string) => deleteChecker?.isTestFile(p) ?? /\.(test|spec)\.|(^|\/)(tests?|__tests__)\//.test(p),
  });
  if (!deletionPlan.ok) {
    console.error(`\n🛑 Refused: ${deletionPlan.reason}`);
    process.exitCode = 1;
    return;
  }
  const deletedPaths = deletionPlan.deletedPaths;

  const trackedPaths = new Set(entry.files);
  let untrackedModified = ingested.files.filter((f) => f.status === "modified" && !trackedPaths.has(f.path));
  // A test that imports this component and belongs to no other one may be linked, if the person says so.
  if (untrackedModified.length > 0) {
    const { areLinkableTests, linkTests } = await import("@purix/core/manifest/related_tests");
    const { listManifest } = await import("@purix/core/manifest/store");
    const paths = untrackedModified.map((f) => f.path);
    if (areLinkableTests(entry, paths, listManifest(), process.cwd()) && await confirm(`\n${paths.join(", ")} tests "${componentId}" but is not part of it yet. Add to the component?`)) {
      entry.files = linkTests(entry, paths, process.cwd()).files;
      const { readFileSync } = await import("node:fs");
      for (const path of paths) originalFiles.push({ path, content: readFileSync(path, "utf8") });
      untrackedModified = [];
    }
  }
  if (untrackedModified.length > 0) {
    console.error(
      `\n🛑 This diff modifies file(s) not tracked by "${componentId}": ${untrackedModified.map((f) => f.path).join(", ")}. ` +
        `Refusing to guess which component owns them — link the right component first.`
    );
    process.exitCode = 1;
    return;
  }

  const newPaths = ingested.files.filter((f) => f.status === "added").map((f) => f.path);

  // §9.3 pre-LLM pass, same discipline runEscalation applies to
  // neighbor context — cheap, local, runs before the diff content
  // ever reaches the classifier.
  const injectionFindings = scanDiffForInjectionAttempts(
    ingested.files.map((f) => ({ path: f.path, old_content: null, new_content: f.new_content, status: f.status }))
  );
  if (injectionFindings.length > 0) {
    // Round 4, session K: the same event MCP records (one per run, all sightings, the door in `source`), so the ledger counts both alike.
    recordEvent("injection_flag", {
      component_id: componentId,
      operation: "diff_ingest",
      detail: { stage: "direct_ingest", action: "person_asked", sightings: injectionFindings.map((f) => ({ where: `the ingested diff (${f.path})`, hits: f.hits })), source: "cli" },
    });
    console.log(`\n⚠ Instruction-like text found in the ingested diff content (§9.3):`);
    for (const finding of injectionFindings) {
      for (const h of finding.hits) console.log(`    ${finding.path}: "${h}"`);
    }
    const proceed = await confirmGated(
      `This could be an attempt to redirect the classifier via untrusted diff content. Send it to the classifier anyway?`,
      "injection_risk_proceed",
      componentId
    );
    if (!proceed) {
      console.error(`\n🛑 Aborted after suspicious content was flagged in the ingested diff. Nothing was changed. Review the diff before ingesting it again.`);
      process.exitCode = 1;
      return;
    }
  }

  console.log(`\nIngested diff from ${sourceAgent ?? "(unknown source)"}: ${ingested.files.length} file(s) touched.`);
  for (const f of ingested.files) console.log(`  ${f.status}: ${f.path}`);

  // C1: no classifier. The agent made this edit and Purix made no model call, so nothing rated it: the gate below is told so (UNCLASSIFIED_EDIT)
  // and a person confirms the change once the checks pass.
  console.log(`\nChecking the agent's own edit in a copy of the project (Purix makes no model call for this).`);

  const finalFiles = [
    ...originalFiles.filter((f) => !deletedPaths.includes(f.path)).map((f) => {
      const changed = ingested.files.find((c) => c.path === f.path);
      return { path: f.path, new_content: changed ? changed.new_content : f.content };
    }),
    ...ingested.files.filter((f) => f.status === "added").map((f) => ({ path: f.path, new_content: f.new_content })),
  ];

  // §3.2 Node 6: identical Verifier every path converges on.
  const resolved = await resolveVerification(
    componentId,
    "diff_ingest",
    originalFiles,
    finalFiles,
    "direct_ingest",
    `apply ingested diff from ${sourceAgent ?? "unknown source"}`,
    process.cwd(),
    {},
    deletedPaths,
    { repair: false }
  );
  if (!("finalFiles" in resolved)) {
    console.error(formatStopLines(resolved).join("\n"));
    console.error(`  Your edit was not applied and no real files were touched. Purix makes no model call to repair an agent's edit: fix it and run the ingest again.`);
    process.exitCode = 1;
    return;
  }
  const workingFiles = resolved.finalFiles;
  const fromEscalation = resolved.fromEscalation;
  let ingestNotTested: string[] | undefined;
  let ingestSearchCut: boolean | undefined;
  let ingestCutFiles: string[] | undefined;
  let ingestExcluded: string[] | undefined;
  let ingestSecurity: SecurityNotes | undefined;
  let ingestSecWaived: string[] = [];
  let ingestNotChecked: string[] | undefined;
  if (resolved.verification.status === "pass") {
    warnIfUnisolated(resolved.verification.isolation);
    ingestNotTested = resolved.verification.notTested;
    ingestSearchCut = resolved.verification.testSearchCut;
    ingestCutFiles = resolved.verification.testSearchCutFiles;
    ingestExcluded = resolved.verification.excludedForSafety;
    // R8-X (S6.10): waivers come from the real project; a waived security note is shown as waived, not dropped.
    const secWaiver = waiveSecurityAdvisories(resolved.verification.securityAdvisories, projectWaivers(process.cwd()));
    ingestSecWaived = waiverLines(secWaiver.waived.map((x: { advisory: { path: string; line: number; category: string; message: string }; waiver: unknown }) => ({ advisory: x.advisory, waiver: x.waiver as never })), []);
    ingestSecurity = { advisories: secWaiver.open.length > 0 ? secWaiver.open : undefined, notRead: resolved.verification.securityNotRead };
    ingestNotChecked = resolved.verification.notChecked;
    if (resolved.verification.idiomFindings.length > 0) {
      console.log(`\n  Idiom findings (soft, non-blocking):`);
      for (const f of resolved.verification.idiomFindings) console.log(`    ${f.path}:${f.line} [${f.rule}] ${f.message}`);
    }
  }

  // Node 3c: Test-Integrity Check — identical gate, same as the Instruction Path.
  const changedFiles = workingFiles.filter((f) => {
    const orig = originalFiles.find((o) => o.path === f.path);
    return orig ? orig.content !== f.new_content : true;
  });
  const lang = resolveLanguage(componentId, process.cwd());
  const provider = getLanguageProvider(lang);
  const testIntegrityChecker = await provider?.getTestIntegrityChecker?.();
  const testFilesBefore = originalFiles.filter((f) => testIntegrityChecker?.isTestFile(f.path) ?? f.path.includes(".test."));
  const testFilesAfter = workingFiles.filter((f) => testIntegrityChecker?.isTestFile(f.path) ?? f.path.includes(".test.")).map((f) => ({ path: f.path, content: f.new_content }));
  const testIntegrity = testIntegrityChecker
    ? testIntegrityChecker.check(testFilesBefore, testFilesAfter)
    : { flagged: true, findings: [{ path: "unknown", reason: `no test integrity checker registered for language ${lang} — failing closed` }] };
  if (testIntegrity.flagged) {
    recordEvent("test_integrity_flag", { component_id: componentId, operation: "diff_ingest", detail: { findings: testIntegrity.findings } });
    console.log(`\n  ⚠ Test-integrity check (§6.4): ${testIntegrity.findings.map((f) => `${f.path}: ${f.reason}`).join("; ")}`);
  }

  // S1.1 remainder (round 3): report-only review notes and the protection summary, from the same stage modify and create use.
  const { reviewIngestedChange, protectionForIngest, round3Facts, briefForIngest } = await import("@purix/core/entrypoints/review_stage");
  const { formatProtectionSummary } = await import("@purix/core/entrypoints/protection_summary");
  const ingestReview = reviewIngestedChange({ componentId, componentFiles: entry.files, baseDir: process.cwd(), source: "cli", originalFiles, finalFiles: workingFiles });
  if (ingestReview.lines.length > 0) console.log(`\n  Review notes (report-only, they do not block):\n${ingestReview.lines.join("\n")}`);
  const ingestVerified = resolved.verification.status === "pass" ? resolved.verification : undefined;
  for (const l of formatProtectionSummary(protectionForIngest({
    verificationPassed: ingestVerified !== undefined,
    isolation: ingestVerified?.isolation,
    paths: changedFiles.map((f) => f.path),
    notTested: ingestNotTested,
    notChecked: ingestNotChecked,
    excludedForSafety: ingestExcluded,
    securityNotRead: ingestSecurity?.notRead,
    waivedNotes: ingestSecWaived,
    coverage: ingestVerified?.changedCoverage?.ratio,
    testIntegrityFlagged: testIntegrity.flagged,
    round3: round3Facts({ baseDir: process.cwd(), componentId, verification: ingestVerified, review: ingestReview.result, files: changedFiles.map((f) => { const o = originalFiles.find((x) => x.path === f.path); return { path: f.path, existed: o !== undefined, before: o?.content ?? null, after: f.new_content }; }) }),
  }))) console.log(l);

  const hasCoverage = hasTestCoverage(changedFiles, process.cwd());
  if (!hasCoverage) {
    recordEvent("coverage_gate_flag", { component_id: componentId, operation: "diff_ingest", detail: { changed_files: changedFiles.map((f) => f.path) } });
  }
  recordEvent("gate_evaluation", { component_id: componentId, operation: "diff_ingest", detail: { path: "diff", edit_path: EDIT_PATH_AGENT, ...(sourceAgent ? { agent: sourceAgent } : {}) } });

  // TrustGate (§6.2) — now fed a real classifier confidence via
  // diff-classify (Node 3b's second mode) instead of the old
  // always-confirm placeholder (evaluateTrustGateForDiff). Every path
  // converges on the identical evaluateTrustGate the Instruction Path
  // uses, per Principle 12 (author-agnostic verification: nothing
  // downstream gets a special case for "this came from a diff").
  const trustInput = {
    confidence: UNCLASSIFIED_EDIT.confidence,
    contractChanging: UNCLASSIFIED_EDIT.contractChanging,
    classifier: UNCLASSIFIED_EDIT.classifier,
    injectionSuspected: injectionFindings.length > 0,
      isolation: resolved.verification.status === "pass" ? resolved.verification.isolation : undefined,
    ...(resolved.verification.status === "pass" && resolved.verification.changedCoverage?.ratio !== undefined ? { changedLineCoverage: resolved.verification.changedCoverage.ratio } : {}),
    hasCoverage,
    testIntegrity: {
      flagged: testIntegrity.flagged,
      reason: testIntegrity.findings.map((f) => `${f.path}: ${f.reason}`).join("; ") || undefined,
    },
  };
  // R8-X (S6.10): `decideTrust` runs the gate, the audited waivers and the deterministic floor as one step. The holds below run after the
  // waivers and only raise: an escalation-authored fix never auto-commits on the strength of a confidence that described the ORIGINAL diff
  // (§7.5), and a deletion always goes to a person. The floor (A2a-1) holds an auto-commit for a person and never softens an abort.
  const trust = decideTrust(trustInput, ingested.files.map((f) => f.path), process.cwd(), {
    hold: (d: { action: string; reason: string }) => {
      const held = fromEscalation && d.action === "auto_commit"
        ? { action: "human_confirm" as const, reason: `escalation-authored fix always requires confirmation, regardless of the original diff-classify confidence` }
        : d;
      return holdDeletionForHuman(held as never, deletedPaths);
    },
  });
  const decision = trust.decision;
  const diffDof = trust.floor;
  recordTrustGateDecision(trustInput, decision, { source: "diff", componentIds: [componentId], files: ingested.files.map((f) => f.path), floor: diffDof });

  console.log(`\n  TrustGate: ${decision.action} — ${decision.reason}`);
  for (const l of waiverLines([], trust.waived)) console.log(`  ⚠ ${l}`);
  // F3 (R10-Z, fixed in the merge): a waiver that has ended is ignored, and this door now says so, so the finding coming back is not a surprise.
  for (const w of projectWaivers(process.cwd()).expired) {
    if (isRuleRead(w.rule)) console.log(`  ⚠ waiver ${w.id} for ${w.rule}${w.path ? ` (${w.path})` : ""} ended ${w.expires} and is no longer honoured: the finding counts again.`);
  }
  // F2 (R10-Z, fixed in the merge): open security notes are shown here, before anyone is asked to approve, not only after the change landed.
  printSecurityNotes(ingestSecurity);

  if (decision.action === "abort") {
    console.error(`\n🛑 ${decision.reason}`);
    console.error(`  No real files were touched — the diff was not applied.`);
    process.exitCode = 1;
    return;
  }

  if (decision.action === "human_confirm") {
    try {
      await assertAuthorizedToApprove();
    } catch (err) {
      console.error(`\n🛑 ${err instanceof Error ? err.message : String(err)}`);
      process.exitCode = 1;
      return;
    }

    // S4.9 (round 4, session K): the review brief goes above the diff, the way modify shows it.
    const ingestBrief = briefForIngest({ originalFiles, finalFiles: workingFiles, deletedPaths, verification: ingestVerified, review: ingestReview.result });
    if (ingestBrief.length > 0) console.log(`\n${ingestBrief.map((l) => `  ${l}`).join("\n")}`);
    // IDEA-078 / handoff finding #5, Decision 1 (unconditional).
    console.log(`\n  Diff:`);
    console.log(
      formatChangeSetDiff([
        ...workingFiles.map((f) => ({
          path: f.path,
          before: originalFiles.find((o) => o.path === f.path)?.content ?? null,
          after: f.new_content,
        })),
        ...deletedPaths.map((path: string) => ({ path, before: originalFiles.find((o) => o.path === path)?.content ?? null, after: null as string | null })),
      ])
    );

    const checkpointKind = fromEscalation ? "escalation_fix" : "diff_ingest";
    const proceed = await confirmGated(`\nApply this ingested diff to real files now? (${decision.reason})`, checkpointKind, componentId);
    if (!proceed) {
      console.log("Cancelled — no real files touched.");
      return;
    }
  }

  // Node 5: Executor + atomic manifest commit
  const beforeSnapshot = originalFiles.map((f) => ({ path: f.path, content: f.content }));
  // Previously always hardcoded to true — the conservative worst-case
  // default drift.ts's acceptDrift still uses for the same reason
  // (genuinely unknown, so don't guess "safe"). diff-classify (Node
  // 3b's second mode) now supplies a real verdict for ingested diffs,
  // so this uses that instead of guessing.
  const contractChanged = UNCLASSIFIED_EDIT.contractChanging;

  const result = await commitVersionedChange({
    componentId,
    entry,
    beforeSnapshot,
    finalFiles: workingFiles,
    operation: "diff_ingest",
    patchRef: `v${entry.current_version + 1}-diff-ingest`,
    contractChanged,
    provenance: { source_type: "external_diff", source_agent: sourceAgent },
    targetDir: process.cwd(),
    reRunCommandHint: `"purix ingest"`,
    newFilePaths: newPaths,
    deletedPaths,
    editPath: EDIT_PATH_AGENT,
  });
  if (!result.ok) return;
  const newVersion = result.newVersion;

  console.log(`\n✅ "${componentId}" now at v${newVersion} (ingested from ${sourceAgent ?? "unknown source"}).`);
  if (deletedPaths.length > 0) console.log(`   Deleted: ${deletedPaths.join(", ")}`);
  warnRecordProblems(result.recordProblems);
  await printNotChecked(ingestNotChecked);
  await printNotTested(ingestNotTested, ingestSearchCut, ingestCutFiles);
  printExcludedForSafety(ingestExcluded);

  // Nobody rated the contract (UNCLASSIFIED_EDIT), so it counts as changed and the dependents are re-checked.
  reVerifyCascadeDependents(entry, process.cwd(), deletedPaths.length > 0 ? " — nobody rated whether this edit changes a contract, and it deleted file(s)." : " — nobody rated whether this edit changes a contract.");
}
