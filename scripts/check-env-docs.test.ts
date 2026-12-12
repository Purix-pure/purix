// scripts/check-env-docs.test.ts: run with `pnpm run env-docs-check:test`.
import { describe, it } from "node:test";
import { expect } from "expect";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { envNamesInSource, namesFromEnvModule, snapshotNamesInSource, undocumented } from "./check-env-docs.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("envNamesInSource", () => {
  it("finds dotted and bracketed reads, ignores comments and other objects", () => {
    const src = 'const a = process.env.PURIX_A; const b = process.env["PURIX_B"]; // process.env.PURIX_C\nconst c = other.env.PURIX_D; const d = process.env[name];';
    expect(envNamesInSource(src).sort()).toEqual(["PURIX_A", "PURIX_B"]);
  });
});
describe("namesFromEnvModule", () => {
  it("reads the two tuples in platform/env.ts", () => {
    const src = 'export const PURIX_ENV = [\n "PURIX_X",\n "PURIX_Y",\n] as const;\nexport const AMBIENT_ENV = ["CI", "HOME"] as const;';
    expect(namesFromEnvModule(src).sort()).toEqual(["CI", "HOME", "PURIX_X", "PURIX_Y"]);
  });
});
describe("undocumented", () => {
  it("lists a name that is not written in backticks in the doc", () => {
    expect(undocumented(["PURIX_A", "PURIX_B"], "uses `PURIX_A` and PURIX_B plain")).toEqual(["PURIX_B"]);
  });
  it("is empty when every name is documented", () => {
    expect(undocumented(["PURIX_A"], "| `PURIX_A` | x |")).toEqual([]);
  });
});

describe("snapshotNamesInSource (H-4)", () => {
  it("finds a PURIX_ name read as a property of any object, dotted or bracketed", () => {
    const src = 'const a = env.PURIX_A; const b = source["PURIX_B"]; const c = opts.env?.PURIX_C; const d = process.env.PURIX_D;';
    expect(snapshotNamesInSource(src).sort()).toEqual(["PURIX_A", "PURIX_B", "PURIX_C", "PURIX_D"]);
  });
  it("ignores comments, names that do not start with PURIX_, and names built at run time", () => {
    const src = '// env.PURIX_X\n/* env.PURIX_Y */ const a = env.PATH; const b = env[name]; const c = env[`PURIX_TIER_${call}`]; const d = "PURIX_Z";';
    expect(snapshotNamesInSource(src)).toEqual([]);
  });
});
describe("the real tree (H-4)", () => {
  const config = readFileSync(join(root, "packages/core/src/llm/context/config.ts"), "utf-8");
  const doc = readFileSync(join(root, "docs/ENVIRONMENT.md"), "utf-8");
  const six = ["PURIX_CONTEXT_FOCUSED_MAX_TOKENS", "PURIX_CONTEXT_FULL_MAX_TOKENS", "PURIX_CONTEXT_NEIGHBOR_MAX_TOKENS", "PURIX_CONTEXT_PACK", "PURIX_PROJECT_CONTEXT", "PURIX_PROJECT_CONTEXT_MAX_TOKENS"];
  it("finds the six variables context/config.ts reads from its snapshot", () => {
    expect(snapshotNamesInSource(config).sort()).toEqual(six);
  });
  it("they are all in docs/ENVIRONMENT.md, and the check names one of them when its row is removed", () => {
    expect(undocumented(six, doc)).toEqual([]);
    const withoutRow = doc.split("\n").filter((l) => !l.includes("`PURIX_CONTEXT_PACK`")).join("\n");
    expect(undocumented(snapshotNamesInSource(config), withoutRow)).toEqual(["PURIX_CONTEXT_PACK"]);
  });
});
