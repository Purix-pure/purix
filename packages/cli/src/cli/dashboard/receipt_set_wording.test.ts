// R8-X item N1b wording: a receipt for a set must not take its judgment from the set's last step.
import { describe, it } from "node:test";
import { expect } from "expect";
import { reworkForReceipt, reworkWords } from "./pages.js";

const never = () => { throw new Error("must not judge a multi-step set on one step"); };

describe("the rework line of a receipt for a change set", () => {
  it("says a set of several steps is not judged as a whole, whatever its last step was", () => {
    for (const lastKind of ["untrack", "adopt", "create", "modify"]) {
      void lastKind;
      const r = reworkForReceipt({ changeSetId: "cs_1", landedSteps: 3 }, never);
      expect(reworkWords(r)).toMatch(/change set of 3 steps/);
      expect(reworkWords(r)).not.toMatch(/untrack|adopt|starts or ends/);
    }
  });
  it("judges a set of one step, and a change that landed on its own, as before", () => {
    const judged = { state: "none_in_window", windowDays: 14 } as const;
    expect(reworkForReceipt({ changeSetId: "cs_1", landedSteps: 1 }, () => judged)).toBe(judged);
    expect(reworkForReceipt({ changeSetId: null, landedSteps: 1 }, () => judged)).toBe(judged);
    expect(reworkForReceipt({ landedSteps: 0 }, () => null)).toBeNull();
  });
});
