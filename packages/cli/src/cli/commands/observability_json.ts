// packages/cli/src/cli/commands/observability_json.ts
//
// WP-3.1: the `--json` forms of `stats`, `library`, `audit`, `audit-log trail`, `audit-log verify` and `diagnostics` (observability.ts registers the flags and
// calls in here). The text forms are not touched: this file only adds a second way to report what the same core calls found. The exit code of a run is the
// same as the text form's (emitJson sets process.exitCode from the document), and what the text form prints to stderr is still printed to stderr.
import { emitJson } from "../json_emit.js";
import { AuditDoc, AuditTrailDoc, AuditVerifyDoc, DiagnosticsDoc, LibraryDoc, StatsCallsDoc, StatsDoc } from "../json_schemas.js";

export async function statsJson(calls: boolean): Promise<void> {
  const { storeExists, NO_STATE_MESSAGE } = await import("@purix/core/manifest/store");
  if (calls) {
    if (!storeExists()) { await emitJson(StatsCallsDoc, "purix.stats.calls", 0, { state: "none", message: NO_STATE_MESSAGE, calls: null, repair: null }); return; }
    const { buildCallReport } = await import("@purix/core/llm/call_log");
    const { listEvents } = await import("@purix/core/manifest/events");
    const { buildRepairCurve } = await import("@purix/core/manifest/repair_curve");
    const report = buildCallReport();
    const curve = buildRepairCurve(listEvents());
    const repairRow = report.byType.find((t) => t.callType === "repair");
    await emitJson(StatsCallsDoc, "purix.stats.calls", 0, {
      state: "ok", message: null, calls: report as never, // core's report is checked against the loose schema when it is written
      repair: { episodes: curve.episodes, fixedAtRound: curve.fixedAtRound, notFixed: curve.notFixed, repairCalls: repairRow ? repairRow.count : null, repairCostUsd: repairRow ? repairRow.costUsd : null },
    });
    return;
  }
  const { usageSummaryLines } = await import("@purix/core/usage/summary");
  if (!storeExists()) { await emitJson(StatsDoc, "purix.stats", 0, { state: "none", message: NO_STATE_MESSAGE, report: null, usageLines: usageSummaryLines() }); return; }
  const { buildObservabilityReport } = await import("@purix/core/manifest/observability");
  await emitJson(StatsDoc, "purix.stats", 0, { state: "ok", message: null, report: buildObservabilityReport() as never, usageLines: usageSummaryLines() });
}

export async function libraryJson(): Promise<void> {
  const { storeExists, NO_STATE_MESSAGE } = await import("@purix/core/manifest/store");
  if (!storeExists()) { await emitJson(LibraryDoc, "purix.library", 0, { state: "none", message: NO_STATE_MESSAGE, entries: [] }); return; }
  const { listLibrary } = await import("@purix/core/manifest/library");
  await emitJson(LibraryDoc, "purix.library", 0, {
    state: "ok", message: null,
    // The entry's edits are code; the document says how many there are and not what they say.
    entries: listLibrary().map((e) => ({ id: e.id, componentId: e.component_id, operation: e.operation, description: e.description, usageCount: e.usage_count, promotedAt: e.promoted_at, lastUsedAt: e.last_used_at, language: e.language ?? null, editCount: e.edits.length })),
  });
}

/** A failure inside here is thrown to the command's own catch: stderr gets the same "Audit failed" line and stdout stays empty. */
export async function auditJson(): Promise<void> {
  const { runFullAudit } = await import("@purix/core/security/full_audit");
  const r = await runFullAudit(process.cwd());
  const idiom = r.idiom;
  await emitJson(AuditDoc, "purix.audit", 0, {
    pinning: r.pinning,
    vuln: r.vuln ? { ran: r.vuln.ran, reason: r.vuln.reason ?? null, findings: r.vuln.findings } : null,
    trackedFileCount: r.trackedFileCount,
    idiom: idiom === null ? null : {
      ran: idiom.ran,
      skippedReason: idiom.ran ? null : (r.idiomSkippedReason ?? idiom.reason ?? "no local ESLint binary + config found in this project"),
      findings: idiom.findings,
    },
  });
}

export async function diagnosticsJson(redactedLogs: string[]): Promise<void> {
  await emitJson(DiagnosticsDoc, "purix.diagnostics", 0, { logs: redactedLogs });
}

/** The trail document: the envelope, a state, and (with a store) the same fields `--format json` prints. */
export async function auditTrailJson(report: object | null, noStateMessage: string): Promise<void> {
  if (report === null) { await emitJson(AuditTrailDoc, "purix.audit-log.trail", 0, { state: "none", message: noStateMessage }); return; }
  await emitJson(AuditTrailDoc, "purix.audit-log.trail", 0, { state: "ok", ...report } as never);
}

/**
 * `audit-log verify --json`. It makes the same decisions as the text form with the same core calls, and ends with the same exit code and the same stderr
 * notes; what the text form prints to stdout is the document's `message`. (A test runs both forms over the same states and compares them.)
 */
export async function verifyJson(opts: { commit?: string; expectHead?: string; requireAnchor?: boolean }): Promise<void> {
  const note = (line: string): void => { process.stderr.write(`${line}\n`); };
  const none = (state: "none" | "damaged" | "bad_input" | "empty" | "failed", message: string, code: number, extra: { recordCount?: number; compromisedIndex?: number } = {}) =>
    emitJson(AuditVerifyDoc, "purix.audit-log.verify", code, { state, message, recordCount: extra.recordCount ?? null, anchor: null, newerRecords: null, compromisedIndex: extra.compromisedIndex ?? null });
  const { inspectStore, NO_STATE_MESSAGE } = await import("@purix/core/manifest/store");
  const inspected = inspectStore();
  if (inspected.state === "absent") { await none("none", NO_STATE_MESSAGE, 0); return; }
  if (inspected.state === "damaged") {
    const { describeStoreProblem } = await import("@purix/core/platform/disk_full");
    const { storeDirectory } = await import("@purix/core/manifest/store");
    const message = `Audit chain cannot be verified: ${describeStoreProblem(inspected.detail, storeDirectory())} Nothing was changed or rebuilt.`;
    note(`🛑 ${message}`);
    await none("damaged", message, 1);
    return;
  }
  const { readAuditChain } = await import("@purix/core/security/audit_tamper_evidence");
  const { findAnchorInGit, judgeChain, describeVerdict, parseSuppliedHead } = await import("@purix/core/evidence/anchor");
  let lookup: import("@purix/core/evidence/anchor").AnchorLookup;
  if (opts.expectHead !== undefined) {
    const head = parseSuppliedHead(opts.expectHead);
    if (!head) {
      const message = "--expect-head must be sha256:<64 hex characters> (the Purix-Evidence value from a commit).";
      note(`🛑 ${message}`);
      await none("bad_input", message, 1);
      return;
    }
    lookup = { found: true, anchor: { head, source: "supplied" } };
  } else {
    lookup = findAnchorInGit(process.cwd(), { ref: opts.commit, exact: opts.commit !== undefined });
  }
  const { rows, checkpoint } = readAuditChain();
  const verdict = judgeChain(rows, checkpoint, lookup);
  const message = `Audit chain ${describeVerdict(verdict)}`;
  if (verdict.state === "failed") {
    note(`🛑 ${message}`);
    await none("failed", message, 1, verdict.compromisedIndex !== undefined ? { compromisedIndex: verdict.compromisedIndex } : {});
    return;
  }
  if (verdict.state === "not_anchored") {
    if (verdict.recordCount === 0) { await none("empty", "Audit chain is empty (0 records) — nothing to verify yet.", 0, { recordCount: 0 }); return; }
    const mustFail = opts.requireAnchor === true || opts.commit !== undefined;
    note(`${mustFail ? "🛑" : "⚠"} ${message}`);
    await emitJson(AuditVerifyDoc, "purix.audit-log.verify", mustFail ? 1 : 0, { state: "not_anchored", message, recordCount: verdict.recordCount, anchor: null, newerRecords: null, compromisedIndex: null });
    return;
  }
  await emitJson(AuditVerifyDoc, "purix.audit-log.verify", 0, { state: "anchored", message, recordCount: verdict.recordCount, anchor: { head: verdict.anchor.head, source: verdict.anchor.source }, newerRecords: verdict.newerRecords, compromisedIndex: null });
}
