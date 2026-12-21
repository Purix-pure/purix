// src/cli/commands/receipt_still_valid.test.ts
//
// Session D, job 1: every receipt shown to a person says "still valid", "files changed since" or "cannot tell", from C2's freshness
// definition, checked against the real files. Real temp project, no mocks of the filesystem.
import { describe, test, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChangeRecord } from "@purix/core/observe/ledger_reader";
import { fingerprintText, COVERED_FILES_FIELD } from "@purix/core/state/fresh";
import { safeRmSync } from "@purix/core/platform/fs_retry";
import { receiptLines, validityLine, Redactor } from "../dashboard/pages";
import { receiptMarkdown } from "./receipt";

const change = (over: Partial<ChangeRecord>): ChangeRecord =>
  ({ changeId: "chg-1", startedAt: "", endedAt: "", durationMs: 1, component: "a", operation: "op", agent: null, result: "landed", failedBeforePass: 0, testCounts: null, verifyMs: null, isolation: null, notTested: [], notChecked: [], securityAdvisories: 0, stops: [], waitedForPersonMs: null, approvals: { asked: 0, approved: 0, denied: 0 }, modelCalls: 0, tokensIn: 0, tokensOut: 0, tokensCached: 0, costUsd: 0, landedKind: "modify", landedVersion: 2, helped: null, changedCoverage: null, dependencies: null, ...over }) as ChangeRecord;

describe("receipt still-valid line", () => {
  let root: string;
  beforeEach(() => { root = realpathSync(mkdtempSync(join(tmpdir(), "purix-receipt-valid-"))); mkdirSync(join(root, "src")); writeFileSync(join(root, "src", "a.ts"), "export const a = 1;\n"); });
  afterEach(() => { safeRmSync(root); });
  const withFp = (): ChangeRecord => change({ coveredFiles: { "src/a.ts": fingerprintText("export const a = 1;\n") } });

  test("unchanged file: still valid", () => {
    expect(validityLine(withFp(), root, new Redactor(false))).toMatch(/^still valid/);
  });
  test("the label flips when a covered file changes outside Purix", () => {
    writeFileSync(join(root, "src", "a.ts"), "export const a = 2;\n");
    expect(validityLine(withFp(), root, new Redactor(false))).toMatch(/^files changed since: src\/a\.ts/);
  });
  test("a receipt with no fingerprint says cannot tell", () => {
    expect(validityLine(change({}), root, new Redactor(false))).toMatch(/^cannot tell/);
  });
  test("no project folder given: cannot tell, never still valid", () => {
    expect(validityLine(withFp(), null, new Redactor(false))).toMatch(/^cannot tell/);
  });
  test("a change that did not land: not landed, no label word", () => {
    expect(validityLine(change({ landedKind: null, result: "verified" }), root, new Redactor(false))).toMatch(/^not landed/);
  });
  test("--redact aliases the file name instead of printing it", () => {
    writeFileSync(join(root, "src", "a.ts"), "changed\n");
    const text = validityLine(withFp(), root, new Redactor(true));
    expect(text).toMatch(/^files changed since/);
    expect(text).not.toContain("src/a.ts");
  });
  test("receiptLines carries the line, and says not checked when a caller gave none", () => {
    const lines = receiptLines(withFp(), { spend: null } as never, null, null, new Redactor(false), null, "still valid: x");
    expect(lines.find(([l]) => l === "Still valid?")?.[1]).toBe("still valid: x");
    const none = receiptLines(withFp(), { spend: null } as never, null, null, new Redactor(false));
    expect(none.find(([l]) => l === "Still valid?")?.[1]).toMatch(/^not checked/);
  });
  test("the Markdown receipt for a pull request carries the line", () => {
    const lines = receiptLines(withFp(), { spend: null } as never, null, null, new Redactor(false), null, "files changed since: src/a.ts");
    const md = receiptMarkdown({ change: withFp(), lines, chain: null, headHash: null, version: "x" });
    expect(md).toContain("Still valid?");
    expect(md).toContain("files changed since: src/a.ts");
  });
  test("uses the C2 receipt field name", () => { expect(COVERED_FILES_FIELD).toBe("covered_files"); });
});
