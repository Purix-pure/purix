// packages/cli/src/cli/json_schemas_snapshot.ts
//
// WP-3.6: the JSON Schema of every `--json` document, recorded in a committed file (json_schemas.snapshot.json), and the rule that compares the
// recorded schemas with the ones in code. Used by json_schemas.snapshot.test.ts. Nothing in the CLI imports this file.
//
// The rule (docs/OUTPUT_STABILITY.md): a script may depend on what the snapshot records. Within a version, ADDING is allowed (a new field, a new
// schema, a new enum value) and REMOVING or CHANGING is not (a field gone, a field's type changed, a field that was always present now optional,
// a type added to a union, a fixed value changed). A schema recorded here that is no longer in code is a removal.
//
// Writing the snapshot (after an intended addition, or an intended break that comes with a new version):
//   node --import tsx packages/cli/src/cli/json_schemas_snapshot.ts write
import { z } from "zod";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import * as schemas from "./json_schemas.js";

export type JsonSchemaNode = {
  type?: string | string[];
  const?: unknown;
  enum?: unknown[];
  anyOf?: JsonSchemaNode[];
  properties?: Record<string, JsonSchemaNode>;
  required?: string[];
  items?: JsonSchemaNode;
  [k: string]: unknown;
};
export type Snapshot = { note: string; schemas: Record<string, JsonSchemaNode> };

export const SNAPSHOT_PATH = join(import.meta.dirname, "json_schemas.snapshot.json");
export const SNAPSHOT_NOTE =
  "Recorded JSON Schema of every --json document (docs/OUTPUT_STABILITY.md). Generated: node --import tsx packages/cli/src/cli/json_schemas_snapshot.ts write. Do not edit by hand.";

/** Keys that never matter to a script reading the output. */
const IGNORED = new Set(["$schema", "description", "title", "default", "examples", "minimum", "maximum", "minLength", "maxLength", "pattern", "format", "additionalProperties", "$id"]);

function clean(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(clean);
  if (node && typeof node === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) if (!IGNORED.has(k)) out[k] = clean(v);
    return out;
  }
  return node;
}

/** Every document schema exported by json_schemas.ts (found by looking at the exports, so a new one is picked up without editing this file), keyed by its `schema` name. */
export function currentSchemas(): Record<string, JsonSchemaNode> {
  const out: Record<string, JsonSchemaNode> = {};
  for (const [exportName, value] of Object.entries(schemas)) {
    const shape = (value as { shape?: Record<string, unknown> }).shape;
    if (!shape || !("schema" in shape) || !("version" in shape)) continue; // not a document schema (a part, such as ObservabilityReportSchema)
    const js = clean(z.toJSONSchema(value as z.ZodType, { io: "output", unrepresentable: "any" })) as JsonSchemaNode;
    const name = js.properties?.schema?.const;
    if (typeof name !== "string") throw new Error(`json_schemas_snapshot: ${exportName} has no literal "schema" name`);
    if (name in out) throw new Error(`json_schemas_snapshot: two exports use the schema name ${name}`);
    out[name] = js;
  }
  return out;
}

/** Sorts object keys so the file is stable. Arrays keep their order, except `required`, which has none. */
function stable(node: unknown, key = ""): unknown {
  if (Array.isArray(node)) return key === "required" ? [...(node as string[])].sort() : node.map((n) => stable(n));
  if (node && typeof node === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(node as object).sort()) out[k] = stable((node as Record<string, unknown>)[k], k);
    return out;
  }
  return node;
}

export function buildSnapshot(): Snapshot {
  return stable({ note: SNAPSHOT_NOTE, schemas: currentSchemas() }) as Snapshot;
}

export function readSnapshot(path = SNAPSHOT_PATH): Snapshot {
  return JSON.parse(readFileSync(path, "utf8")) as Snapshot;
}

/** A node as a list of variants: a union (`anyOf`) is flattened and a type list (`["string","null"]`) is split, so both spellings compare the same. */
function variants(node: JsonSchemaNode): JsonSchemaNode[] {
  if (node.anyOf) return node.anyOf.flatMap(variants);
  if (Array.isArray(node.type)) return node.type.map((t) => ({ ...node, type: t }));
  return [node];
}

/** Why `next` does not keep what `old` promised, as a list of sentences; empty when it does. `path` names where we are. */
function breaks(old: JsonSchemaNode, next: JsonSchemaNode, path: string): string[] {
  const oldV = variants(old);
  const newV = variants(next);
  if (oldV.length !== newV.length) return [`${path}: the set of types changed (${oldV.map((v) => v.type ?? "any").join("|")} became ${newV.map((v) => v.type ?? "any").join("|")})`];
  const problems: string[] = [];
  for (const o of oldV) {
    // Each old variant needs a new variant of the same type that keeps its promises.
    const candidates = newV.filter((n) => n.type === o.type);
    if (candidates.length === 0) { problems.push(`${path}: type ${String(o.type ?? "any")} is gone (now ${newV.map((v) => v.type ?? "any").join("|")})`); continue; }
    const results = candidates.map((n) => variantBreaks(o, n, path));
    if (!results.some((r) => r.length === 0)) problems.push(...results[0]!);
  }
  return problems;
}

function variantBreaks(o: JsonSchemaNode, n: JsonSchemaNode, path: string): string[] {
  const problems: string[] = [];
  if (o.const !== undefined && JSON.stringify(o.const) !== JSON.stringify(n.const)) problems.push(`${path}: the fixed value ${JSON.stringify(o.const)} changed to ${JSON.stringify(n.const)}`);
  if (o.enum) {
    const keep = new Set((n.enum ?? []).map((v) => JSON.stringify(v)));
    if (n.const !== undefined) keep.add(JSON.stringify(n.const));
    for (const v of o.enum) if (!keep.has(JSON.stringify(v))) problems.push(`${path}: the value ${JSON.stringify(v)} is no longer allowed`);
  }
  if (o.type === "object") {
    const np = n.properties ?? {};
    const nreq = new Set(n.required ?? []);
    for (const [k, ov] of Object.entries(o.properties ?? {})) {
      const here = path === "" ? k : `${path}.${k}`;
      if (!(k in np)) { problems.push(`${here}: the field was removed`); continue; }
      problems.push(...breaks(ov, np[k]!, here));
      if ((o.required ?? []).includes(k) && !nreq.has(k)) problems.push(`${here}: the field was always present and is now optional`);
    }
  }
  if (o.type === "array" && o.items) {
    if (!n.items) problems.push(`${path}[]: the item type was removed`);
    else problems.push(...breaks(o.items, n.items, `${path}[]`));
  }
  return problems;
}

/** What a change from `recorded` to `current` removes or changes. Additions (a field, an enum value, a whole schema) are not listed. Empty means compatible. */
export function incompatibilities(recorded: Record<string, JsonSchemaNode>, current: Record<string, JsonSchemaNode>): string[] {
  const out: string[] = [];
  for (const [name, old] of Object.entries(recorded)) {
    const next = current[name];
    if (!next) { out.push(`${name}: the schema is recorded in the snapshot but is not in code`); continue; }
    out.push(...breaks(old, next, "").map((p) => `${name} ${p.replace(/^: /, "")}`));
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && process.argv[2] === "write") {
  writeFileSync(SNAPSHOT_PATH, `${JSON.stringify(buildSnapshot(), null, 2)}\n`);
  console.log(`wrote ${SNAPSHOT_PATH}`);
}
