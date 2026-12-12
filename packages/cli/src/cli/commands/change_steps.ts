// packages/cli/src/cli/commands/change_steps.ts
//
// S5.9 (round 5, session N2): `purix change --steps <file.json>`. Several changes (to existing components, new components, files brought under Purix), checked together, approved once,
// applied all or none. It is an option on `change`, not a command of its own, and the MCP tools have no `steps` field (S5.6 waits for D2).
//
// The flow, in the order a person meets it:
//   1. the flags and the file are checked before anything costs money (retired flag, empty reason, unreadable or malformed file, a step the
//      lander cannot apply);
//   2. `runChangeSet` checks the steps, applies them in a copy and verifies the combined result once;
//   3. what it found is printed: the estimate, the one grouped diff (which names, per step, what no test reached), the one decision;
//   4. `--dry-run` stops here, and writes nothing;
//   5. otherwise a person approves once, and the set is applied through `entrypoints/change_set_land.ts` (the repository lock is already held:
//      cli.ts takes it before any command that writes, and the landing code checks it);
//   6. the set id and the protection summary are printed.
// A step that fails names itself and nothing is applied. A refused approval writes nothing.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { resolveGateOverrides, type GateOverrides, type OverrideFlagOptions } from "../override_flags.js";
import { warnRecordProblems } from "./landed.js";
import { loadLifecycleRuntime } from "./lifecycle_runtime.js";

export interface ChangeStepsOptions extends OverrideFlagOptions {
  dryRun?: boolean;
}

/** Test seam: the lander. The default lands what the landing code lands today; the merge swaps it. */
export interface ChangeStepsDeps {
  lander?: import("@purix/core/entrypoints/change_set_land").ChangeSetLander;
}

function fail(message: string): void {
  console.error(`\n🛑 ${message}`);
  process.exitCode = 1;
}

/** Reads the steps file: a list of steps, or an object with a `steps` list. Returns the value as written; the validator checks it. */
function readStepsFile(file: string): { ok: true; steps: unknown } | { ok: false; message: string } {
  let text: string;
  try {
    text = readFileSync(resolve(process.cwd(), file), "utf8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return { ok: false, message: code === "ENOENT" ? `The steps file "${file}" does not exist. Nothing was run. Check the path and run the command again.` : `The steps file "${file}" could not be read (${(err as Error).message}). Nothing was run. Check that you can open the file, then run the command again.` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^﻿/, ""));
  } catch (err) {
    return { ok: false, message: `The steps file "${file}" is not valid JSON (${(err as Error).message}). Nothing was run. Fix the JSON, then run the command again.` };
  }
  return { ok: true, steps: parsed && typeof parsed === "object" && !Array.isArray(parsed) && "steps" in parsed ? (parsed as { steps: unknown }).steps : parsed };
}

function estimateLine(e: { calls: number; reservedUsd: number; remainingUsd: number | null; checked: boolean }): string {
  const base = `Estimate: about ${e.calls} model call${e.calls === 1 ? "" : "s"}, reserving about $${e.reservedUsd.toFixed(2)} of the cost limit (a reservation, not a forecast of what it will cost).`;
  if (!e.checked || e.remainingUsd === null) return `${base} The cost limit could not be read, so this was not compared with what is left.`;
  return `${base} $${e.remainingUsd.toFixed(2)} is left.`;
}

export async function runChangeSteps(file: string, options: ChangeStepsOptions = {}, deps: ChangeStepsDeps = {}): Promise<void> {
  // One reason per gate, as everywhere else. The retired flag and an empty reason are refused before anything is read or costs anything.
  let overrides: GateOverrides;
  try {
    overrides = resolveGateOverrides(options);
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
    return;
  }
  // A change set records ONE override for the cost estimate and for a stop by the trust decision. Two different reasons would have to be one
  // record, so they are refused instead of one being dropped.
  if (overrides.budget !== undefined && overrides.trust !== undefined && overrides.budget.trim() !== overrides.trust.trim()) {
    fail("A change set records one reason for the cost limit and for a stop by the trust decision. Give --override-budget and --override-trust the same reason, or use only one of them. Nothing was run.");
    return;
  }

  const file_ = readStepsFile(file);
  if (!file_.ok) {
    fail(file_.message);
    return;
  }
  const { defaultChangeSetLander, landVerifiedSet } = await import("@purix/core/entrypoints/change_set_land");
  const lander = deps.lander ?? defaultChangeSetLander;
  const refused = lander.refuseBeforeRun?.(file_.steps);
  if (refused) {
    fail(`${refused}`);
    return;
  }

  const rt = await loadLifecycleRuntime();
  const { holdForInjection } = await import("@purix/core/llm/injection_policy");
  const { setCoverageOverride } = await import("@purix/core/verify/coverage_policy");
  const { runChangeSet } = await import("@purix/core/entrypoints/change_set");

  // The door's own look at what each step asks for. The set's decision holds on what the apply step saw; this hold covers the text as written.
  const doorSightings: { where: string; hits: string[] }[] = [];
  if (Array.isArray(file_.steps)) {
    for (const s of file_.steps as { id?: unknown; instruction?: unknown }[]) {
      if (s && typeof s.instruction === "string") {
        const hits = rt.scanForInjectionAttempts(s.instruction);
        if (hits.length > 0) doorSightings.push({ where: `the instruction of step "${typeof s.id === "string" ? s.id : "?"}"`, hits });
      }
    }
  }

  const realRun = !options.dryRun;
  const overrideGates: ("BudgetGate" | "TrustGate")[] = [...(overrides.budget !== undefined ? (["BudgetGate"] as const) : []), ...(overrides.trust !== undefined ? (["TrustGate"] as const) : [])];
  const overrideReason = overrides.budget ?? overrides.trust;
  if (realRun) {
    if (overrides.budget !== undefined) rt.setBudgetOverride(overrides.budget);
    if (overrides.security !== undefined) rt.setSecurityOverride(overrides.security);
    if (overrides.coverage !== undefined) setCoverageOverride(overrides.coverage);
  } else if (overrides.budget !== undefined || overrides.security !== undefined || overrides.trust !== undefined || overrides.coverage !== undefined) {
    console.log(`  --dry-run does not apply overrides: the run below shows what a real run would meet.`);
  }
  try {
    const stepCount = Array.isArray(file_.steps) ? file_.steps.length : 0;
    console.log(`\nChecking ${stepCount} step${stepCount === 1 ? "" : "s"} together in a copy of your project. Nothing is written until you approve.`);
    const result = await runChangeSet({
      steps: file_.steps,
      baseDir: process.cwd(),
      source: "cli",
      ...(realRun && overrideReason !== undefined ? { override: { reason: overrideReason, gates: overrideGates } } : {}),
      holdDecision: (d) => holdForInjection(d, doorSightings),
    });

    if (!result.ok) {
      if (result.stage === "validate") {
        console.error(`\n🛑 The steps need fixing. Nothing was run and nothing was changed:`);
        for (const p of result.problems ?? []) console.error(`  - ${p.message}`);
      } else if (result.stage === "verify") {
        console.error(`\n🛑 The steps together did not pass their checks. Nothing was changed.`);
        if (result.guilty) {
          const names = result.guilty.stepIds.map((id) => `"${id}"`).join(", ");
          console.error(`  ${result.guilty.stepIds.length === 1 ? `Step ${names}` : `Steps ${names}`} caused it. ${result.guilty.explanation}`);
        }
        console.error(`  ${result.reason}`);
      } else {
        console.error(`\n🛑 ${result.stepId ? `Step "${result.stepId}" could not be applied.` : "A step could not be applied."} Nothing was changed.`);
        console.error(`  ${result.reason}`);
      }
      process.exitCode = 1;
      return;
    }

    const set = result.set;
    const sightings = [...doorSightings, ...set.injectionSightings];
    if (sightings.length > 0) {
      rt.recordEvent("injection_flag", { component_id: null, operation: "instruction", detail: { stage: "change_set", action: "person_asked", sightings, source: "cli" } });
    }

    console.log(`\n${estimateLine(set.estimate)}`);
    console.log(`\n${set.diff.text}`);
    for (const n of set.notes) console.log(`  Note: ${n}`);
    if (set.verificationSkipped !== undefined) console.log(`  ⚠ Nothing was checked by running it: ${set.verificationSkipped}`);
    if (set.overrideRecordId) console.log(`  Override recorded: ${overrideReason!.trim()}`);
    const decision = set.decision;

    if (options.dryRun) {
      if (decision.action === "abort") {
        console.error(`\n🛑 A real run would stop here: ${decision.reason}`);
        process.exitCode = 1;
      } else {
        console.log(`\nDry run — nothing written. A real run would: ${decision.action === "auto_commit" ? "apply the set without asking" : "ask you once, then apply every step"}.`);
      }
      return;
    }

    if (decision.action === "abort") {
      console.error(`\n🛑 ${decision.reason}`);
      console.error(`  Nothing was changed. Change the steps and run again.`);
      process.exitCode = 1;
      return;
    }

    if (decision.action === "human_confirm") {
      try {
        await rt.assertAuthorizedToApprove();
      } catch (err) {
        fail(err instanceof Error ? err.message : String(err));
        return;
      }
      const proceed = await rt.confirmGated(`\nApply all ${set.steps.length} step${set.steps.length === 1 ? "" : "s"} to your files now? (${decision.reason})`, "change_set", null);
      if (!proceed) {
        console.log("Cancelled — nothing was changed.");
        return;
      }
    }

    const landed = await landVerifiedSet(set, process.cwd(), lander);
    if (!landed.ok) {
      if (landed.state === "needs_reconcile") {
        console.error(`\n🛑 The change set was interrupted and some files may not be as they were: ${landed.reason}`);
        console.error(`  Run "purix check" to see what is left, then "purix reconcile" to finish putting it back.`);
      } else if (landed.state === "rolled_back") {
        console.error(`\n🛑 The change set could not be applied, and every file was put back as it was: ${landed.reason}`);
      } else {
        console.error(`\n🛑 Nothing was changed: ${landed.reason}`);
      }
      process.exitCode = 1;
      return;
    }

    console.log(`\n✅ Change set ${landed.changeSetId}: ${landed.steps.length} component${landed.steps.length === 1 ? "" : "s"} changed together — ${landed.steps.map((s) => `"${s.componentId}" is now at v${s.newVersion}`).join(", ")}.`);
    warnRecordProblems(landed.recordProblems);
    // The protection summary was printed once, inside the diff shown before the approval (R8-X item D); it is not printed again here.
    console.log(`  To take the whole set back: purix undo ${landed.changeSetId}`);

    // A step that changed what other components rely on: the same follow-up `purix modify` does, for each such step.
    for (const item of set.landing) {
      if (item.kind !== "modify" || !item.params.contractChanged) continue;
      const finals = item.params.finalFiles.map((f) => ({ path: f.path, content: f.new_content }));
      const migrationId = rt.stageMigration(item.params.componentId, item.params.operation, item.params.entry.current_version, item.params.entry.current_version + 1, item.params.beforeSnapshot, finals);
      console.log(`  Migration record staged for "${item.params.componentId}": ${migrationId}`);
      rt.reVerifyCascadeDependents(item.params.entry, process.cwd());
    }
  } finally {
    rt.setBudgetOverride(undefined);
    rt.setSecurityOverride(undefined);
    setCoverageOverride(undefined);
  }
}
