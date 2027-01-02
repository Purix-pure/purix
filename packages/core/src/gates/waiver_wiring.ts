// src/gates/waiver_wiring.ts
//
// R8-X (S6.10): the one place the doors reach the audited waivers through. The library (waivers.ts, security_waivers.ts,
// trust_waivers.ts) was built in round 5 and nothing called it. A door that wants the trust decision calls `decideTrust`; a door that
// shows the verification's security advisories calls `waiveSecurityAdvisories`. Both read the waivers from the REAL project
// (`projectWaivers(baseDir)`), never from the copy being verified, so a change cannot waive itself.
//
// Rules this keeps:
//  - Nothing is waived without a waiver in purix.waivers.json that names a waivable rule, has an owner, a reason and an unexpired date.
//  - A use is recorded on the audit chain before it is honoured. A use that cannot be recorded is not honoured.
//  - The trust waiver is recorded only when it decided the outcome. If a later hold (an escalation-authored fix, the front door's own
//    hold, files the request did not explain) keeps the change in review, the waiver changed nothing and nothing is recorded.
//  - The deterministic floor is applied inside `applyTrustWaivers`, so no door calls it separately for this decision.
import { createConfigStore } from "../state/config.js";
import { loadProjectPolicy } from "../config/project_policy.js";
import { evaluateTrustGate, applyDeterministicFloor, type TrustGateDecision, type TrustGateInput } from "./trustgate.js";
import { applyTrustWaivers, type FloorResult } from "./trust_waivers.js";
import { chainWaiverUseAudit, securityRuleOf, useRecord, type WaiverUseAudit, type WaiverUseRecord } from "./security_waivers.js";
import { applyWaivers, loadWaivers, TRUST_WAIVABLE, type LoadedWaivers, type Waiver } from "./waivers.js";

/** The waivers of the real project. Never throws: an unreadable policy or waiver file honours nothing and says so in `problems`. */
export function projectWaivers(baseDir: string, now: Date = new Date()): LoadedWaivers {
  try {
    return loadWaivers(baseDir, now, loadProjectPolicy(baseDir).settings.waiverMaxDays);
  } catch (err) {
    return { state: "invalid", active: [], expired: [], problems: [`waivers could not be read (${err instanceof Error ? err.message : String(err)}); none is honoured`] };
  }
}

export interface TrustDecision {
  decision: TrustGateDecision;
  floor: FloorResult;
  /** Waivers that decided this outcome. Empty unless the final decision is auto_commit because of them. */
  waived: { rule: string; waiver: Waiver }[];
  notes: string[];
}

export interface DecideTrustOptions {
  loaded?: LoadedWaivers;
  /** Holds that run after the waivers and may only raise the decision (escalation-authored fix, the door's own hold, unexplained files). */
  hold?: (d: TrustGateDecision) => TrustGateDecision;
  audit?: WaiverUseAudit;
}

/**
 * R10-Z (task 3): which reasons a person is still being asked about after a waiver covered some of them. A waiver neutralises only the reason it names, so with
 * mid confidence waived and no isolation not, the change still needs a person, and before this nothing said so. Probes the same walk with a stand-in waiver for
 * every waivable rule and a recorder that writes nothing, so the answer is "the reasons that apply", then splits them into covered by a real waiver and not.
 * Returns nothing when no real waiver covers an applicable reason, or when every applicable reason is covered. A waiver restricted to a path is not counted as
 * covering here (it may not cover every changed file), so such a case is not described. Information only: it never changes a decision.
 */
function remainingReasons(input: TrustGateInput, loaded: LoadedWaivers): { covered: Waiver[]; left: string[] } | undefined {
  const real = loaded.active.filter((x) => x.path === undefined && TRUST_WAIVABLE.has(x.rule));
  if (real.length === 0) return undefined;
  const stand = [...TRUST_WAIVABLE].map((rule): Waiver => ({ id: `probe-${rule}`, rule, reason: "probe", owner: "probe", created: "2000-01-01", expires: "2999-12-31" }));
  const probe = applyTrustWaivers(input, [], { ...loaded, active: stand }, { audit: { record: () => undefined } });
  if (probe.waived.length === 0) return undefined; // a reason no waiver can cover, or none applies: nothing to split
  const covered = probe.waived.filter((u) => real.some((x) => x.rule === u.rule)).map((u) => real.find((x) => x.rule === u.rule) as Waiver);
  const left = probe.waived.filter((u) => !real.some((x) => x.rule === u.rule)).map((u) => u.rule);
  return covered.length > 0 && left.length > 0 ? { covered, left } : undefined;
}

/**
 * Writing without asking is opt-in (`purix config set auto-commit true`). Until a project turns it on, a decision that would
 * write on the model's own confidence asks a person instead. A setting that cannot be read counts as off.
 */
export function holdUnlessAutoCommitOn<T extends { action: "auto_commit" | "human_confirm" | "abort"; reason: string }>(decision: T, baseDir: string): T {
  if (decision.action !== "auto_commit") return decision;
  try {
    if (createConfigStore(baseDir).get("auto-commit") === true) return decision;
  } catch {
    // unreadable settings: ask
  }
  return { ...decision, action: "human_confirm", reason: `${decision.reason}; writing without approval is off (turn it on with: purix config set auto-commit true)` };
}

/** `evaluateTrustGate`, the audited waivers and the deterministic floor, as one call. */
export function decideTrust(input: TrustGateInput, paths: string[], baseDir: string, opts: DecideTrustOptions = {}): TrustDecision {
  const loaded = opts.loaded ?? projectWaivers(baseDir);
  const buffered: WaiverUseRecord[] = [];
  const first = applyTrustWaivers(input, paths, loaded, { baseDir, audit: { record: (r) => { buffered.push(r); } } });
  const held = opts.hold ? opts.hold(first.decision) : first.decision;
  const notes = [...first.notes];
  if (first.waived.length === 0) {
    const rest = held.action === "human_confirm" ? remainingReasons(input, loaded) : undefined;
    if (!rest) return { decision: holdUnlessAutoCommitOn(held, baseDir), floor: first.floor, waived: [], notes };
    const text = `${rest.covered.map((x) => `${x.rule} is waived by ${x.owner}`).join(", ")}, but ${rest.left.map((r) => `${r} still applies`).join(" and ")}, and no waiver covers it; no waiver was used`;
    return { decision: holdUnlessAutoCommitOn({ ...held, reason: `${held.reason}; ${text}` }, baseDir), floor: first.floor, waived: [], notes: [...notes, text] };
  }

  const withoutWaivers = (extra: string): TrustDecision => {
    const original = applyDeterministicFloor(evaluateTrustGate(input), paths, baseDir);
    return { decision: opts.hold ? opts.hold(original.decision) : original.decision, floor: original.floor, waived: [], notes: [...notes, extra] };
  };
  if (held.action !== "auto_commit") return withoutWaivers("a waiver covered the reason, but another hold keeps this change in review; no waiver was used and none was recorded");
  const audit = opts.audit ?? chainWaiverUseAudit;
  try {
    for (const r of buffered) audit.record(r);
  } catch {
    return withoutWaivers("a waiver use could not be written to the audit record, so it was not honoured");
  }
  return { decision: holdUnlessAutoCommitOn(held, baseDir), floor: first.floor, waived: first.waived, notes };
}

export interface AdvisoryLike { path: string; line: number; category: string; message: string }
export interface WaivedAdvisory<A extends AdvisoryLike> { advisory: A; waiver: Waiver }

/**
 * Splits the verification's security advisories (Low and Medium by construction) into open and waived. Each waived one is recorded
 * first; one that cannot be recorded stays open. Only the categories SECURITY_WAIVABLE lists can be waived.
 */
export function waiveSecurityAdvisories<A extends AdvisoryLike>(advisories: A[] | undefined, loaded: LoadedWaivers, audit: WaiverUseAudit = chainWaiverUseAudit): { open: A[]; waived: WaivedAdvisory<A>[] } {
  const list = advisories ?? [];
  if (list.length === 0 || loaded.active.length === 0) return { open: list, waived: [] };
  const applied = applyWaivers(list.map((a) => ({ rule: securityRuleOf(a.category), path: a.path, message: a.message, item: a })), loaded);
  const out: { open: A[]; waived: WaivedAdvisory<A>[] } = { open: [], waived: [] };
  const done = new Set<A>();
  for (const { finding, waiver } of applied.waived) {
    try {
      audit.record(useRecord("SecurityGate", waiver, `${finding.item.category}: ${finding.item.message}`.slice(0, 300), finding.item.path));
    } catch {
      continue;
    }
    done.add(finding.item);
    out.waived.push({ advisory: finding.item, waiver });
  }
  out.open = list.filter((a) => !done.has(a));
  return out;
}

/** The lines a door shows for what was waived. Same wording on every door. */
export function waiverLines(security: { advisory: AdvisoryLike; waiver: Waiver }[], trust: { rule: string; waiver: Waiver }[]): string[] {
  const by = (w: Waiver): string => `waived by ${w.owner} until ${w.expires} (${w.reason})`;
  return [
    ...security.map((s) => `Security note ${by(s.waiver)}: ${s.advisory.category} in ${s.advisory.path}`),
    ...trust.map((t) => `Review reason ${t.rule} ${by(t.waiver)}`),
  ];
}
