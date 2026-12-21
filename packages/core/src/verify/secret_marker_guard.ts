// src/verify/secret_marker_guard.ts
//
// Session A (secrets). Every model reply is scrubbed of known secret formats before the patch compiler reads it (llm/classify.ts,
// README-031), so a key the model wrote arrives as "[REDACTED:<format>]". An edit that puts such a marker into a file was an edit that
// tried to write a credential. This module says which markers an edit added; compilePatch turns a hit into a refusal. Pure: it holds
// no values, only format names and counts.
const MARKER_RE = /\[REDACTED:([^\]\s][^\]\r\n]{0,59})\]/g;

function counts(text: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of text.matchAll(MARKER_RE)) out.set(m[1]!, (out.get(m[1]!) ?? 0) + 1);
  return out;
}

/** Redaction markers in `after` beyond those already in `before`, as format name -> how many were added. Empty when none were added. */
export function findIntroducedRedactionMarkers(before: string, after: string): Record<string, number> {
  const was = counts(before);
  const added: Record<string, number> = {};
  for (const [name, n] of counts(after)) {
    const extra = n - (was.get(name) ?? 0);
    if (extra > 0) added[name] = extra;
  }
  return added;
}
