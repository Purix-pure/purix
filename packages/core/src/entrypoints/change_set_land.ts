// packages/core/src/entrypoints/change_set_land.ts
//
// S5.9 (round 5, session N2) and the merge of S5.8 (round 5, session N1): the one place where a verified change set meets the code that lands it.
//
// The front door (`purix change --steps`) never lands anything itself and never names a landing function. It hands the verified set to a
// `ChangeSetLander`. The default lander lands every kind of step (modify, create, adopt) through `landVerifiedChangeSet`, all together or not at
// all, and then does what the create door does around a landing for each new component: the verification record and the memory line.
//
// This module never prints, never asks, never takes the repository lock: the caller holds the lock (the CLI's pre-action hook takes it for
// every command that writes) and the landing code checks that it is held.
import type { VerifiedChangeSet } from "./change_set.js";
import type { LandChangeSetResult } from "../manifest/commit_change_set.js";
import type { CommitVersionedChangeParams } from "../manifest/commit_and_cascade.js";
import { landVerifiedChangeSet } from "../manifest/commit_change_set_items.js";
import { readManifest } from "../manifest/store.js";
import { recordCreateVerification } from "./create_verify.js";
import { recordEvent } from "../manifest/events.js";
import { searchCutDetail, securityNotesDetail } from "../verify/discovery_cut.js";
import { metricsDetail } from "../verify/metrics_detail.js";
import { recordCreateMemory } from "./create_plan.js";

export interface ChangeSetLander {
  /**
   * Said from the step list alone, before any model is called: a reason this lander cannot land these steps, in words fit to print.
   * Undefined when it can (or when the list is not well formed enough to tell; the validator names those problems).
   */
  refuseBeforeRun?(steps: unknown): string | undefined;
  /**
   * Lands the set, or none of it. The caller has already shown the diff and been given approval. `items` is the set's modify items in step order
   * (what a modify-only lander needs); `opts.set` is the whole verified set (what a lander that also lands create and adopt steps needs).
   */
  land(items: CommitVersionedChangeParams[], opts: { changeSetId: string; targetDir: string; set?: VerifiedChangeSet }): Promise<LandChangeSetResult> | LandChangeSetResult;
  /** Reason this lander cannot land this verified set, checked just before landing. Undefined when it can. */
  refuse?(set: VerifiedChangeSet): string | undefined;
}

const nothing = (changeSetId: string, reason: string): LandChangeSetResult => ({ ok: false, changeSetId, reason, state: "nothing_changed" });

export interface ChangeSetLanderDeps {
  /** Test seam: the landing function. */
  land?: typeof landVerifiedChangeSet;
  /** Test seam: what is recorded for a component the set created. */
  afterCreate?: (componentId: string, instruction: string, set: VerifiedChangeSet) => void;
  /** Test seam: what is recorded for the set's one passing verification (R8-X item C). */
  recordSetPass?: (componentId: string, verification: NonNullable<VerifiedChangeSet["verification"]>) => void;
}

/**
 * R8-X item C: a set is verified once, as a whole, so no step ever recorded a `verification_pass` and the receipt said "no passing verification
 * recorded" for a set that was verified. This is the same event modify and create record, written once for the set, under the set's change id.
 */
function recordSetVerification(componentId: string, v: NonNullable<VerifiedChangeSet["verification"]>): void {
  recordEvent("verification_pass", {
    component_id: componentId,
    operation: "change_set",
    detail: { stage: "change_set_sandbox", isolation: v.isolation, ...(v.notTested ? { not_tested: v.notTested } : {}), ...searchCutDetail(v), ...securityNotesDetail(v), ...metricsDetail(v) },
  });
}

/** What the create door records after it lands a component: the verification the component passed, and the memory line the next change is shown. */
function recordCreated(componentId: string, instruction: string, set: VerifiedChangeSet): void {
  if (set.verification) recordCreateVerification(componentId, { idiomFindings: [], ...set.verification });
  const entry = readManifest(componentId);
  if (entry) recordCreateMemory(entry, instruction);
}

/** The lander that lands modify, create and adopt steps together. A failure in the extra records is reported, never turned into a failed landing. */
export function createChangeSetLander(deps: ChangeSetLanderDeps = {}): ChangeSetLander {
  const landFn = deps.land ?? landVerifiedChangeSet;
  const afterCreate = deps.afterCreate ?? recordCreated;
  const recordPass = deps.recordSetPass ?? recordSetVerification;
  return {
    async land(_items, opts) {
      if (!opts.set) return nothing(opts.changeSetId, "The change set was not handed over for landing. Nothing was changed.");
      const set = opts.set;
      const result = await landFn(set, { targetDir: opts.targetDir, changeSetId: opts.changeSetId });
      if (!result.ok) return result;
      for (const item of set.landing) {
        if (item.kind !== "create") continue;
        const id = item.plan.component_id;
        const step = set.steps.find((s) => s.id === item.stepId);
        try {
          afterCreate(id, step?.instruction ?? "", set);
        } catch (err) {
          result.recordProblems.push(`could not record the creation of "${id}": ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      // A set with a create step already has a pass on record (the create record above); every other verified set gets its one here.
      const first = set.landing[0];
      const firstId = first ? (first.kind === "create" ? first.plan.component_id : first.kind === "modify" ? first.params.componentId : first.adopted.entry.component_id) : undefined;
      if (set.verification && firstId && !set.landing.some((i) => i.kind === "create")) {
        try {
          recordPass(firstId, set.verification);
        } catch (err) {
          result.recordProblems.push(`could not record the set's passing verification: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      return result;
    },
  };
}

export const defaultChangeSetLander: ChangeSetLander = createChangeSetLander();

/**
 * Lands an approved, verified set through `lander`. Refuses, without writing, a set the decision stopped, a set with nothing to land, and a set
 * the lander cannot take. The caller is responsible for the approval and for holding the repository lock.
 */
export async function landVerifiedSet(set: VerifiedChangeSet, targetDir: string, lander: ChangeSetLander = defaultChangeSetLander): Promise<LandChangeSetResult> {
  if (set.decision.action === "abort") return nothing(set.changeSetId, `The change set was stopped: ${set.decision.reason}`);
  if (set.landing.length === 0) return nothing(set.changeSetId, "None of the steps changes a file, so there is nothing to apply.");
  const refused = lander.refuse?.(set);
  if (refused) return nothing(set.changeSetId, refused);
  const items = set.landing.flatMap((i) => (i.kind === "modify" ? [i.params] : []));
  return lander.land(items, { changeSetId: set.changeSetId, targetDir, set });
}
