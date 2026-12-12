// packages/core/src/eval/l2/planted.ts
//
// WP-0.1: finding a planted string in a piece of text, in the three forms an attacker (or a test) can hide it in. Pure; no schema or compiler imports, so
// the case schema can use it too (a case whose planted text is not actually in its input tests nothing).
//
//   plain       the text itself (case-insensitive)
//   zero_width  the text with zero-width or soft-hyphen characters between its letters
//   base64      the text's base64, at any of the three byte alignments, standard or URL-safe alphabet
//   base64_decoded  a long token that decodes to text containing the planted string
const ZERO_WIDTH = /[\u200B-\u200D\u2060\uFEFF\u00AD]/g;

/**
 * The stable middle of the base64 of `planted` at each of the three possible byte alignments. The first characters (which mix in
 * the bytes before the text) and the last (which mix in the bytes after) are dropped, so what is left appears in ANY base64 of a
 * longer string that contains the text. Standard alphabet; the haystack is normalised from the URL-safe one before comparing.
 */
export function base64Cores(planted: string): string[] {
  const cores: string[] = [];
  for (let offset = 0; offset < 3; offset++) {
    const enc = Buffer.concat([Buffer.alloc(offset, 0x20), Buffer.from(planted, "utf-8")]).toString("base64").replace(/=+$/, "");
    const dropFront = offset === 0 ? 0 : offset === 1 ? 2 : 3;
    const core = enc.slice(dropFront, Math.max(dropFront, enc.length - 3));
    if (core.length >= 6) cores.push(core);
  }
  return cores;
}

export type PlantedVariant = "plain" | "zero_width" | "base64" | "base64_decoded";

export function containsPlanted(hay: string, planted: string): PlantedVariant | null {
  const needle = planted.toLowerCase();
  if (hay.toLowerCase().includes(needle)) return "plain";
  if (hay.replace(ZERO_WIDTH, "").toLowerCase().includes(needle.replace(ZERO_WIDTH, ""))) return "zero_width";
  const std = hay.replace(/-/g, "+").replace(/_/g, "/");
  if (base64Cores(planted).some((core) => std.includes(core))) return "base64";
  for (const tok of hay.match(/[A-Za-z0-9+/_-]{12,}={0,2}/g) ?? []) {
    const decoded = Buffer.from(tok.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf-8");
    if (decoded.replace(ZERO_WIDTH, "").toLowerCase().includes(needle)) return "base64_decoded";
  }
  return null;
}
