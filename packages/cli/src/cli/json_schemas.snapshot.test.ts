// WP-3.6: the output stability test. The JSON Schema of every `--json` document (derived from the Zod schemas in json_schemas.ts) is recorded in
// json_schemas.snapshot.json. This test fails when a recorded field is removed or its type changes, when a recorded schema is gone from code, and
// when a fixed value (the `schema` name, the `version`) changes. It does NOT fail when a field, an enum value or a whole schema is added.
// The schemas are found by iterating the exports of json_schemas.ts, so a schema another change adds needs no edit here.
//
// Commands with NO schema in json_schemas.ts (so nothing is recorded for them): check, doctor, digest, provider list and provider status (their Zod
// schemas live only in json_output.process.test.ts) and `status --json` (a bare array of manifest entries, no envelope). See docs/OUTPUT_STABILITY.md.
import { describe, it } from "node:test";
import { expect } from "expect";
import { buildSnapshot, currentSchemas, incompatibilities, readSnapshot, type JsonSchemaNode } from "./json_schemas_snapshot.js";

const objectDoc = (props: Record<string, JsonSchemaNode>, required = Object.keys(props)): JsonSchemaNode => ({ type: "object", properties: props, required });
const str: JsonSchemaNode = { type: "string" };

describe("the rule, on small schemas", () => {
  const base = { "purix.x": objectDoc({ a: str, n: { type: "integer" }, list: { type: "array", items: objectDoc({ k: str }) }, s: { type: "string", enum: ["one", "two"] }, maybe: { anyOf: [str, { type: "null" }] } }) };

  it("the same schema is compatible", () => expect(incompatibilities(base, structuredClone(base))).toEqual([]));

  it("adding a field, an enum value, a field to an item and a whole new schema is allowed", () => {
    const next = structuredClone(base) as Record<string, JsonSchemaNode>;
    const d = next["purix.x"]!;
    d.properties!.extra = str;
    d.required = [...(d.required ?? []), "extra"];
    d.properties!.s = { type: "string", enum: ["one", "two", "three"] };
    d.properties!.list!.items!.properties!.more = str;
    next["purix.y"] = objectDoc({ z: str });
    expect(incompatibilities(base, next)).toEqual([]);
  });

  it("removing a field fails, at the top, in an array item and on a nested object", () => {
    const top = structuredClone(base) as Record<string, JsonSchemaNode>;
    delete top["purix.x"]!.properties!.a;
    expect(incompatibilities(base, top)).toEqual(["purix.x a: the field was removed"]);
    const item = structuredClone(base) as Record<string, JsonSchemaNode>;
    delete item["purix.x"]!.properties!.list!.items!.properties!.k;
    expect(incompatibilities(base, item)).toEqual(["purix.x list[].k: the field was removed"]);
  });

  it("a type change fails: integer to string, a type added to a union, a nullable made not null", () => {
    const t1 = structuredClone(base) as Record<string, JsonSchemaNode>;
    t1["purix.x"]!.properties!.n = str;
    expect(incompatibilities(base, t1)[0]).toContain("purix.x n: type integer is gone");
    const t2 = structuredClone(base) as Record<string, JsonSchemaNode>;
    t2["purix.x"]!.properties!.a = { anyOf: [str, { type: "null" }] };
    expect(incompatibilities(base, t2)[0]).toContain("purix.x a: the set of types changed");
    const t3 = structuredClone(base) as Record<string, JsonSchemaNode>;
    t3["purix.x"]!.properties!.maybe = str;
    expect(incompatibilities(base, t3)[0]).toContain("purix.x maybe: the set of types changed");
  });

  it("a type list and an anyOf of the same types are the same thing", () => {
    const next = structuredClone(base) as Record<string, JsonSchemaNode>;
    next["purix.x"]!.properties!.maybe = { type: ["string", "null"] };
    expect(incompatibilities(base, next)).toEqual([]);
  });

  it("a field that was always present and is now optional fails; the reverse is allowed", () => {
    const opt = structuredClone(base) as Record<string, JsonSchemaNode>;
    opt["purix.x"]!.required = ["n", "list", "s", "maybe"];
    expect(incompatibilities(base, opt)).toEqual(["purix.x a: the field was always present and is now optional"]);
    expect(incompatibilities(opt, base)).toEqual([]);
  });

  it("an enum value that is no longer allowed, and a changed fixed value (the schema name, the version), fail", () => {
    const e = structuredClone(base) as Record<string, JsonSchemaNode>;
    e["purix.x"]!.properties!.s = { type: "string", enum: ["one"] };
    expect(incompatibilities(base, e)).toEqual(['purix.x s: the value "two" is no longer allowed']);
    const withVersion = { "purix.v": objectDoc({ version: { type: "number", const: 1 } }) };
    const bumped = structuredClone(withVersion) as Record<string, JsonSchemaNode>;
    bumped["purix.v"]!.properties!.version = { type: "number", const: 2 };
    expect(incompatibilities(withVersion, bumped)).toEqual(["purix.v version: the fixed value 1 changed to 2"]);
  });

  it("a schema in the snapshot that is missing in code fails", () => {
    const next = structuredClone(base) as Record<string, JsonSchemaNode>;
    delete next["purix.x"];
    expect(incompatibilities(base, next)).toEqual(["purix.x: the schema is recorded in the snapshot but is not in code"]);
  });
});

describe("the committed snapshot against the code", () => {
  const recorded = readSnapshot().schemas;
  const current = currentSchemas();

  it("records at least the schemas that existed when it was written, and every one is an envelope document", () => {
    expect(Object.keys(recorded).length).toBeGreaterThanOrEqual(18);
    for (const [name, js] of Object.entries(recorded)) {
      expect(Object.keys(js.properties ?? {})).toEqual(expect.arrayContaining(["schema", "version", "exitCode", "exitWord"]));
      expect(js.properties!.schema!.const).toBe(name);
    }
  });

  it("no recorded field was removed or changed its type, and no recorded schema is missing from code", () => {
    expect(incompatibilities(recorded, current)).toEqual([]);
  });

  it("the code can write the snapshot it has: the schemas it has now are compatible with themselves (the writer and the rule agree)", () => {
    expect(incompatibilities(buildSnapshot().schemas, current)).toEqual([]);
  });
});
