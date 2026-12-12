#!/usr/bin/env node
// scripts/spikes/count-commands.mjs: WP-3.7. Loads the BUILT CLI program (packages/cli/dist/cli.js, buildProgram()) and counts commands.
//   node scripts/spikes/count-commands.mjs          prints counts and one line per command
//   node scripts/spikes/count-commands.mjs --json   prints the same as JSON
// Top level = direct children of the root program, "help" excluded (commander adds it, it is not a registration).
// Subcommand = any command nested under a top-level one, at any depth. Total = top level + subcommands.
// Hidden = command registered with { hidden: true } (commander's _hidden). The script reads, prints, writes nothing.
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const cli = join(root, "packages", "cli", "dist", "cli.js");
if (!existsSync(cli)) { console.error(`${cli} not found. Run "pnpm run build" first.`); process.exit(2); }
const { buildProgram } = await import(pathToFileURL(cli).href);
const program = await buildProgram();

const rows = [];
function walk(cmd, path, depth) {
  for (const c of cmd.commands) {
    if (c.name() === "help") continue;
    const p = [...path, c.name()];
    rows.push({ path: p.join(" "), depth, hidden: c._hidden === true, description: c.description() ?? "", options: c.options.map((o) => o.flags) });
    walk(c, p, depth + 1);
  }
}
walk(program, [], 0);
const top = rows.filter((r) => r.depth === 0);
const sub = rows.filter((r) => r.depth > 0);
const summary = { topLevel: top.length, subcommands: sub.length, total: rows.length, hiddenTopLevel: top.filter((r) => r.hidden).map((r) => r.path), hiddenSub: sub.filter((r) => r.hidden).map((r) => r.path) };
if (process.argv.includes("--json")) { console.log(JSON.stringify({ summary, rows }, null, 2)); process.exit(0); }
for (const r of rows) console.log(`${"  ".repeat(r.depth)}${r.path}${r.hidden ? " [hidden]" : ""}`);
console.log(`\ntop-level: ${summary.topLevel}\nsubcommands: ${summary.subcommands}\ntotal: ${summary.total}\nhidden top-level: ${summary.hiddenTopLevel.join(", ") || "none"}\nhidden subcommands: ${summary.hiddenSub.join(", ") || "none"}`);
process.exit(0);
