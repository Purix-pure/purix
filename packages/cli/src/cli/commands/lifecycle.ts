// src/cli/commands/lifecycle.ts
import { addJsonResult } from "../json_result.js";
import { partialLineMessage } from "@purix/core/verify/surface_text";
import { uncoveredLinesNote } from "@purix/core/verify/changed_line_coverage";
import { noteLanded, warnRecordProblems } from "./landed.js";
import type { Command } from "commander";
import { snapshotSavings, printRunSummary, type RunVerification } from "../savings_output.js";
import { addCoverageOverrideOption, addOverrideOptions, resolveGateOverrides, type GateOverrides, type OverrideFlagOptions } from "../override_flags.js";
import { formatChangeLines, formatCoverageLine, formatStopLines, runVerificationOf } from "../change_summary.js";
import { type SecurityNotes, warnIfUnisolated, printRunPartialLine, printNotTested, printNotChecked, printExcludedForSafety, printSecurityNotes, loadLifecycleRuntime, loadCreateRuntime } from "./lifecycle_runtime.js";
import { LEGACY_COMMANDS_HIDDEN, legacyNotice } from "../legacy_commands.js";
import { runIngest } from "./lifecycle_ingest.js";
import { runDelete } from "./lifecycle_delete.js";
export { printRunPartialLine } from "./lifecycle_runtime.js";

export interface CreateOptions {
  /** Original free-text intent when called from `change` (name is then a derived seed). */
  intent?: string;
  dryRun?: boolean;
}

/**
 * IDEA-090: provider, language and type checker are settled before the model is called or anything is written.
 * Before this, `create` printed "Planning...", spent the model call, asked two questions, wrote the files, and only
 * then discovered the compiler was missing and rolled everything back.
 */
async function runCreatePreflight(): Promise<import("../greenfield_preflight.js").PreflightResult> {
  const [{ runGreenfieldPreflight, defaultPreflightDeps }, { promptLine, terminalAvailable }] = await Promise.all([
    import("../greenfield_preflight.js"),
    import("@purix/core/cli-io/confirm"),
  ]);
  // terminalAvailable() is false under --no-input / PURIX_NO_INPUT=1 even at a terminal (WP-3.3).
  const interactive = terminalAvailable();
  return runGreenfieldPreflight(process.cwd(), { interactive, ask: promptLine, log: (line) => console.log(line) }, await defaultPreflightDeps());
}

// Loaded only when a run prints its summary: the module pulls in the TypeScript compiler, which made
// `--help` of change, create, modify, delete and ingest several times slower than other commands.
async function printProtectionSummary(summary: Parameters<typeof import("@purix/core/entrypoints/protection_summary").formatProtectionSummary>[0]): Promise<void> {
  const { formatProtectionSummary } = await import("@purix/core/entrypoints/protection_summary");
  for (const l of formatProtectionSummary(summary)) console.log(l);
}

/** Shared by `create` and `change`'s no-match branch. */
export async function runCreate(name: string, opts: CreateOptions = {}): Promise<void> {
  const {
    confirmGated,
    readManifest,
    writeManifestWithLimitCheck,
    linkComponents,
    buildManifestEntry,
    writeScaffold,
    planNewComponent,
    recordCreateMemory,
    readGlobalMemory,
    formatMemoryLines,
    formatChangeSetDiff,
    assertAuthorizedToApprove,
    computeSyncHash,
    verifyNewComponent,
    prefetchLookupForPlan,
    creationStatus,
    recordCreateVerification,
  } = await loadCreateRuntime();
  // Before anything that opens the project's store (snapshotSavings reads it): a preflight failure should leave a
  // folder with no project in it exactly as it was.
  const preflight = await runCreatePreflight();
  if (!preflight.ok) {
    console.error(`\n🛑 ${preflight.message}`);
    process.exitCode = 1;
    return;
  }
  const savingsBefore = snapshotSavings();
  if (readManifest(name)) {
    console.error(`Component "${name}" already exists in the manifest. Use "purix change --component" instead.`);
    process.exitCode = 1;
    return;
  }

  console.log(`Planning "${name}"...`);
  // One shared planner (core/entrypoints/create_plan.ts), also used by purix_create: it shows the model the recorded conventions and the
  // ids of existing components, and corrects an invented depends_on once.
  const planned = await planNewComponent(name, opts.intent, { language: preflight.language });
  const plan = planned.plan;
  if (planned.droppedDependsOn.length > 0) {
    console.log(`  ⚠ the plan named component(s) that do not exist, left out of depends_on: ${planned.droppedDependsOn.join(", ")}`);
  }

  // The LLM chooses plan.component_id, which can differ from `name`. The
  // existence check above only covers `name`, so re-check the id that
  // will actually be written (2026-09-24: otherwise a plan naming an
  // existing component would overwrite its manifest entry).
  if (plan.component_id !== name && readManifest(plan.component_id)) {
    console.error(`The planned component id "${plan.component_id}" already exists in the manifest — nothing written. Use "purix change --component ${plan.component_id}".`);
    process.exitCode = 1;
    return;
  }

  console.log(`\nProposed component: ${plan.component_id} (${plan.component_type})`);
  for (const f of plan.files) console.log(`  ${f.path} — ${f.purpose}`);
  if (plan.depends_on.length > 0) console.log(`  depends_on: ${plan.depends_on.join(", ")}`);

  // IDEA-090: say now, before the approval prompt and before the approver file is created, that these files
  // cannot be checked here. Approving them used to end in a rollback.
  const [{ checkPlanPrerequisites }, { getLaunchDir }] = await Promise.all([import("../greenfield_preflight.js"), import("../launch_dir.js")]);
  const prerequisites = checkPlanPrerequisites(preflight.language, plan.files, process.cwd(), undefined, getLaunchDir());
  if (!prerequisites.ok) {
    console.error(`\n🛑 ${prerequisites.message}`);
    process.exitCode = 1;
    return;
  }

  // S1.3 (master plan, P1): check the plan the way an edit is checked, in a copy of the project, BEFORE the diff and the approval
  // prompt, and before anything is written. A plan the security gate blocks, that does not compile or whose tests fail stops here
  // with the real reason. (Before this, create wrote the files first and compiled them after, with no gate and no tests.)
  console.log(`\nChecking the plan in a copy of the project...`);
  await prefetchLookupForPlan(plan, process.cwd());
  const checked = verifyNewComponent(plan, process.cwd(), preflight.language);
  // A dry run only previews: if the check could not RUN (a tool is missing, no sandbox), show the plan and say it was not checked.
  // A real create never writes code that was not checked, so it stops. A real failure (security gate, compile, tests) stops either way.
  const dryUnchecked = !checked.ok && opts.dryRun === true && checked.infrastructure !== undefined;
  if (!checked.ok && !dryUnchecked) {
    console.error(formatStopLines({ reason: checked.reason, infrastructure: checked.infrastructure }).join("\n").replace("Change not applied.", "Nothing was written.").replace("The change was not applied.", "Nothing was written."));
    process.exitCode = 1;
    return;
  }
  const verification = checked.ok ? checked.verification : undefined;
  if (verification) {
    warnIfUnisolated(verification.isolation);
    await printNotChecked(verification.notChecked);
    await printNotTested(verification.notTested, verification.testSearchCut, verification.testSearchCutFiles);
    printExcludedForSafety(verification.excludedForSafety);
    printSecurityNotes({ advisories: verification.securityAdvisories, notRead: verification.securityNotRead });
  } else if (!checked.ok) {
    console.log(`\n  ⚠ Not checked: ${checked.reason}`);
  }
  const storedStatus = verification ? creationStatus(verification) : "pending";

  // S1.1 remainder (round 3): the same report-only review notes and protection summary modify shows, from the shared stage.
  let createBrief: string[] = [];
  {
    const { reviewCreatedComponent, protectionForCreate, round3Facts, briefForCreate } = await import("@purix/core/entrypoints/review_stage");
    const stage = reviewCreatedComponent({ componentId: plan.component_id, files: plan.files.map((f) => ({ path: f.path, content: f.starter_content })), baseDir: process.cwd(), source: "cli" });
    if (stage.lines.length > 0) console.log(`\n  Review notes (report-only, they do not block):\n${stage.lines.join("\n")}`);
    createBrief = briefForCreate({ files: plan.files.map((f) => ({ path: f.path, content: f.starter_content })), verification, review: stage.result });
    const summary = protectionForCreate({
      verificationPassed: verification !== undefined,
      isolation: verification?.isolation,
      paths: plan.files.map((f) => f.path),
      notTested: verification?.notTested,
      notChecked: verification?.notChecked,
      excludedForSafety: verification?.excludedForSafety,
      securityNotRead: verification?.securityNotRead,
      coverage: verification?.changedCoverage?.ratio,
      round3: round3Facts({ baseDir: process.cwd(), componentId: plan.component_id, verification, review: stage.result, files: plan.files.map((f) => ({ path: f.path, existed: false, before: null, after: f.starter_content })) }),
    });
    await printProtectionSummary(summary);
  }

  // §11.1: Repository Memory. A brand new
  // component has no history of its own yet, so this checks the
  // repo-wide conventions log instead ("we decided against X" notes).
  const globalMemory = readGlobalMemory();
  if (globalMemory.length > 0) {
    console.log(`\n  Repository Memory (§11.1) — keep these in mind before picking a package:`);
    for (const line of formatMemoryLines(globalMemory)) console.log(`    ${line}`);
  }

  // Diff-before-approval for create (handoff #5, "not done" item): the
  // confirm below writes real files, so show exactly what will be
  // written. There is no "before" state, so every file renders as new.
  // S4.9 (round 4, session K): the review brief goes above the diff, the way modify shows it.
  if (createBrief.length > 0) console.log(`\n${createBrief.map((l) => `  ${l}`).join("\n")}`);
  console.log(`\n  Files to be written:`);
  console.log(
    formatChangeSetDiff(plan.files.map((f) => ({ path: f.path, before: null, after: f.starter_content })))
  );

  if (opts.dryRun) {
    console.log("\nDry run — nothing written.");
    return;
  }

  // BUG FIX: assertAuthorizedToApprove is async (it may prompt to
  // bootstrap the sole-approver file) — this was previously called
  // without await, meaning a declined bootstrap couldn't reliably
  // block the write it's supposed to gate. Same fix applied below in
  // "modify" and in escalate.ts.
  try {
    await assertAuthorizedToApprove();
  } catch (err) {
    console.error(`\n🛑 ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
    return;
  }

  const proceed = await confirmGated(`\nWrite these files and register the component?`, "create_write", name);
  if (!proceed) {
    console.log("Cancelled — nothing written.");
    return;
  }

  // Only a dry run can reach this point unchecked, and a dry run returned above.
  if (!verification) throw new Error("internal: a plan reached the write step without a verification result");
  // The plan was verified above, in a copy; the after-write compile would repeat it (see WriteScaffoldOptions).
  await writeScaffold(plan, process.cwd(), { alreadyVerified: true });
  const entry = buildManifestEntry(plan);
  entry.verification_status = storedStatus;
  entry.last_synced_hash = computeSyncHash(
    plan.files.map((f) => ({ path: f.path, content: f.starter_content }))
  );
  writeManifestWithLimitCheck(entry);
  recordCreateVerification(entry.component_id, verification);
  await noteLanded({ kind: "create", component_id: entry.component_id, version: entry.current_version, sync_hash: entry.last_synced_hash, operation: "create", source: null });

  if (plan.depends_on.length > 0) {
    const link = linkComponents(entry.component_id, plan.depends_on);
    if (link.skippedNotFound.length > 0) {
      console.log(
        `  ⚠ depends_on referenced unknown component(s), not linked: ${link.skippedNotFound.join(", ")}`
      );
    }
  }
  // Close the loop: the next create or modify is shown what this component is for and what it depends on.
  recordCreateMemory(readManifest(entry.component_id) ?? entry, opts.intent);

  console.log(`\n✅ "${entry.component_id}" created (v${entry.current_version}).`);
  if (storedStatus === "pass") {
    printRunSummary(savingsBefore, runVerificationOf({ notTested: verification.notTested, notChecked: verification.notChecked }));
  } else {
    // Some file was never exercised by a test (or is in a language Purix cannot check): the stored status stays "pending", and
    // the heading must not claim a pass. The lines above name which files.
    const { pendingNotTestedMessage } = await import("@purix/core/verify/outcome");
    console.log(`  ⚠ ${pendingNotTestedMessage()}`);
    printRunSummary(savingsBefore, "partial");
  }
}

export interface ModifyOptions extends OverrideFlagOptions {
  dryRun?: boolean;
}

/** Shared by `modify` and `change` — the full Brownfield node loop. */
export async function runModify(componentId: string, instruction: string, options: ModifyOptions = {}): Promise<void> {
  // F03-09: one reason per gate. Refuse the retired --override and empty reasons before anything runs or costs anything.
  let overrides: GateOverrides;
  try {
    overrides = resolveGateOverrides(options);
  } catch (err) {
    console.error(`\n🛑 ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
    return;
  }
  const {
    confirmGated,
    readManifest,
    prepareModifyIntent,
    runModifyPipeline,
    classifyAndCompile,
    scanFilesForInjectionAttempts,
    scanForInjectionAttempts,
    checkDrift,
    getDependents,
    runEscalation,
    auditSecurityPatterns,
    buildMigrationPlan,
    stageMigration,
    assertAuthorizedToApprove,
    recordEvent,
    computeRequestKey,
    findPriorCommit,
    recordRequestCommit,
    resolveLanguage,
    getLanguageProvider,
    evaluateTrustGate,
    hasTestCoverage,
    checkDeterministicOverrideFloor,
    loadDofPatterns,
    recordTrustGateDecision,
    setBudgetOverride,
    setSecurityOverride,
    recordOverrideAudit,
    resolveVerification,
    commitVersionedChange,
    reVerifyCascadeDependents,
    formatChangeSetDiff,
    countLineChanges,
    readCheckpointAcceptance,
    interpretationPromptSkip,
  } = await loadLifecycleRuntime();
  // A dry run writes nothing and records no override (see the --dry-run note below), so it arms none: it shows the block a real run
  // would meet. Armed only for a real run, and only for the gate that was named.
  const { setCoverageOverride } = await import("@purix/core/verify/coverage_policy");
  if (!options.dryRun) {
    if (overrides.budget !== undefined) setBudgetOverride(overrides.budget);
    if (overrides.security !== undefined) setSecurityOverride(overrides.security);
    if (overrides.coverage !== undefined) setCoverageOverride(overrides.coverage);
  } else if (overrides.budget !== undefined || overrides.security !== undefined || overrides.trust !== undefined || overrides.coverage !== undefined) {
    console.log(`  --dry-run does not apply overrides: the run below shows what a real run would meet.`);
  }
  try {
    const savingsBefore = snapshotSavings();
  // Node 2: State Resolver
  if (componentId === "purix-codebase-index") {
    console.error(
      `\n"purix-codebase-index" is Purix's internal listing of every indexed file, not a component you can change. ` +
        `To change existing code, register the file first: purix adopt <file-or-symbol>, then purix change "<instruction>" --component <id>.`
    );
    process.exitCode = 1;
    return;
  }

  const entry = readManifest(componentId);
  if (!entry) {
    console.error(`No manifest entry for "${componentId}". Check the id with "purix status", or create it with "purix change".`);
    process.exitCode = 1;
    return;
  }

  // Node 2a: Drift Detector — shared convergence point for both paths (§3.2)
  const drift = await checkDrift(entry, process.cwd());
  if (drift.drifted) {
    const live = new Set(drift.liveFiles.map((f) => f.path));
    const missing = (entry.files ?? []).filter((f) => !live.has(f));
    // Files that are gone (moved, renamed, deleted) are not "edited"; saying so sent people looking for an edit that never happened.
    const why = missing.length > 0
      ? `${missing.length} of the ${(entry.files ?? []).length} files it lists are not on disk (${missing.slice(0, 3).join(", ")}${missing.length > 3 ? ", ..." : ""}): moved, renamed or deleted outside Purix. Restore them, or accept what is there now.`
      : `Someone edited the files outside Purix.`;
    console.error(
      `\n⚠ "${componentId}" has drifted from its last known state (§7.2).\n` +
        `${why} Run "purix migration accept-drift ${componentId}" first, ` +
        `then retry this modify.`
    );
    process.exitCode = 1;
    return;
  }
  const originalFiles = drift.liveFiles;
  if (originalFiles.length === 0) {
    console.error(`"${componentId}" has no readable files on disk — nothing to modify. Restore the files, then run "purix check".`);
    process.exitCode = 1;
    return;
  }

  // Pre-flight: if the compiler or test runner this component needs is missing, stop BEFORE any model call.
  {
    const { preflightVerification, formatPreflight } = await import("@purix/core/verify/preflight");
    const blocked = formatPreflight(preflightVerification(entry.files ?? [], process.cwd()));
    if (blocked) {
      console.error(`\n🛑 ${blocked}`);
      process.exitCode = 1;
      return;
    }
  }

  // Idempotency key, checked before Node 1 spends anything. Same
  // component + same raw instruction + same file state that already
  // committed once is a no-op repeat, not a second edit.
  const requestKey = computeRequestKey(componentId, instruction, drift.liveHash);
  const priorCommit = findPriorCommit(requestKey);
  if (priorCommit) {
    console.log(`\n  This exact request already committed as v${priorCommit.resultingVersion} — nothing to do (idempotency key match).`);
    return;
  }

  recordEvent("request", { component_id: componentId, detail: { instruction } });

  // §E-DOF: Deterministic Override Floor. Checked here, ahead of both
  // Node 1's and Node 3b's LLM calls, purely deterministic — no
  // confidence, no LLM, path matching only. Honest note on scope: this
  // does NOT skip calling the classifier (compilePatch below still
  // needs a real verdict to produce edits from — there's no way to
  // patch a file without deciding what the patch is). What it DOES
  // guarantee is that a hit here forces human_confirm at the TrustGate
  // decision further down, unconditionally, regardless of whatever
  // confidence the classifier reports. Logged now so you know before
  // spending any LLM cost that this request will need your sign-off
  // no matter what comes back.
  const dofPatterns = loadDofPatterns(process.cwd());
  const dof = checkDeterministicOverrideFloor(entry.files, dofPatterns);
  if (dof.hit) {
    console.log(
      `\n  🛑 Deterministic Override Floor hit: "${dof.matchedPath}" matches protected pattern "${dof.matchedPattern}" (§E-DOF).\n` +
        `     This will require your explicit confirmation regardless of classifier confidence.`
    );
  }

  // §9.3 pre-LLM pass on the raw developer instruction — same
  // discipline the diff-ingest path already applies to diff content,
  // now applied before the instruction ever reaches Node 1
  // (refineIntent) or Node 3b (classifyModification), neither of
  // which previously had any local scan on this string at all.
  const instructionInjectionHits = scanForInjectionAttempts(instruction);
  // Parity gaps 5 and 6 (round 3): what the scans saw is kept, recorded as an injection_flag event (as MCP does) and handed to the
  // pipeline so the TrustGate decision is raised to "a person must approve" and names it (as MCP does).
  const injectionSightings: { where: string; hits: string[] }[] = [];
  if (instructionInjectionHits.length > 0) injectionSightings.push({ where: "the instruction", hits: instructionInjectionHits });
  // Round 4, session K: one injection_flag event per run holding every sighting, the shape MCP records, with the door in `source`. Both scans
  // run before the first question so a person who stops at it still leaves the event.
  const fileInjectionFindings = scanFilesForInjectionAttempts(originalFiles);
  for (const f of fileInjectionFindings) injectionSightings.push({ where: f.path, hits: f.hits });
  if (injectionSightings.length > 0) {
    recordEvent("injection_flag", { component_id: componentId, operation: "instruction", detail: { stage: "direct_patch", action: "person_asked", sightings: injectionSightings, source: "cli" } });
  }
  if (instructionInjectionHits.length > 0) {
    console.log(`\n⚠ Instruction-like text found inside the developer instruction itself (§9.3):`);
    for (const h of instructionInjectionHits) console.log(`    "${h}"`);
    const proceedWithInstruction = await confirmGated(
      `This could be an attempt to redirect the classifier via the instruction text. Send it to the classifier anyway?`,
      "injection_risk_proceed",
      componentId
    );
    if (!proceedWithInstruction) {
      console.error(`\n🛑 Aborted after suspicious content was flagged in the instruction. Nothing was changed. Reword the instruction and run again.`);
      process.exitCode = 1;
      return;
    }
  }

  // §9.3 pass over the component's EXISTING file content. The
  // instruction scan above only covers what the developer typed —
  // originalFiles gets pasted into the refineIntent and
  // classifyModification prompts too (filesBlock), and until now
  // nothing scanned that content before it reached the model.
  if (fileInjectionFindings.length > 0) {
    console.log(`\n⚠ Instruction-like text found inside "${componentId}"'s existing file content (§9.3):`);
    for (const f of fileInjectionFindings) {
      for (const h of f.hits) console.log(`    ${f.path}: "${h}"`);
    }
    const proceedWithFiles = await confirmGated(
      `This could be an attempt to redirect the classifier via content already in the component's files. Send it to the classifier anyway?`,
      "injection_risk_proceed",
      componentId
    );
    if (!proceedWithFiles) {
      console.error(`\n🛑 Aborted after suspicious content was flagged in existing file content. Nothing was changed. Review the lines listed above, then run again.`);
      process.exitCode = 1;
      return;
    }
  }

  // Node 1: Intake / Intent Refinement
  console.log(`Refining intent...`);
  // One shared step (core/entrypoints/modify_intent.ts): the MCP tool runs the same function, so both doors read the same memory.
  const { refined } = await prepareModifyIntent(componentId, instruction, originalFiles);
  console.log(`\nInterpreted as: "${refined.explicit_instruction}"`);
  if (refined.assumptions.length > 0) {
    console.log(`Assumptions made:`);
    for (const a of refined.assumptions) console.log(`  - ${a}`);
  }
  // AI-13 (D-AI-2): with no assumptions, and at least 20 recorded human answers accepted 95% of the time, the question adds
  // nothing a person has not already said yes to. Anything else still asks. No answer is recorded when it is skipped, so the
  // acceptance data stops growing rather than feeding on itself.
  const skipCheck = interpretationPromptSkip({ assumptions: refined.assumptions.length, acceptance: readCheckpointAcceptance("intent_refinement") });
  if (skipCheck.skip) console.log(`\n  Interpretation check skipped: ${skipCheck.reason}.`);
  if (options.dryRun && !skipCheck.skip) console.log(`\n  Dry run: nothing is written, so the interpretation is shown and not asked about.`);
  const intentOk = skipCheck.skip || options.dryRun ? true : await confirmGated(`\nProceed with this interpretation?`, "intent_refinement", componentId);
  if (!intentOk) {
    console.log("Cancelled — nothing touched.");
    return;
  }

  // Node 3b to the TrustGate decision: one shared function in core (entrypoints/modify_pipeline.ts) that MCP runs too.
  // The hooks print each stage as it finishes, so the lines arrive in the same order and wording as before.
  console.log(`\nClassifying...`);
  const { holdForInjection } = await import("@purix/core/llm/injection_policy");
  let compileOkSeen = false;
  let compilePartial: string[] | undefined;
  const piped = await runModifyPipeline(
    {
      componentId,
      entry,
      baseDir: process.cwd(),
      originalFiles,
      refined,
      rawInstruction: instruction,
      source: "cli",
      verify: { stageLabel: "direct_patch", escalationInstruction: refined.explicit_instruction },
      injectionSeen: injectionSightings.length > 0,
      holdDecision: (d) => holdForInjection(d, injectionSightings),
      decisionSource: "instruction",
    },
    {
      onClassified: ({ verdict, retried, recoveredByRetry, firstReason }) => {
        if (retried) {
          console.log(recoveredByRetry
            ? `  The first edit did not match the file (${(firstReason ?? "").split("\n")[0]}); a second attempt did.`
            : `  The first edit did not match the file; a second attempt did not either.`);
        }
        console.log(`  operation: ${verdict.operation}`);
        console.log(`  contract_changing: ${verdict.contract_changing}`);
        console.log(`  confidence: ${verdict.confidence.toFixed(2)}`);
        console.log(`  reasoning: ${verdict.reasoning}`);
        if (verdict.suspicious_injected_instruction) {
          console.log(`  ⚠ Classifier self-reported suspicious instruction-like content.`);
        }
        // Node 3a: Impact Analysis / Advisory Audit (never blocks)
        const secFindings = auditSecurityPatterns(originalFiles);
        if (secFindings.length > 0) {
          console.log(`\n  Advisory, not applied — ${secFindings.length} pattern finding(s):`);
          for (const f of secFindings) console.log(`    ${f.path}:${f.line} [${f.category}] ${f.message}`);
        }
        const dependents = getDependents(entry);
        if (verdict.contract_changing && dependents.length > 0) {
          console.log(`\n  This is contract-changing — ${dependents.length} dependent(s) will be re-verified after commit.`);
        }
      },
      onCompiled: ({ compiled, partialLinePaths }) => {
        compileOkSeen = compiled.ok;
        compilePartial = partialLinePaths;
        // F04-04: an anchor that started or ended inside a line kept the rest of that line. Said here, before the diff is shown, so it is not missed.
        const partialLineNote = partialLineMessage(partialLinePaths);
        if (partialLineNote) console.log(`\n  ${partialLineNote}`);
      },
      onNoTransform: (reason) => {
        // No deterministic transform for this operation at all: a genuine capability gap, straight to §6.3.
        console.log(`\n  No deterministic transform available: ${reason}`);
      },
      onVerified: ({ verification, runPartialLinePaths }) => {
        printRunPartialLine(runPartialLinePaths, compilePartial);
        if (verification) {
          warnIfUnisolated(verification.isolation);
          { const note = uncoveredLinesNote(verification.changedCoverage); if (note) console.log(`  ⚠ ${note}`); }
          if (compileOkSeen && verification.idiomFindings.length > 0) {
            console.log(`\n  Idiom findings (soft, non-blocking):`);
            for (const f of verification.idiomFindings) console.log(`    ${f.path}:${f.line} [${f.rule}] ${f.message}`);
          }
        }
      },
      onTestIntegrityFlag: (ti) => {
        console.log(`\n  ⚠ Test-integrity check (§6.4): ${ti.findings.map((f) => `${f.path}: ${f.reason}`).join("; ")}`);
      },
      onReview: (lines) => {
        console.log(`\n  Review notes (report-only, they do not block):\n${lines.join("\n")}`);
      },
    },
  );
  if (!piped.ok) {
    if (piped.stage === "escalation") {
      console.error(formatStopLines({ reason: `Escalation failed: ${piped.failure.reason}`, infrastructure: piped.failure.infrastructure }).join("\n"));
    } else {
      console.error(formatStopLines(piped.failure).join("\n"));
    }
    process.exitCode = 1;
    return;
  }
  const { verdict } = piped.classified;
  const { finalFiles, fromEscalation, facts } = piped;
  const verifiedIsolation = facts.isolation;
  const notTestedFiles = facts.notTested;
  const testSearchCutFlag = facts.testSearchCut;
  const testSearchCutFileList = facts.testSearchCutFiles;
  const excludedFiles = facts.excludedForSafety;
  const securityNotes: SecurityNotes | undefined = piped.verification ? facts.securityNotes : undefined;
  const notCheckedFiles = facts.notChecked;
  // What the run summary may say about verification. Stays undefined (neutral heading) unless a verification
  // result was actually seen and passed; a pass with untested files is "partial", never "passed" (C-36, N-06).
  const runVerification: RunVerification | undefined = piped.verification ? runVerificationOf({ notTested: notTestedFiles, notChecked: notCheckedFiles }) : undefined;
  let decision = piped.decision;

  // A "successful" run that changes no bytes must not mint a new version or
  // an approval prompt: nothing happened, so say so and stop.
  const changedPaths = finalFiles.filter((f) => originalFiles.find((o) => o.path === f.path)?.content !== f.new_content);
  if (changedPaths.length === 0) {
    console.log(`\n  The proposed change leaves every file identical — nothing to apply, no new version created.`);
    return;
  }

  console.log(`\n  TrustGate: ${decision.action} — ${decision.reason}`);

  if (options.dryRun) {
    // --dry-run: everything up to the decision has run (LLM calls,
    // sandbox verification); nothing below — approval, file writes,
    // manifest commit — will. The --override-* flags are not honored (an override writes an
    // audit record). Exit status mirrors what a real run would do.
    if (piped.briefLines.length > 0) console.log(`\n${piped.briefLines.map((l) => `  ${l}`).join("\n")}`);
    console.log(`\n  Diff:`);
    console.log(
      formatChangeSetDiff(
        finalFiles.map((f) => ({
          path: f.path,
          before: originalFiles.find((o) => o.path === f.path)?.content ?? null,
          after: f.new_content,
        }))
      )
    );
    if (decision.action === "abort") {
      console.error(`\n🛑 A real run would stop here: ${decision.reason}`);
      process.exitCode = 1;
    } else {
      console.log(`\nDry run — nothing written. A real run would: ${decision.action}.`);
    }
    await printNotChecked(notCheckedFiles);
    await printNotTested(notTestedFiles, testSearchCutFlag, testSearchCutFileList);
    printExcludedForSafety(excludedFiles);
    printSecurityNotes(securityNotes);
    await printProtectionSummary(piped.protection);
    return;
  }

  if (decision.action === "abort") {
    if (overrides.trust !== undefined) {
      recordOverrideAudit("TrustGate", overrides.trust, decision.reason);
      console.log(`  [override] TrustGate overridden: ${overrides.trust.trim()}`);
      decision = { action: "human_confirm", reason: `Overridden via --override-trust: ${overrides.trust}` };
    } else {
      // Parity gap 3 (round 3): MCP records its TrustGate abort as a verification_failure; the CLI left no such event.
      recordEvent("verification_failure", { component_id: componentId, operation: verdict.operation, detail: { stage: "direct_patch", reason: decision.reason } });
      console.error(`\n🛑 ${decision.reason}`);
      console.error(`  Rephrase the instruction and re-run "purix change" — no real files were touched.`);
      process.exitCode = 1;
      return;
    }
  }

  if (decision.action === "human_confirm") {
    try {
      await assertAuthorizedToApprove();
    } catch (err) {
      console.error(`\n🛑 ${err instanceof Error ? err.message : String(err)}`);
      process.exitCode = 1;
      return;
    }

    // IDEA-078 / handoff finding #5, Decision 1 (unconditional — no
    // suppress flag): every path that reaches this prompt is already
    // a path TrustGate judged needs real human attention, so the
    // diff is always shown here, not gated behind a flag.
    if (piped.briefLines.length > 0) console.log(`\n${piped.briefLines.map((l) => `  ${l}`).join("\n")}`);
    console.log(`\n  Diff:`);
    console.log(
      formatChangeSetDiff(
        finalFiles.map((f) => ({
          path: f.path,
          before: originalFiles.find((o) => o.path === f.path)?.content ?? null,
          after: f.new_content,
        }))
      )
    );

    const checkpointKind = fromEscalation
      ? "escalation_fix"
      : dof.hit
      ? "deterministic_override_floor"
      : verdict.contract_changing
      ? "contract_changing"
      : "trust_gate";
    const proceed = await confirmGated(`\nApply this change to real files now? (${decision.reason})`, checkpointKind, componentId);
    if (!proceed) {
      console.log("Cancelled — no real files touched.");
      return;
    }
  }

  // Node 5: Executor + atomic manifest commit (§7.3/§7.4)
  const beforeSnapshot = originalFiles.map((f) => ({ path: f.path, content: f.content }));
  const result = await commitVersionedChange({
    componentId,
    entry,
    beforeSnapshot,
    finalFiles,
    operation: verdict.operation,
    patchRef: `v${entry.current_version + 1}-${verdict.operation}`,
    contractChanged: verdict.contract_changing,
    provenance: { source_type: "instruction", source_agent: null },
    targetDir: process.cwd(),
    reRunCommandHint: `"purix change"`,
    editPath: "purix_model",
  });
  if (!result.ok) return;
  const newVersion = result.newVersion;
  recordRequestCommit(requestKey, componentId, newVersion);

  console.log(`\n✅ "${componentId}" now at v${newVersion}.`);
  warnRecordProblems(result.recordProblems);
  // AI-13: an auto-commit showed no diff before the write, so say what changed. (A human_confirm run already printed the diff.)
  if (decision.action === "auto_commit") {
    for (const line of formatChangeLines(changedPaths.map((f) => countLineChanges({ path: f.path, before: originalFiles.find((o) => o.path === f.path)?.content ?? null, after: f.new_content })))) console.log(line);
    console.log(formatCoverageLine({ verification: runVerification, isolation: verifiedIsolation, changedCount: changedPaths.length, notTestedCount: notTestedFiles?.length ?? 0, notCheckedCount: notCheckedFiles?.length ?? 0 }));
  }
  await printNotChecked(notCheckedFiles);
  await printNotTested(notTestedFiles, testSearchCutFlag, testSearchCutFileList);
  printExcludedForSafety(excludedFiles);
  printSecurityNotes(securityNotes);
  await printProtectionSummary(piped.protection);

  // §6.5: cascade re-verification, only on contract-changing. Migration
  // staging is modify-specific — see commit_and_cascade.ts's header for
  // why it isn't folded into the shared helper.
  if (verdict.contract_changing) {
    const plan = buildMigrationPlan(componentId, verdict.operation, beforeSnapshot, finalFiles.map((f) => ({ path: f.path, content: f.new_content })));
    const migrationId = stageMigration(componentId, verdict.operation, newVersion - 1, newVersion, beforeSnapshot, finalFiles.map((f) => ({ path: f.path, content: f.new_content })));
    console.log(`  Migration record staged: ${migrationId} (${plan.summary})`);
    reVerifyCascadeDependents(entry, process.cwd());
  }
  printRunSummary(savingsBefore, runVerification);
} finally {
  setBudgetOverride(undefined);
  setSecurityOverride(undefined);
  setCoverageOverride(undefined);
}
}

export function registerLifecycleCommands(program: Command) {
  // ---------------------------------------------------------------------------
  // create (§3.3 Greenfield)
  // ---------------------------------------------------------------------------
  program
    .command("create <name>", { hidden: LEGACY_COMMANDS_HIDDEN })
    .description("Scaffold a new component (Greenfield, Instruction Path)")
    .option("-n, --dry-run", "Show the plan and the files that would be written, then stop (writes nothing)")
    .action(async (name: string, opts: { dryRun?: boolean }) => {
      if (LEGACY_COMMANDS_HIDDEN) console.error(legacyNotice("create"));
      await runCreate(name, { dryRun: opts.dryRun });
    });

  

  // ---------------------------------------------------------------------------
  // modify (§3.1 Instruction Path — the full Brownfield node loop)
  // ---------------------------------------------------------------------------
  addCoverageOverrideOption(addOverrideOptions(
    program
      .command("modify <componentId> <instruction>", { hidden: LEGACY_COMMANDS_HIDDEN })
      .description("Modify an existing component via the Instruction Path ( Brownfield ). Purix's own model writes the change; if you already have the edit, use `purix ingest`")
  ))
    .option("-n, --dry-run", "Run planning and verification, show the diff and the gate decision, then stop (writes nothing)")
    .action(async (componentId: string, instruction: string, options: ModifyOptions) => {
      if (LEGACY_COMMANDS_HIDDEN) console.error(legacyNotice("modify"));
      await runModify(componentId, instruction, options);
  });

  // ---------------------------------------------------------------------------
  // ingest (§3.1 Diff Ingestion Path — Node 0)
  // ---------------------------------------------------------------------------
  program
    .command("ingest <componentId> <diffFile>")
    .description("Check your own edit (a diff file: PR patch, agent-authored diff) against a tracked component in a copy and apply it only if the checks pass. The default for an agent that already wrote its change: no Purix model call")
    .option("-a, --agent <name>", "the upstream agent that produced this diff (cursor, claude-code, devin, human, ...)")
    .action(async (componentId: string, diffFile: string, opts: { agent?: string }) => {
      await runIngest(componentId, diffFile, opts);
    });


    // ---------------------------------------------------------------------------
  // delete — previously deleteManifestEntry existed in manifest/store.ts
  // but was never wired to a command. create/modify had a lifecycle end
  // but no exit. Refuses on live dependents unless --force; --force also
  // strips the deleted id out of each dependent's own depends_on list
  // (removeDependencyReference), so nothing is left pointing at a
  // component that no longer resolves via readManifest. Manifest-only by
  // default — files on disk are untouched unless --files is passed.
  // ---------------------------------------------------------------------------
  program
    .command("delete <componentId>")
    .description("Permanently remove a component from the manifest (DESTRUCTIVE)")
    .option("--force", "Delete even if other components still depend on it")
    .option("--files", "Also delete the component's files from disk")
    .action(async (componentId: string, opts: { force?: boolean; files?: boolean }) => {
      await runDelete(componentId, opts);
    });
  for (const cmd of program.commands) if (["create", "modify", "delete"].includes(cmd.name())) addJsonResult(cmd);
}