// src/state/fresh.ts
//
// The one definition of "fresh" (session C2). Everything that asks "is this passing check still true of the files on disk?"
// calls isFresh() here, so the end-of-turn rule and the receipt labels (session D) cannot disagree.
//
// A receipt is the record that closes a landed change (the `change_landed` event). It carries one optional field,
// `covered_files`: a map from a project-relative path (forward slashes) to a fingerprint of that file's content at the
// moment the change landed. A receipt is FRESH only if every file in that map still has the same fingerprint now.
//
// Three cases are "not fresh", and the reason says which:
//   - no-fingerprint: the receipt has no `covered_files` (it was written before this field existed, or the fingerprint could
//     not be taken) or the map is empty. This is "unknown", never an error and never "fresh".
//   - changed: at least one covered file now holds other content.
//   - missing: at least one covered file is gone, or cannot be read from inside the project.
//
// Fingerprint rule: sha256 of the file text with CRLF read as LF, so a Windows editor or core.autocrlf does not turn a
// file into "changed" (the same rule state/hash.ts and the lock file use). A lone CR, a byte-order mark or any real edit
// still changes it. Core returns data and never prints (rule R1).
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

/** The name of the receipt field. Lives in the `detail` of the `change_landed` event. */
export const COVERED_FILES_FIELD = "covered_files";

/** project-relative path (forward slashes) -> "sha256:<hex>" */
export type Fingerprints = Record<string, string>;

/** What a receipt must expose for the freshness test. A receipt without the field is a valid input. */
export interface FreshnessReceipt {
  covered_files?: unknown;
}

/** The project as the freshness test sees it. Return the file's text, or null when it is missing or unreadable. */
export interface ProjectState {
  readFile(relPath: string): string | null;
}

export type FreshnessVerdict =
  | { fresh: true; files: number }
  | { fresh: false; reason: "no-fingerprint" }
  | { fresh: false; reason: "changed" | "missing"; files: string[] };

export function fingerprintText(content: string): string {
  return "sha256:" + createHash("sha256").update(content.replace(/\r\n/g, "\n"), "utf8").digest("hex");
}

function cleanRel(p: string): string {
  return p.replace(/\\/g, "/").replace(/^\.\//, "");
}

/** Reads the project from disk. A path that leaves the project folder reads as missing, whatever the receipt says. */
export function projectStateFromDisk(root: string): ProjectState {
  const base = resolve(root);
  return {
    readFile(relPath: string): string | null {
      try {
        const abs = resolve(base, relPath);
        const rel = relative(base, abs);
        if (rel === "" || rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel)) return null;
        if (!existsSync(abs) || !statSync(abs).isFile()) return null;
        return readFileSync(abs, "utf8");
      } catch {
        return null;
      }
    },
  };
}

/** Fingerprints the named files as they are now. A file that cannot be read is left out (the caller records what it got). */
export function fingerprintFiles(relPaths: readonly string[], state: ProjectState): Fingerprints {
  const out: Fingerprints = {};
  for (const p of relPaths) {
    const text = state.readFile(p);
    if (text !== null) out[cleanRel(p)] = fingerprintText(text);
  }
  return out;
}

/** The recorded map from a receipt, or null when the field is absent, not an object, empty, or holds anything but strings. */
export function readCoveredFiles(receipt: FreshnessReceipt | null | undefined): Fingerprints | null {
  const raw = receipt?.covered_files;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const out: Fingerprints = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v !== "string" || v === "") return null; // a damaged field is "unknown", not partly trusted
    out[cleanRel(k)] = v;
  }
  return Object.keys(out).length === 0 ? null : out;
}

/** The full answer: fresh, or not fresh and why. */
export function checkFreshness(receipt: FreshnessReceipt | null | undefined, state: ProjectState): FreshnessVerdict {
  const covered = readCoveredFiles(receipt);
  if (covered === null) return { fresh: false, reason: "no-fingerprint" };
  const missing: string[] = [];
  const changed: string[] = [];
  for (const [path, was] of Object.entries(covered)) {
    const text = state.readFile(path);
    if (text === null) missing.push(path);
    else if (fingerprintText(text) !== was) changed.push(path);
  }
  if (missing.length > 0) return { fresh: false, reason: "missing", files: [...missing, ...changed].sort() };
  if (changed.length > 0) return { fresh: false, reason: "changed", files: changed.sort() };
  return { fresh: true, files: Object.keys(covered).length };
}

/** True only when the receipt names files and every one still has its recorded fingerprint. */
export function isFresh(receipt: FreshnessReceipt | null | undefined, projectState: ProjectState): boolean {
  return checkFreshness(receipt, projectState).fresh;
}
