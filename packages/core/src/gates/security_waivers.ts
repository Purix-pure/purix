// src/gates/security_waivers.ts
//
// S6.4 (round 5, session T): waivers for the security gate's lower-severity findings.
//
// Only Low and Medium findings can be waived. A Critical or High finding blocks, and the way past a block is the audited override
// (setSecurityOverride), not a file a change could edit. Only the categories in SECURITY_WAIVABLE (gates/waivers.ts) can be named, so a
// secret, an injection, a malicious package and the blocking manifest and lockfile findings are never waived whatever the file says.
//
// A waived finding is never dropped: it stays in `findings`, comes back in `waived` with its waiver, and every use is written to the audit
// chain. A use that cannot be written is not honoured (the finding stays open). The waivers are read by the caller from the REAL project
// (loadWaivers(realProjectDir)), never from the copy being verified, so a change cannot waive itself.
import { appendAuditRecord } from "../security/audit_tamper_evidence.js";
import { applyWaivers, type LoadedWaivers, type Waiver } from "./waivers.js";
import type { SecurityFindingItem } from "./security_gate.js";

export interface WaiverUseRecord {
  kind: "waiver_use";
  gate: "SecurityGate" | "TrustGate";
  id: string;
  rule: string;
  owner: string;
  reason: string;
  expires: string;
  path?: string;
  detail?: string;
}
export interface WaiverUseAudit {
  record(r: WaiverUseRecord): void;
}
export const chainWaiverUseAudit: WaiverUseAudit = { record: (r) => { appendAuditRecord(r); } };

/** "Override Added" -> "security:override-added" */
export function securityRuleOf(category: string): string {
  return `security:${category.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")}`;
}

export function useRecord(gate: WaiverUseRecord["gate"], waiver: Waiver, detail: string, path?: string): WaiverUseRecord {
  return { kind: "waiver_use", gate, id: waiver.id, rule: waiver.rule, owner: waiver.owner, reason: waiver.reason, expires: waiver.expires, ...(path ? { path } : {}), detail };
}

export interface SecurityWaiverApplication {
  open: SecurityFindingItem[];
  waived: { finding: SecurityFindingItem; waiver: Waiver }[];
}

/** Splits the non-blocking findings into open and waived. Findings of other severities are returned untouched in `open`. */
export function applySecurityWaivers(findings: SecurityFindingItem[], loaded: LoadedWaivers, audit: WaiverUseAudit = chainWaiverUseAudit): SecurityWaiverApplication {
  const out: SecurityWaiverApplication = { open: [], waived: [] };
  const candidates = findings.filter((f) => f.severity === "Low" || f.severity === "Medium");
  const applied = applyWaivers(candidates.map((f) => ({ rule: securityRuleOf(f.category), path: f.path, message: f.message, item: f })), loaded);
  const waivedItems = new Set<SecurityFindingItem>();
  for (const { finding, waiver } of applied.waived) {
    try {
      audit.record(useRecord("SecurityGate", waiver, `${finding.item.category}: ${finding.item.message}`.slice(0, 300), finding.item.path));
    } catch {
      continue; // not recorded, so not honoured: the finding stays open
    }
    waivedItems.add(finding.item);
    out.waived.push({ finding: finding.item, waiver });
  }
  out.open = findings.filter((f) => !waivedItems.has(f));
  return out;
}
