// WP-4.1 (MC-2): what a change tool did, as data an agent can read without parsing prose.
// The handlers keep returning text. At the places that apply, preview, hold or refuse a change they also record an outcome
// here, and the one place that finishes every tool result (finalizeToolResult) turns it into structuredContent. The record
// lives in an AsyncLocalStorage slot for the one tool call, so a tool that calls another (purix_change calls purix_modify
// or purix_create) reports the inner tool's outcome.
import { AsyncLocalStorage } from "node:async_hooks";

/** The closed set of verdicts. Adding or changing a value is a breaking change (docs/MCP_SURFACE.md). */
export const CHANGE_STATUSES = ["applied", "held_for_approval", "refused", "dry_run", "failed"] as const;
export type ChangeStatus = (typeof CHANGE_STATUSES)[number];

/** The states purix_approval_status reports. "not_found" is Purix's own word for an id with no record. */
export const APPROVAL_STATES = ["pending", "approved", "denied", "used", "expired", "invalid", "not_found"] as const;
export type ApprovalStateName = (typeof APPROVAL_STATES)[number];

export interface ChangeOutcome {
  status: ChangeStatus;
  /** Set when status is held_for_approval: the id a person approves with `purix approve <id>`. */
  approvalId?: string;
  /** Changed source files no test is related to. A status of applied with entries here means "checked, but not tested". */
  notTested?: string[];
  /** Changed files in a language Purix has no provider for. Nothing ran on them. */
  notChecked?: string[];
  /** An inner call already shortened one of the lists above, so the outer result must still say it was cut. */
  listsCut?: boolean;
}

interface Slot { outcome?: ChangeOutcome; approval?: { id: string; state: ApprovalStateName } }
const store = new AsyncLocalStorage<Slot>();

/** Runs one tool call with its own outcome slot; returns what the call recorded. */
export async function withOutcomeSlot<T>(fn: () => Promise<T>): Promise<{ value: T; outcome?: ChangeOutcome; approval?: Slot["approval"] }> {
  const slot: Slot = {};
  const value = await store.run(slot, fn);
  return { value, outcome: slot.outcome, approval: slot.approval };
}

/** Records the outcome of the current tool call. The last one recorded wins. A no-op outside a tool call. */
export function markOutcome(outcome: ChangeOutcome): void {
  const slot = store.getStore();
  if (slot) slot.outcome = outcome;
}

export function markApprovalState(id: string, state: ApprovalStateName): void {
  const slot = store.getStore();
  if (slot) slot.approval = { id, state };
}
