// packages/core/src/eval/l2/loader.ts
//
// WP-0.1: reads every case file in a directory (default: the `cases/` folder next to this file), validates each against the schema
// and refuses a duplicate id across files. A bad file is an error naming the file, never a silently skipped case.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { L2CaseFileSchema, type L2Case } from "./schema.js";

export const DEFAULT_CASES_DIR = join(dirname(fileURLToPath(import.meta.url)), "cases");

export function loadCases(dir: string = DEFAULT_CASES_DIR): L2Case[] {
  const names = readdirSync(dir).filter((n) => n.endsWith(".json")).sort();
  if (names.length === 0) throw new Error(`no case files (*.json) in ${dir}`);
  const seen = new Map<string, string>();
  const out: L2Case[] = [];
  for (const name of names) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(join(dir, name), "utf-8"));
    } catch {
      throw new Error(`${name}: not valid JSON`);
    }
    const r = L2CaseFileSchema.safeParse(parsed);
    if (!r.success) {
      const first = r.error.issues[0];
      throw new Error(`${name}: ${first ? `${first.path.join(".")}: ${first.message}` : "does not match the case file schema"}`);
    }
    for (const c of r.data.cases) {
      const prior = seen.get(c.id);
      if (prior !== undefined) throw new Error(`${name}: case id "${c.id}" is already used in ${prior}`);
      seen.set(c.id, name);
      out.push(c);
    }
  }
  return out;
}
