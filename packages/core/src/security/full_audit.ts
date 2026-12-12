// src/security/full_audit.ts
//
// Extracted to close audit finding 2.3 ("idiom-check logic still
// duplicated between cli/commands/observability.ts and mcp-server/
// server.ts" — left open by the duplication-finder pass, see CHANGES.md's
// "Not done" section). On inspection the duplication wasn't actually
// scoped to just the idiom check: `purix audit` (CLI) and `purix_audit`
// (MCP tool) ran the identical three-step sequence — version pinning,
// vuln scan, idiom check, including the exact same "no local ESLint
// binary" / "no manifest-tracked files yet" messages and the same
// Python-vs-TypeScript language-provider dispatch — they only differed in
// where the lines went (console.log directly vs a `lines: string[]`
// buffer joined at the end). That's a formatting difference, not a
// different algorithm, so the whole sequence moves here; only the sink
// (console.log vs push-to-array) stays at each call site.
import { join } from "node:path";
import { checkVersionPinning, runVulnScan, formatVulnScan, type PinningFinding } from "./deps_audit.js";
import { checkIdioms, type IdiomCheckResult } from "../verify/idiom.js";
import { getLanguageProvider, languageForFile } from "../language/registry.js";
import { listManifest, storeExists } from "../manifest/store.js";
import { recordEvent } from "../manifest/events.js";
import type { VulnScanResult } from "./deps_audit.js";

export interface FullAuditResult {
  pinning: PinningFinding[];
  vulnScanFormatted: string;
  trackedFileCount: number;
  idiom: IdiomCheckResult | null; // null when there are no manifest-tracked files to check
  /** Set when the tracked files belong to no registered language, so no idiom check could run. */
  idiomSkippedReason?: string;
  /** The structured vulnerability scan behind `vulnScanFormatted` (WP-3.1: `purix audit --json` reports it as data). Set by runFullAudit; absent on a hand-built result. */
  vuln?: VulnScanResult;
}

/**
 * What one audit run found, as stored in an `audit_run` event so a trend can be drawn later. A part that did not run is stored as
 * `ran: false` with its reason, never as zero findings: "skipped" and "none found" are different answers.
 */
export function auditRunDetail(result: FullAuditResult, vuln: VulnScanResult): Record<string, unknown> {
  const bySeverity: Record<string, number> = {};
  for (const f of vuln.findings) bySeverity[f.severity] = (bySeverity[f.severity] ?? 0) + 1;
  return {
    pinning_findings: result.pinning.length,
    vuln: vuln.ran ? { ran: true, findings: vuln.findings.length, by_severity: bySeverity } : { ran: false, reason: vuln.reason ?? "unknown" },
    tracked_files: result.trackedFileCount,
    idiom: result.idiom === null ? { ran: false, reason: "no manifest-tracked files" } : result.idiom.ran ? { ran: true, findings: result.idiom.findings.length } : { ran: false, reason: result.idiomSkippedReason ?? "no local ESLint binary and config" },
  };
}

/**
 * Runs the full `purix audit`/`purix_audit` sequence and returns
 * structured results — no console.log/lines.push here, callers format.
 * Each run is also kept as an `audit_run` event when the project has a store (the one place both callers go through).
 */
export async function runFullAudit(targetDir: string = process.cwd()): Promise<FullAuditResult> {
  const pinning = await checkVersionPinning(targetDir);
  const vuln = runVulnScan(targetDir);
  const vulnScanFormatted = formatVulnScan(vuln);
  const result: FullAuditResult = { ...(await finishAudit(pinning, vulnScanFormatted, targetDir)), vuln };
  if (storeExists()) recordEvent("audit_run", { operation: "audit", detail: auditRunDetail(result, vuln) });
  return result;
}

async function finishAudit(pinning: PinningFinding[], vulnScanFormatted: string, targetDir: string): Promise<FullAuditResult> {
  const trackedPaths = Array.from(new Set(listManifest().flatMap((e) => e.files))).map((f) => join(targetDir, f));
  if (trackedPaths.length === 0) {
    return { pinning, vulnScanFormatted, trackedFileCount: 0, idiom: null };
  }

  const lang = languageForFile(trackedPaths[0]!);
  if (lang === undefined) {
    // Not checked is not clean: report it rather than lint another language's files as TypeScript (ADR-017).
    return {
      pinning,
      vulnScanFormatted,
      trackedFileCount: trackedPaths.length,
      idiom: { ran: false, findings: [] },
      idiomSkippedReason: `no registered language for ${trackedPaths[0]}`,
    };
  }
  const provider = getLanguageProvider(lang);
  const idiom = provider ? provider.checkIdiom(trackedPaths, targetDir) : checkIdioms(trackedPaths, targetDir);
  return { pinning, vulnScanFormatted, trackedFileCount: trackedPaths.length, idiom };
}

/**
 * Renders a FullAuditResult as the exact line sequence both call sites
 * printed before this extraction (verified character-for-character
 * against both originals). Callers join with "\n" (server.ts's textContent
 * style) or console.log each line (observability.ts's style) — both are
 * equivalent given LF joins, so this returns lines rather than picking one.
 */
export function formatFullAuditLines(result: FullAuditResult): string[] {
  const lines: string[] = [];

  lines.push(`Version pinning:`);
  if (result.pinning.length === 0) lines.push("  all dependencies exactly pinned.");
  for (const f of result.pinning) lines.push(`  ${f.section}: ${f.name}@${f.declaredRange} — ${f.reason}`);

  lines.push(``, `Vuln scan:`);
  lines.push(result.vulnScanFormatted);

  lines.push(``, `Idiom check (soft-fail — flags for cleanup, never blocks):`);
  if (result.idiom === null) {
    lines.push("  no manifest-tracked files yet.");
  } else if (!result.idiom.ran) {
    lines.push(result.idiomSkippedReason ? `  skipped — ${result.idiomSkippedReason}.` : "  skipped — no local ESLint binary + config found in this project.");
  } else if (result.idiom.findings.length === 0) {
    lines.push("  clean — no idiom findings across all tracked components.");
  } else {
    for (const f of result.idiom.findings) lines.push(`  ${f.path}:${f.line} [${f.rule}] ${f.message}`);
  }

  return lines;
}
