// src/cli-io/review_brief.ts
//
// S4.9 (master plan, round 3, session G): a short brief at the top of a diff, so a reviewer knows in a minute what they are about to
// read: what changed, what had no test, and three places to read first. Built only from facts the pipeline already holds (the
// changed files, the files no test reached, the review findings). No model, no new check: it orders what is known.
//
// The three places are chosen in this order, a file at most once:
//   1. a file with a review finding (unresolved import, untested new export, file outside the component);
//   2. a file no test reached;
//   3. the largest changes, by added + removed lines.
// Fewer than three files means fewer places. Nothing is added to fill the list.
import { countLineChanges } from "./diff_format.js";
import { notTestedMessage } from "../verify/outcome.js";

export interface BriefFile {
  path: string;
  before: string | null;
  after: string | null;
}

export interface BriefFinding {
  rule: string;
  path?: string | undefined;
  message: string;
}

export interface BriefInput {
  files: BriefFile[];
  /** Files no test reached, as the caller's verification reported them. undefined = the caller did not report (then the brief says "not reported"). */
  notTested: string[] | undefined;
  findings: BriefFinding[];
}

export interface BriefPlace {
  path: string;
  /** First changed line of the new text; absent for a deleted file. */
  line?: number | undefined;
  why: string;
}

export interface ReviewBrief {
  changed: { files: number; added: number; removed: number; paths: string[] };
  /** null = not reported. [] = reported, nothing missing. */
  notTested: string[] | null;
  readFirst: BriefPlace[];
}

const norm = (p: string): string => p.replace(/\\/g, "/").replace(/^\.\//, "");

function firstChangedLine(before: string | null, after: string | null): number | undefined {
  if (after === null) return undefined;
  const old = new Set((before ?? "").split("\n"));
  const lines = after.split("\n");
  for (let i = 0; i < lines.length; i++) if (!old.has(lines[i]!)) return i + 1;
  const b = (before ?? "").split("\n");
  for (let i = 0; i < lines.length; i++) if (lines[i] !== b[i]) return i + 1;
  return 1;
}

export function buildReviewBrief(input: BriefInput): ReviewBrief {
  const changedFiles = input.files.filter((f) => f.before !== f.after);
  let added = 0;
  let removed = 0;
  const size = new Map<string, number>();
  for (const f of changedFiles) {
    const c = countLineChanges(f);
    added += c.added;
    removed += c.removed;
    size.set(norm(f.path), c.added + c.removed);
  }
  const byPath = new Map(changedFiles.map((f) => [norm(f.path), f]));
  const picked: BriefPlace[] = [];
  const has = (p: string) => picked.some((x) => x.path === p);
  const add = (path: string, why: string) => {
    if (picked.length >= 3 || has(path)) return;
    const f = byPath.get(path);
    if (!f) return;
    picked.push({ path, line: firstChangedLine(f.before, f.after), why });
  };
  for (const fd of input.findings) if (fd.path) add(norm(fd.path), `${fd.rule}: ${fd.message}`);
  for (const p of input.notTested ?? []) add(norm(p), "no test reached this file");
  for (const [p, n] of [...size.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) add(p, `largest change (${n} changed line${n === 1 ? "" : "s"})`);
  return {
    changed: { files: changedFiles.length, added, removed, paths: changedFiles.map((f) => norm(f.path)) },
    notTested: input.notTested === undefined ? null : input.notTested.map(norm),
    readFirst: picked,
  };
}

/** Text lines for the top of a diff. Empty when nothing changed. */
export function formatReviewBrief(b: ReviewBrief): string[] {
  if (b.changed.files === 0) return [];
  const n = b.changed.files;
  const out = [
    "Review brief (built from the checks above, not read by a model)",
    `  Changed: ${n} file${n === 1 ? "" : "s"}, +${b.changed.added} / -${b.changed.removed} lines (${b.changed.paths.slice(0, 5).join(", ")}${b.changed.paths.length > 5 ? `, and ${b.changed.paths.length - 5} more` : ""})`,
    // The sentence for untested files is the shared one (verify/outcome.ts, single-point rule R7): one wording for every front door.
    b.notTested === null ? "  Tests: not reported for this change" : b.notTested.length === 0 ? "  Tests: no changed file was reported without one" : `  ${notTestedMessage(b.notTested)}`,
  ];
  if (b.readFirst.length > 0) {
    out.push("  Read first:");
    b.readFirst.forEach((p, i) => out.push(`    ${i + 1}. ${p.path}${p.line !== undefined ? `:${p.line}` : ""} — ${p.why}`));
  }
  return out;
}
