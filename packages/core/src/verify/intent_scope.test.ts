// S2.11 remainder (round 3, session G): the touched files against the stated intent. Deterministic word matching only; a model never
// decides. These tests failed first, when intent_scope.ts did not exist.
import { describe, test } from "node:test";
import { expect } from "expect";
import { compareIntentToFiles, intentWords, formatIntentScope, surpriseStopEnabled } from "./intent_scope.js";

const f = (path: string, before: string | null, after: string | null) => ({ path, before, after });

describe("intentWords", () => {
  test("splits camelCase, snake_case, kebab-case and paths, lowercases, drops stop words and short words", () => {
    const w = intentWords("Raise the retryLimit in billing_service and fix the rate-limiter (src/api/users.ts)");
    for (const x of ["raise", "retry", "limit", "billing", "service", "rate", "limiter", "users"]) expect(w.has(x)).toBe(true);
    for (const x of ["the", "in", "and", "fix"]) expect(w.has(x)).toBe(false);
  });
  test("a plural and its singular match", () => {
    expect(intentWords("update the users table").has("user")).toBe(true);
  });
});

describe("compareIntentToFiles", () => {
  const own = ["billing.ts"];
  test("a file outside the component that the intent names by path word is explained", () => {
    const r = compareIntentToFiles({ intent: "raise the limit in billing and the shared config", files: [f("billing.ts", "a", "b"), f("config/settings.ts", "x", "y")], componentFiles: own });
    expect(r.unexplained).toEqual([]);
    expect(r.explained).toEqual(["config/settings.ts"]);
  });
  test("a file outside the component that the intent never mentions, by path or by what changed in it, is unexplained", () => {
    const r = compareIntentToFiles({ intent: "raise the limit", files: [f("billing.ts", "a", "b"), f("auth/session.ts", "export const ttl = 1;\n", "export const ttl = 2;\n")], componentFiles: own });
    expect(r.unexplained).toEqual(["auth/session.ts"]);
  });
  test("an identifier that changed in the file can explain it (the word is in the intent)", () => {
    const r = compareIntentToFiles({ intent: "raise the retry limit", files: [f("billing.ts", "a", "b"), f("util/net.ts", "export const retryLimit = 1;\n", "export const retryLimit = 2;\n")], componentFiles: own });
    expect(r.unexplained).toEqual([]);
  });
  test("the component's own files are never judged, and neither is an unchanged file", () => {
    const r = compareIntentToFiles({ intent: "do something unrelated", files: [f("billing.ts", "a", "b"), f("other.ts", "same", "same")], componentFiles: own });
    expect(r.unexplained).toEqual([]);
    expect(r.explained).toEqual([]);
  });
  test("a test file of the component is not a surprise", () => {
    const r = compareIntentToFiles({ intent: "raise the limit", files: [f("billing.ts", "a", "b"), f("billing.test.ts", null, "t")], componentFiles: own });
    expect(r.unexplained).toEqual([]);
  });
  test("an empty intent explains nothing and flags nothing it cannot judge", () => {
    const r = compareIntentToFiles({ intent: "  ", files: [f("billing.ts", "a", "b"), f("x/y.ts", "a", "b")], componentFiles: own });
    expect(r.unexplained).toEqual([]);
    expect(r.notJudged).toBe(true);
  });
  test("the note says what was compared and that it is word matching", () => {
    const r = compareIntentToFiles({ intent: "raise the limit", files: [f("billing.ts", "a", "b"), f("auth/session.ts", "a", "b")], componentFiles: own });
    const lines = formatIntentScope(r);
    expect(lines.join("\n")).toContain("[intent_scope]");
    expect(lines.join("\n")).toContain("auth/session.ts");
    expect(lines.join("\n")).toContain("word match");
  });
});

describe("the human stop is off by default", () => {
  test("no setting means off; only the boolean true or the string true turns it on", () => {
    expect(surpriseStopEnabled(undefined)).toBe(false);
    expect(surpriseStopEnabled(false)).toBe(false);
    expect(surpriseStopEnabled("no")).toBe(false);
    expect(surpriseStopEnabled(true)).toBe(true);
    expect(surpriseStopEnabled("true")).toBe(true);
  });
});

import { holdForUnexplainedFiles } from "./intent_scope.js";
describe("holdForUnexplainedFiles", () => {
  const auto = { action: "auto_commit" as const, reason: "confident" };
  test("off: the decision is returned unchanged", () => {
    expect(holdForUnexplainedFiles(auto, ["a.ts"], false)).toBe(auto);
  });
  test("on with an unexplained file: a person must approve, and the reason names the file", () => {
    const d = holdForUnexplainedFiles(auto, ["auth/session.ts"], true);
    expect(d.action).toBe("human_confirm");
    expect(d.reason).toContain("auth/session.ts");
  });
  test("on with nothing unexplained: unchanged", () => {
    expect(holdForUnexplainedFiles(auto, [], true)).toBe(auto);
  });
  test("an abort is never lowered, and an existing confirm keeps its own reason", () => {
    const abort = { action: "abort" as const, reason: "low confidence" };
    expect(holdForUnexplainedFiles(abort, ["a.ts"], true)).toBe(abort);
    const d = holdForUnexplainedFiles({ action: "human_confirm" as const, reason: "contract" }, ["a.ts"], true);
    expect(d.reason).toContain("also: contract");
  });
});
