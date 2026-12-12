// S2.13 (round 5, N2): a coverage block that a waiver or a one-run override let through is shown on every summary, and is never a clean pass.
import { describe, it } from "node:test";
import { expect } from "expect";
import { buildProtectionSummary, formatProtectionSummary } from "./protection_summary.js";
import { round3Facts } from "./review_stage.js";
import type { PassedVerification } from "./change_set_verify.js";

const base = { verificationPassed: true, isolation: "bubblewrap", changedPaths: ["a.ts"], testIntegrityFlagged: false, changedLineCoverage: 0.4, coveragePolicy: { policy: "block" as const, minimum: 0.9 } };
const MESSAGE = "The coverage policy would have stopped this change; it was accepted for this run with a recorded reason (release freeze). Not a pass: Changed lines no test ran: a.ts:3,4.";

describe("coverageAccepted on the protection summary", () => {
  it("prints who accepted the block and why, as a line of its own under the summary", () => {
    const lines = formatProtectionSummary(buildProtectionSummary({ ...base, coverageAccepted: MESSAGE }));
    expect(lines.some((l) => l.includes("release freeze") && l.includes("Not a pass"))).toBe(true);
  });
  it("the measured figure no longer reads as one the policy was happy with", () => {
    const s = buildProtectionSummary({ ...base, coverageAccepted: MESSAGE });
    const line = s.checked.find((l) => l.includes("of changed lines ran in a test"))!;
    expect(line).toContain("40% of changed lines ran in a test");
    expect(line).toMatch(/below the minimum.*accepted/);
  });
  it("without an accepted block the line is the one it always was", () => {
    const s = buildProtectionSummary(base);
    expect(s.checked).toContain("40% of changed lines ran in a test (policy: block, minimum 90%)");
    expect(formatProtectionSummary(s).join("\n")).not.toMatch(/would have stopped/);
  });
});

describe("round3Facts carries the accepted block from the verification result", () => {
  const verification = (cd: unknown): PassedVerification => ({ status: "pass", isolation: "none", ...(cd ? { coverageDecision: cd } : {}) }) as PassedVerification;
  const run = (v: PassedVerification | undefined) => round3Facts({ baseDir: process.cwd(), componentId: "x", verification: v, files: [] });
  it("sets it when the policy would have blocked and something let it through", () => {
    expect(run(verification({ policy: "block", action: "warn", wouldHaveBlocked: true, linesNoTestRan: 2, measuredLines: 5, notMeasured: [], message: MESSAGE })).coverageAccepted).toBe(MESSAGE);
  });
  it("does not set it for an ordinary warning (those are already shown as 'changed lines no test ran')", () => {
    expect(run(verification({ policy: "warn", action: "warn", linesNoTestRan: 2, measuredLines: 5, notMeasured: [], message: "Changed lines no test ran: a.ts:3. Information only." })).coverageAccepted).toBeUndefined();
    expect(run(verification(undefined)).coverageAccepted).toBeUndefined();
    expect(run(undefined).coverageAccepted).toBeUndefined();
  });
});
