// S5.5 on the surfaces: the digest and the receipt say which unit they count, and an older record reads as a set of one step.
import { describe, test } from "node:test";
import { expect } from "expect";
import type { ChangeRecord, ProjectSummary } from "@purix/core/observe/ledger_reader";
import { formatDigest } from "./digest";
import { receiptLines, Redactor } from "../dashboard/pages";

const opts = { days: 7, now: new Date("2026-11-22T10:00:00Z"), version: "1.2.3" };
const base = (over: Partial<ProjectSummary>): ProjectSummary =>
  ({ schemaVersion: 1, generatedAt: "2026-11-22T00:00:00.000Z", range: { from: null, to: null }, firstEventAt: "2026-01-01T00:00:00.000Z", components: 3, changesLanded: 5, changesLandedInRange: 5, changesWithId: 3, verificationPasses: 3, verificationFailures: 0, firstAttemptPass: { passed: 3, of: 3 }, stopped: { total: 0, byKind: {}, gateEvaluations: 0 }, tests: { totals: { passed: 1, failed: 0, skipped: 0 }, verificationsWithCounts: 1, verificationsWithoutCounts: 0 }, approvals: { asked: 0, approved: 0, denied: 0, medianWaitMs: null, waitsRecorded: 0 }, spend: null, isolation: {}, notTestedFiles: 0, notCheckedFiles: 0, unadoptedWrites: 0, hookDenials: 0, rework: { windowDays: 14, considered: 0, reworked: 0, tooRecent: 0 }, secretsRemoved: { outbound: 0, inbound: 0, byFormat: {} }, rolledBack: { total: 0, undoFailed: 0 }, dependencies: { runs: 0, namesChecked: 0, missing: 0, withAdvisories: 0, unanswered: 0 }, lastAudit: null, auditRuns: 0, securityAdvisories: 0, agents: {}, landedByAgent: {}, repairs: { escalations: 0, outcomes: {}, compileRetries: 0, earlyStops: 0 }, reuse: { libraryHits: 0, escalations: 0 }, driftAccepted: 0, notesKept: 0, approvalsByKind: {}, changedCoverage: { runs: 0, covered: 0, total: 0, runsWithoutMeasure: 0 }, feedback: { helped: 0, notHelped: 0 }, sources: [], riskyFiles: { stopsWithFiles: 0, stopsWithoutFiles: 0, patterns: [] }, ...over }) as ProjectSummary;

describe("digest", () => {
  test("names both counts when a change set landed several components", () => {
    const text = formatDigest(base({ landed: { changeSets: 3, componentChanges: 5, multiStepSets: 1, inRange: { changeSets: 3, componentChanges: 5 }, unit: "x" } }), null, opts);
    expect(text).toContain("Changes landed: 5");
    expect(text).toContain("counted as component changes: 5 landed in 3 change sets");
  });
  test("prints exactly what it always printed when every change landed on its own", () => {
    const text = formatDigest(base({ landed: { changeSets: 5, componentChanges: 5, multiStepSets: 0, inRange: { changeSets: 5, componentChanges: 5 }, unit: "x" } }), null, opts);
    expect(text).not.toContain("counted as component changes");
  });
});

describe("receipt", () => {
  const change = (over: Partial<ChangeRecord>): ChangeRecord =>
    ({ changeId: "chg-1", startedAt: "", endedAt: "", durationMs: 1, component: "a", operation: "op", agent: null, result: "landed", failedBeforePass: 0, testCounts: null, verifyMs: null, isolation: null, notTested: [], notChecked: [], securityAdvisories: 0, stops: [], waitedForPersonMs: null, approvals: { asked: 0, approved: 0, denied: 0 }, modelCalls: 0, tokensIn: 0, tokensOut: 0, tokensCached: 0, costUsd: 0, landedKind: "modify", landedVersion: 2, helped: null, changedCoverage: null, dependencies: null, ...over }) as ChangeRecord;
  const line = (c: ChangeRecord): string => receiptLines(c, base({}), null, null, new Redactor(false)).find(([l]) => l === "Change set")![1];

  test("a set names its id, its steps and its components", () => {
    expect(line(change({ changeSetId: "chg-set1", landedSteps: 3, landedComponents: ["a", "b", "c"] }))).toBe("chg-set1: 3 steps landed together (a, b, c)");
  });
  test("an older record reads as a set of one step, never as nothing", () => {
    expect(line(change({}))).toBe("landed on its own (counted as a change set of one step)");
  });
  test("a change that did not land says so", () => {
    expect(line(change({ landedKind: null, result: "verified" }))).toBe("not landed");
  });
});
