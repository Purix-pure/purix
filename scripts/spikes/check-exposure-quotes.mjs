// WP-5.1: checks that every `file:line` `quote` pair in docs/MCP_RESULT_EXPOSURE.md is really on that line.
// Reads files only. Run from the repository root: node scripts/spikes/check-exposure-quotes.mjs [doc]
import { readFileSync, existsSync } from "node:fs";

const doc = process.argv[2] ?? "docs/MCP_RESULT_EXPOSURE.md";
const text = readFileSync(doc, "utf-8");

function resolvePath(ref) {
  if (ref === "server.ts") return "packages/mcp-server/src/server.ts";
  if (ref.startsWith("core/")) return `packages/core/src/${ref.slice(5)}`;
  if (ref.startsWith("mcp-server/")) return `packages/mcp-server/src/${ref.slice(11)}`;
  return ref;
}

// `path:line` then, after optional spaces, a code span (a backtick inside a quote is written \`).
const pair = /`([\w./-]+\.(?:ts|mjs)):(\d+)`\s*(?:—\s*)?`((?:\\`|[^`])+)`/g;
const refOnly = /`([\w./-]+\.(?:ts|mjs)):(\d+(?:-\d+)?)`/g;

const cache = new Map();
const lines = (p) => {
  if (!cache.has(p)) cache.set(p, existsSync(p) ? readFileSync(p, "utf-8").split(/\r?\n/) : null);
  return cache.get(p);
};

let checked = 0;
const bad = [];
for (const m of text.matchAll(pair)) {
  const [, ref, lineNo, rawQuote] = m;
  const file = resolvePath(ref);
  const src = lines(file);
  const quote = rawQuote.replace(/\\`/g, "`").replace(/(\.\.\.|…)$/, "").trim();
  if (!src) { bad.push(`${ref}:${lineNo}: file not found (${file})`); continue; }
  const line = src[Number(lineNo) - 1];
  if (line === undefined) { bad.push(`${ref}:${lineNo}: no such line`); continue; }
  checked++;
  if (!line.includes(quote)) bad.push(`${ref}:${lineNo}: quote not on that line\n   quote: ${quote}\n   line:  ${line.trim()}`);
}
const withQuote = new Set([...text.matchAll(pair)].map((m) => `${m[1]}:${m[2]}`));
const refsWithoutQuote = [...new Set([...text.matchAll(refOnly)].map((m) => `${m[1]}:${m[2]}`))].filter((r) => !withQuote.has(r));

console.log(`check-exposure-quotes: ${checked} quotes checked, ${bad.length} mismatched.`);
for (const b of bad) console.log(` MISMATCH ${b}`);
if (refsWithoutQuote.length) console.log(`References with no quote on the same reference (not checked): ${refsWithoutQuote.join(", ")}`);
process.exit(bad.length ? 1 : 0);
