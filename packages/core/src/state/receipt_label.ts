// src/state/receipt_label.ts
//
// Session D, job 1. The label every receipt shown to a person carries: "still valid", "files changed since", or "cannot tell".
//
// There is no second definition of fresh here. The answer comes from checkFreshness() in state/fresh.ts (session C2), the same function
// the end-of-turn rule uses, so the label and the stop rule cannot disagree. This file only turns that answer into the three words and one
// plain sentence. A label is never given without a check behind it: no fingerprint, or a project folder that cannot be read, is "cannot tell".
// A change that did not land has no label (null): there is nothing it could be valid for.
import { checkFreshness, type ProjectState } from "./fresh.js";

export const RECEIPT_LABELS = ["still valid", "files changed since", "cannot tell"] as const;
export type ReceiptLabelWord = (typeof RECEIPT_LABELS)[number];

export interface ReceiptLabelInput {
  /** True when the change landed (a receipt of a change that never landed describes no files on disk). */
  landed: boolean;
  /** The receipt's `covered_files` field as stored. Anything that is not a map of path to fingerprint reads as "no fingerprint". */
  coveredFiles: unknown;
}

export interface ReceiptLabel {
  label: ReceiptLabelWord | null;
  /** Files named by "files changed since" (empty otherwise). Real paths, not aliased. */
  files: string[];
  /** One plain sentence for the receipt line. */
  text: string;
}

function shortList(files: string[], alias: (f: string) => string): string {
  const shown = files.slice(0, 3).map(alias).join(", ");
  return files.length > 3 ? `${shown} and ${files.length - 3} more` : shown;
}

/**
 * @param state the project as it is now, or null when the folder cannot be read here (another machine, a removed project)
 * @param alias maps a path to what may be shown (the redactor of `--redact`); identity by default
 */
export function receiptLabel(receipt: ReceiptLabelInput, state: ProjectState | null, alias: (path: string) => string = (p) => p): ReceiptLabel {
  if (!receipt.landed) return { label: null, files: [], text: "not landed, so there is no file to be valid for" };
  const NO_FINGERPRINT = "cannot tell: this receipt has no file fingerprint (it was written before fingerprints existed, or it is not a checked change)";
  if (state === null) {
    // The receipt itself being the problem is told apart from an unreadable folder.
    const fp = checkFreshness({ covered_files: receipt.coveredFiles }, { readFile: () => null });
    if (!fp.fresh && fp.reason === "no-fingerprint") return { label: "cannot tell", files: [], text: NO_FINGERPRINT };
    return { label: "cannot tell", files: [], text: "cannot tell: the project folder could not be read here, so the files were not compared" };
  }
  const v = checkFreshness({ covered_files: receipt.coveredFiles }, state);
  if (v.fresh) return { label: "still valid", files: [], text: `still valid: the ${v.files} file${v.files === 1 ? "" : "s"} the checks covered ${v.files === 1 ? "is" : "are"} unchanged since this change landed` };
  if (v.reason === "no-fingerprint") return { label: "cannot tell", files: [], text: NO_FINGERPRINT };
  const gone = v.reason === "missing";
  return {
    label: "files changed since",
    files: v.files,
    text: `files changed since: ${shortList(v.files, alias)}${gone ? " (a file is gone or cannot be read)" : ""}. The checks no longer describe the project as it is now.`,
  };
}
