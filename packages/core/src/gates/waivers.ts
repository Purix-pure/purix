// src/gates/waivers.ts
//
// S6.4: a finding accepted for a named reason, owner and expiry date. A layer ABOVE the checks: it never touches the trust-gate floor
// (gates/trustgate.ts is not read or changed here) and it cannot waive the rules in NOT_WAIVABLE.
//
// FILE: `purix.waivers.json` at the project root, committed, so the team sees every accepted finding and who accepted it:
//   { "schema": 1, "waivers": [ { "id", "rule", "path"?, "reason", "owner", "created": "YYYY-MM-DD", "expires": "YYYY-MM-DD" } ] }
// `path` is a glob (shared matcher, gates/path_match.ts); absent means the rule everywhere.
//
// RULES:
//  - A waiver needs a reason, an owner and an expiry date. The expiry may not be more than the profile's `waiverMaxDays` after the
//    day it was made (config/project_policy.ts); a longer one is not honoured.
//  - The day of expiry is still honoured; the next day is not. An expired waiver is ignored AND reported, so the finding comes back.
//  - A waived finding is returned in `waived` with its waiver. It is never counted as a pass and never dropped from the record.
//  - Adding or removing a waiver is written to the audit chain FIRST-CLASS: if the record cannot be written, the file is not changed.
//  - An unreadable file honours nothing, and says so.
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { atomicWriteFile } from "../platform/atomic_write.js";
import { appendAuditRecord } from "../security/audit_tamper_evidence.js";
import { matchAnyPath } from "./path_match.js";

export const WAIVERS_FILE = "purix.waivers.json";

/** Rules no waiver can cover: the floor, secrets and injection. A waiver naming one is refused when added and ignored when read. */
const NOT_WAIVABLE = new Set(["secret", "secrets", "prompt_injection", "injection", "protected_path"]);
/**
 * S6.4 (round 5): which security findings and trust-gate reasons a waiver may name. These are ALLOW lists: a rule in a family that is not
 * listed is refused, so a new category is unwaivable until someone decides it is not.
 *   security:<category>  only findings that never block (Low and Medium) and are about a dependency or a limit of the scan. Secrets,
 *                        injection, the manifest and lockfile findings that block, and a malicious-package hit are never listed.
 *   trust:<reason>       only reasons that ask a person to look: a missing test, a contract change, no isolation, mid confidence.
 *                        A weakened test, an injection flag and a confidence below the reject line are never listed, and no waiver
 *                        lowers the deterministic floor (gates/trust_waivers.ts applies the floor after the waiver).
 */
export const SECURITY_WAIVABLE = new Set(["security:typosquatting-risk", "security:scan-limit", "security:dependency-not-found", "security:new-package", "security:dependency-check", "security:known-vulnerability", "security:override-added", "security:lockfile-unreadable"]);
export const TRUST_WAIVABLE = new Set(["trust:no-coverage", "trust:contract-changing", "trust:no-isolation", "trust:mid-confidence"]);

/**
 * The rules that some code reads today (merge 2026-12-02, S6.15). `purix waive add` warns for any other rule, because such a waiver is recorded
 * and changes no result. `gates/waiver_readers.test.ts` fails when a file starts reading waivers and this list is not revisited.
 *  - families (a prefix): "security:" (waiver_wiring, at the doors) and "trust:" (waiver_wiring, decideTrust);
 *  - exact: "licence" (verify/licence_check.ts) and "coverage" (verify/post_test_checks.ts, through the coverage policy).
 */
export const READ_RULE_PREFIXES: readonly string[] = ["security:", "trust:"];
export const READ_RULES_EXACT: readonly string[] = ["licence", "license", "coverage"];
export function isRuleRead(rule: string): boolean {
  const r = rule.trim().toLowerCase();
  return READ_RULES_EXACT.includes(r) || READ_RULE_PREFIXES.some((p) => r.startsWith(p));
}

export function isWaivable(rule: string): boolean {
  const r = rule.trim().toLowerCase();
  if (r === "" || r.startsWith("floor") || NOT_WAIVABLE.has(r)) return false;
  if (r.startsWith("security:")) return SECURITY_WAIVABLE.has(r);
  if (r.startsWith("trust:")) return TRUST_WAIVABLE.has(r);
  return true;
}

export interface Waiver {
  id: string;
  rule: string;
  path?: string;
  reason: string;
  owner: string;
  created: string;
  expires: string;
}

export interface WaiverAudit {
  record(event: { kind: "waiver"; action: "add" | "remove"; id: string; rule: string; path?: string; owner: string; reason?: string; expires?: string }): void;
}
const chainAudit: WaiverAudit = { record: (e) => { appendAuditRecord(e); } };

export interface LoadedWaivers {
  state: "absent" | "ok" | "invalid";
  active: Waiver[];
  expired: Waiver[];
  problems: string[];
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const dayOf = (d: Date): string => d.toISOString().slice(0, 10);
const daysBetween = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const validDay = (s: unknown): s is string => typeof s === "string" && DAY.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

export function loadWaivers(baseDir: string, now: Date = new Date(), maxDays: number = 180): LoadedWaivers {
  const path = join(baseDir, WAIVERS_FILE);
  if (!existsSync(path)) return { state: "absent", active: [], expired: [], problems: [] };
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf-8"));
  } catch (err) {
    return { state: "invalid", active: [], expired: [], problems: [`${WAIVERS_FILE} is not valid JSON (${err instanceof Error ? err.message : String(err)}); no waiver is honoured`] };
  }
  const list = raw !== null && typeof raw === "object" ? (raw as { waivers?: unknown }).waivers : undefined;
  if (!Array.isArray(list)) return { state: "invalid", active: [], expired: [], problems: [`${WAIVERS_FILE} needs a "waivers" list; no waiver is honoured`] };
  const today = dayOf(now);
  const out: LoadedWaivers = { state: "ok", active: [], expired: [], problems: [] };
  list.forEach((w: unknown, i: number) => {
    const o = (w ?? {}) as Record<string, unknown>;
    const nonEmpty = (k: string): boolean => typeof o[k] === "string" && (o[k] as string).trim() !== "";
    if (!nonEmpty("id") || !nonEmpty("rule") || !nonEmpty("reason") || !nonEmpty("owner") || !validDay(o["expires"]) || !validDay(o["created"])) {
      out.problems.push(`waiver #${i + 1} needs id, rule, reason, owner, created and expires (YYYY-MM-DD); it is not honoured`);
      return;
    }
    const waiver = o as unknown as Waiver;
    if (!isWaivable(waiver.rule)) { out.problems.push(`waiver "${waiver.id}" names "${waiver.rule}", which no waiver can cover; it is not honoured`); return; }
    if (daysBetween(waiver.created, waiver.expires) > maxDays) { out.problems.push(`waiver "${waiver.id}" runs longer than the ${maxDays} days the profile allows; it is not honoured`); return; }
    if (waiver.expires < today) out.expired.push(waiver);
    else out.active.push(waiver);
  });
  return out;
}

export interface WaivableFinding { rule: string; path?: string; message: string }

export interface WaiverApplication<F extends WaivableFinding> {
  open: F[];
  waived: { finding: F; waiver: Waiver }[];
  /** Findings that WOULD have been waived by a waiver that has expired: they are open again, and this says why. */
  expiredMatches: { finding: F; waiver: Waiver }[];
}

const covers = (w: Waiver, f: WaivableFinding): boolean => w.rule === f.rule && (w.path === undefined || (f.path !== undefined && matchAnyPath([f.path], [w.path]).hit));

export function applyWaivers<F extends WaivableFinding>(findings: F[], loaded: LoadedWaivers): WaiverApplication<F> {
  const res: WaiverApplication<F> = { open: [], waived: [], expiredMatches: [] };
  for (const f of findings) {
    const hit = isWaivable(f.rule) ? loaded.active.find((w) => covers(w, f)) : undefined;
    if (hit) { res.waived.push({ finding: f, waiver: hit }); continue; }
    const old = loaded.expired.find((w) => covers(w, f));
    if (old) res.expiredMatches.push({ finding: f, waiver: old });
    res.open.push(f);
  }
  return res;
}

export type WaiverResult = { ok: true; waiver: Waiver } | { ok: false; reason: string };

function readList(baseDir: string): Waiver[] {
  const path = join(baseDir, WAIVERS_FILE);
  if (!existsSync(path)) return [];
  const raw = JSON.parse(readFileSync(path, "utf-8")) as { waivers?: Waiver[] };
  return Array.isArray(raw.waivers) ? raw.waivers : [];
}
const writeList = (baseDir: string, waivers: Waiver[]): void => atomicWriteFile(join(baseDir, WAIVERS_FILE), JSON.stringify({ schema: 1, waivers }, null, 2) + "\n");

export function addWaiver(baseDir: string, input: { rule: string; path?: string; reason: string; owner: string; expires: string }, opts: { now?: Date; maxDays: number; audit?: WaiverAudit }): WaiverResult {
  const now = opts.now ?? new Date();
  const audit = opts.audit ?? chainAudit;
  const rule = input.rule.trim();
  if (!isWaivable(rule)) return { ok: false, reason: `"${rule}" cannot be waived (the floor, secrets and injection findings are never waivable)` };
  if (input.reason.trim() === "") return { ok: false, reason: "a waiver needs a reason" };
  if (input.owner.trim() === "") return { ok: false, reason: "a waiver needs an owner" };
  if (!validDay(input.expires)) return { ok: false, reason: "the expiry must be a date, YYYY-MM-DD" };
  const today = dayOf(now);
  if (input.expires < today) return { ok: false, reason: "the expiry date is already past. Give a later date, YYYY-MM-DD." };
  if (daysBetween(today, input.expires) > opts.maxDays) return { ok: false, reason: `the expiry is more than ${opts.maxDays} days away, the longest the policy profile allows` };
  const waiver: Waiver = { id: `w-${now.getTime().toString(36)}`, rule, ...(input.path ? { path: input.path.trim() } : {}), reason: input.reason.trim(), owner: input.owner.trim(), created: today, expires: input.expires };
  let before: Waiver[];
  try { before = readList(baseDir); } catch { return { ok: false, reason: `${WAIVERS_FILE} cannot be read, so it is not changed. Check that the file is readable, then run the command again.` }; }
  try {
    writeList(baseDir, [...before, waiver]);
    audit.record({ kind: "waiver", action: "add", id: waiver.id, rule, ...(waiver.path ? { path: waiver.path } : {}), owner: waiver.owner, reason: waiver.reason, expires: waiver.expires });
  } catch (err) {
    // Put the file back as it was (or remove it if it did not exist); the original error is the one reported.
    try { if (before.length === 0) rmSync(join(baseDir, WAIVERS_FILE), { force: true }); else writeList(baseDir, before); } catch { /* best effort */ }
    return { ok: false, reason: `the waiver was not saved: ${err instanceof Error ? err.message : String(err)}` };
  }
  return { ok: true, waiver };
}

export function removeWaiver(baseDir: string, id: string, opts: { audit?: WaiverAudit } = {}): WaiverResult {
  const audit = opts.audit ?? chainAudit;
  let before: Waiver[];
  try { before = readList(baseDir); } catch { return { ok: false, reason: `${WAIVERS_FILE} cannot be read, so it is not changed. Check that the file is readable, then run the command again.` }; }
  const hit = before.find((w) => w.id === id);
  if (!hit) return { ok: false, reason: `no waiver with id "${id}". List the ids with: purix waive list` };
  try {
    audit.record({ kind: "waiver", action: "remove", id, rule: hit.rule, ...(hit.path ? { path: hit.path } : {}), owner: hit.owner });
    writeList(baseDir, before.filter((w) => w.id !== id));
  } catch (err) {
    return { ok: false, reason: `the waiver was not removed: ${err instanceof Error ? err.message : String(err)}` };
  }
  return { ok: true, waiver: hit };
}
