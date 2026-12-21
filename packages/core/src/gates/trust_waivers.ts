// src/gates/trust_waivers.ts
//
// S6.4 (round 5, session T): waivers for the trust gate's "ask a person" reasons.
//
// `evaluateTrustGate` stops at the first reason it finds. This walks the reasons one at a time: when the decision is human_confirm and EVERY
// reason that applies is one a waiver names (trust:no-coverage, trust:contract-changing, trust:no-isolation, trust:mid-confidence), the
// decision becomes auto_commit and says which waivers did it. If one reason is not waived the decision is left exactly as it was.
//
// Never waived: a weakened test, an injection flag, a confidence below the reject line (these are not in TRUST_WAIVABLE), and the
// deterministic floor. The floor is applied INSIDE this function after the waivers, so a caller that forgets to apply it cannot lose it,
// and when the floor holds the change, no waiver is counted as used. A use that cannot be written to the audit chain is not honoured.
// Waivers are read by the caller from the real project, never from the copy being verified.
import { applyDeterministicFloor, evaluateTrustGate, CONFIRM_THRESHOLD, type TrustGateDecision, type TrustGateInput } from "./trustgate.js";

/** The floor's own answer, as `applyDeterministicFloor` returns it, so a caller can put it in the decision log. */
export type FloorResult = ReturnType<typeof applyDeterministicFloor>["floor"];
import { matchAnyPath } from "./path_match.js";
import { chainWaiverUseAudit, useRecord, type WaiverUseAudit } from "./security_waivers.js";
import { isWaivable, type LoadedWaivers, type Waiver } from "./waivers.js";

export interface TrustWaiverResult {
  decision: TrustGateDecision;
  /** R8-X: the floor's answer for these paths, for the decision log. */
  floor: FloorResult;
  /** The waivers that changed the decision, with the reason each covered. Empty when none was used. */
  waived: { rule: string; waiver: Waiver }[];
  /** Why a waiver that exists did not apply (an expired one, a reason nobody waived). For the person, never for a decision. */
  notes: string[];
}

type Neutralised = { rule: string; next: TrustGateInput } | null;

/** The one reason the decision rests on, as a waivable rule, and the input with that reason removed. null: a reason no waiver can cover. */
function nextReason(input: TrustGateInput): Neutralised {
  if (input.injectionSuspected) return null;
  if (input.testIntegrity.flagged) return null;
  if (input.classifier === "none") return null; // C1: "nobody rated this edit" is not a rule a waiver can cover
  if (!input.hasCoverage) return { rule: "trust:no-coverage", next: { ...input, hasCoverage: true } };
  if (input.confidence >= CONFIRM_THRESHOLD && !input.contractChanging && input.isolation === "none") return { rule: "trust:no-isolation", next: { ...input, isolation: "waived" } };
  if (input.confidence >= CONFIRM_THRESHOLD && input.contractChanging) return { rule: "trust:contract-changing", next: { ...input, contractChanging: false } };
  if (input.confidence < CONFIRM_THRESHOLD) return { rule: "trust:mid-confidence", next: { ...input, confidence: CONFIRM_THRESHOLD } };
  return null;
}

const covers = (w: Waiver, rule: string, paths: string[]): boolean => w.rule === rule && (w.path === undefined || (paths.length > 0 && paths.every((p) => matchAnyPath([p], [w.path as string]).hit)));

export function applyTrustWaivers(
  input: TrustGateInput,
  paths: string[],
  loaded: LoadedWaivers,
  opts: { baseDir?: string; audit?: WaiverUseAudit } = {},
): TrustWaiverResult {
  const original = evaluateTrustGate(input);
  const keep = (notes: string[] = []): TrustWaiverResult => { const f = applyDeterministicFloor(original, paths, opts.baseDir); return { decision: f.decision, floor: f.floor, waived: [], notes }; };
  if (original.action !== "human_confirm") return keep();

  const used: { rule: string; waiver: Waiver }[] = [];
  const notes: string[] = [];
  let cur = input;
  for (let i = 0; i < 4; i++) {
    const step = nextReason(cur);
    if (step === null || !isWaivable(step.rule)) return keep(notes);
    const hit = loaded.active.find((w) => covers(w, step.rule, paths));
    if (!hit) {
      const old = loaded.expired.find((w) => covers(w, step.rule, paths));
      return keep(old ? [...notes, `the waiver "${old.id}" for ${step.rule} expired on ${old.expires}, so the reason applies again`] : notes);
    }
    used.push({ rule: step.rule, waiver: hit });
    cur = step.next;
    const d = evaluateTrustGate(cur);
    if (d.action === "auto_commit") {
      const decision: TrustGateDecision = { action: "auto_commit", reason: `${original.reason}; waived by ${used.map((u) => `${u.waiver.owner} (${u.rule}, until ${u.waiver.expires}: ${u.waiver.reason})`).join(", ")}` };
      const floored = applyDeterministicFloor(decision, paths, opts.baseDir);
      if (floored.decision.action !== "auto_commit") return { decision: floored.decision, floor: floored.floor, waived: [], notes: [...notes, "the deterministic floor holds this change; no waiver was used"] };
      const audit = opts.audit ?? chainWaiverUseAudit;
      try {
        for (const u of used) audit.record(useRecord("TrustGate", u.waiver, `${u.rule}: ${original.reason}`.slice(0, 300), paths[0]));
      } catch {
        return keep([...notes, "a waiver use could not be written to the audit record, so it was not honoured"]);
      }
      return { decision, floor: floored.floor, waived: used, notes };
    }
    if (d.action === "abort") return keep(notes); // removing a reason exposed a confidence below the reject line: never waived
  }
  return keep(notes);
}
