// src/state/receipt_label.test.ts
//
// Session D, job 1. The label a person sees on a receipt comes from C2's one freshness definition (state/fresh.ts) and nothing else.
import { describe, test } from "node:test";
import { expect } from "expect";
import { receiptLabel, RECEIPT_LABELS } from "./receipt_label";
import { COVERED_FILES_FIELD, fingerprintText, type ProjectState } from "./fresh";

const state = (files: Record<string, string>): ProjectState => ({ readFile: (p) => (p in files ? files[p]! : null) });
const covered = (files: Record<string, string>) => Object.fromEntries(Object.entries(files).map(([p, t]) => [p, fingerprintText(t)]));

describe("receiptLabel", () => {
  test("every covered file unchanged: still valid", () => {
    const l = receiptLabel({ landed: true, coveredFiles: covered({ "a.ts": "a", "b.ts": "b" }) }, state({ "a.ts": "a", "b.ts": "b" }));
    expect(l.label).toBe("still valid");
    expect(l.files).toEqual([]);
    expect(l.text).toContain("2 files");
  });
  test("one file edited after the change: files changed since, and it names the file", () => {
    const l = receiptLabel({ landed: true, coveredFiles: covered({ "a.ts": "a", "b.ts": "b" }) }, state({ "a.ts": "a", "b.ts": "b edited" }));
    expect(l.label).toBe("files changed since");
    expect(l.files).toEqual(["b.ts"]);
    expect(l.text).toContain("b.ts");
  });
  test("the label flips when the file changes, with the same receipt", () => {
    const r = { landed: true, coveredFiles: covered({ "a.ts": "v1" }) };
    expect(receiptLabel(r, state({ "a.ts": "v1" })).label).toBe("still valid");
    expect(receiptLabel(r, state({ "a.ts": "v2" })).label).toBe("files changed since");
  });
  test("a file that is gone also reads as files changed since, and says so", () => {
    const l = receiptLabel({ landed: true, coveredFiles: covered({ "a.ts": "a" }) }, state({}));
    expect(l.label).toBe("files changed since");
    expect(l.text).toContain("gone");
  });
  test("no fingerprint (old receipt, or not a checked change): cannot tell, never still valid", () => {
    for (const cf of [undefined, null, {}, [], "x", { "a.ts": 5 }]) {
      const l = receiptLabel({ landed: true, coveredFiles: cf }, state({ "a.ts": "a" }));
      expect(l.label).toBe("cannot tell");
      expect(l.text).toContain("no file fingerprint");
    }
  });
  test("project folder not readable here: cannot tell, never still valid", () => {
    const l = receiptLabel({ landed: true, coveredFiles: covered({ "a.ts": "a" }) }, null);
    expect(l.label).toBe("cannot tell");
    expect(l.text).toContain("could not be read");
  });
  test("a change that did not land has nothing to check, and gets no label from the set", () => {
    const l = receiptLabel({ landed: false, coveredFiles: undefined }, state({}));
    expect(l.label).toBeNull();
    expect(l.text).toContain("not landed");
  });
  test("the label set is exactly the three words", () => {
    expect([...RECEIPT_LABELS]).toEqual(["still valid", "files changed since", "cannot tell"]);
  });
  test("a long list of files is shortened", () => {
    const names = ["a", "b", "c", "d", "e"].map((x) => `${x}.ts`);
    const l = receiptLabel({ landed: true, coveredFiles: covered(Object.fromEntries(names.map((n) => [n, "1"]))) }, state(Object.fromEntries(names.map((n) => [n, "2"]))));
    expect(l.files).toHaveLength(5);
    expect(l.text).toContain("2 more");
  });
  test("uses the C2 field name, so the receipt and the guard cannot drift apart", () => {
    expect(COVERED_FILES_FIELD).toBe("covered_files");
  });
});
