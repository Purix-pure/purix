// H-8 (round 2, session 5): the characters-per-token figure has ONE definition, CHARS_PER_TOKEN in tokens.ts. Before this, the eval harness
// carried three more copies (a private constant and two literals), so a calibration (WP-1.4) would have moved the context budget but not the
// eval's cost estimate or its dry runs. This holds the three eval files to the one definition. It does not pin the value: WP-1.4 may change it.
import { describe, it } from "node:test";
import { expect } from "expect";
import { readFileSync } from "node:fs";
import { CHARS_PER_TOKEN, estimateTokens } from "./tokens.js";
import { estimateCostUsd } from "../../eval/runner.js";

const EVAL_FILES = ["../../eval/runner.ts", "../../eval/dry.ts", "../../eval/l2/dry.ts"];

const code = (rel: string): string =>
  readFileSync(new URL(rel, import.meta.url), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:\\])\/\/[^\n]*/g, "$1");

describe("one definition of characters per token", () => {
  for (const rel of EVAL_FILES) {
    it(`${rel.replace("../../", "")} imports it and writes no 3.5 of its own`, () => {
      const src = code(rel);
      expect(src).toMatch(/import \{ CHARS_PER_TOKEN \} from "(\.\.\/)+llm\/context\/tokens\.js";/);
      expect(src).not.toMatch(/\b3\.5\b/);
      expect(src).not.toMatch(/const CHARS_PER_TOKEN\b/);
    });
  }

  it("the eval's cost estimate moves with the constant (35 characters of prompt, priced at 1 USD per million input tokens)", () => {
    const usd = estimateCostUsd({ system: "x".repeat(20), user: "y".repeat(15) }, { input: 1, output: 0 }, 0);
    expect(usd).toBeCloseTo(35 / CHARS_PER_TOKEN / 1e6, 15);
  });

  it("the context estimate uses the same figure", () => {
    expect(estimateTokens("x".repeat(70))).toBe(Math.ceil(70 / CHARS_PER_TOKEN));
    expect(estimateTokens("")).toBe(0);
  });
});
