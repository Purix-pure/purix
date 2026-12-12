// packages/core/src/cli-io/gated-confirm.ts (moved into core alongside confirm.ts/notify.ts — every command module in packages/cli still imports confirmGated from here, which is fine: cli importing from core is allowed, only core importing from cli/api is forbidden)
import { confirm, isAutoConfirmActive } from "./confirm.js";
import { recordEvent } from "../manifest/events.js";
import { notifyGatedConfirmation } from "./notify.js";

// What a person can do when a checkpoint could not be answered because nobody was there (no terminal, closed input, --no-input).
// The note is written by confirm() to stderr. A flag is named only where one exists in the code: `--yes` on `index --full` (an
// advisory question), `--dry-run` / `-n` on change, modify and create (shows the diff, writes nothing). No flag approves a diff,
// and none is named for it: a person approves, at a terminal, or through an agent's MCP request with `purix approve <id>`.
const NEEDS_A_PERSON = "No flag answers this question; a person has to, in a terminal.";
const DIFF_APPROVAL =
  "No flag approves a change: a person has to, in your own terminal. Add --dry-run to see the diff without applying it. " +
  "Through an agent, use the purix_change / purix_create / purix_modify MCP tools and approve the pending request with `purix approve <id>` (`purix approve --list` shows the id).";
const INSTEAD_BY_KIND: Readonly<Record<string, string>> = {
  purix_index_full: "To skip this advisory question, pass --yes (or set PURIX_YES=1).",
  create_write: DIFF_APPROVAL,
  trust_gate: DIFF_APPROVAL,
  contract_changing: DIFF_APPROVAL,
  deterministic_override_floor: DIFF_APPROVAL,
  escalation_fix: DIFF_APPROVAL,
  diff_ingest: DIFF_APPROVAL,
  change_set: DIFF_APPROVAL,
  intent_refinement: "No flag answers this question; run it in a terminal, or add --dry-run to stop before anything is written.",
  injection_risk_proceed: "No flag answers this question: it asks whether to send instruction-like text to the model. Run it in a terminal after you have looked at the flagged text.",
  component_delete: NEEDS_A_PERSON,
  undo: NEEDS_A_PERSON + " `purix undo --dry-run` shows what would be restored.",
  accept_drift: NEEDS_A_PERSON,
  migration_activate: NEEDS_A_PERSON,
  migration_rollback: NEEDS_A_PERSON,
  restore: NEEDS_A_PERSON,
};

/**
 * §7.5/§10: every checkpoint answer is exactly the raw material for the
 * "advisory acceptance rate" and "approval-response pattern" (approval-
 * fatigue) metrics. Wrapping confirm() here means every checkpoint gets
 * recorded the same way, once, rather than each call site remembering
 * to log it separately.
 *
 * Lives in its own module (not cli.ts) so every command module can import
 * it without a circular dependency back on cli.ts.
 */
export async function confirmGated(
  message: string,
  checkpointKind: string,
  componentId: string | null
): Promise<boolean> {
  await notifyGatedConfirmation(message, checkpointKind, componentId);
  // BUG FIX (GAPS-REPORT-2 §1): a real human "y" and an AUTO_CONFIRM=1
  // bypass used to write an identical event — read back later for an
  // incident review, a compliance audit, or the trust-scoring system
  // this event feed is meant to feed, the two were permanently
  // indistinguishable. Capture the bypass state before calling
  // confirm() (which consumes it) so it can be recorded alongside the
  // outcome, and warn loudly at the point it actually fires.
  const autoConfirmed = isAutoConfirmActive();
  if (autoConfirmed) {
    console.warn(
      `  ⚠ AUTO_CONFIRM active — "${checkpointKind}" checkpoint auto-approved with no human prompt (test-environment-only bypass; see confirm.ts)`
    );
  }
  const askedAt = Date.now();
  const approved = await confirm(message, INSTEAD_BY_KIND[checkpointKind] === undefined ? {} : { instead: INSTEAD_BY_KIND[checkpointKind] });
  recordEvent("confirm_response", {
    component_id: componentId,
    // wait_ms: how long the person took to answer. Absent when AUTO_CONFIRM answered, since nobody waited.
    detail: { checkpoint_kind: checkpointKind, approved, auto_confirmed: autoConfirmed, ...(autoConfirmed ? {} : { wait_ms: Date.now() - askedAt }) },
  });
  return approved;
}