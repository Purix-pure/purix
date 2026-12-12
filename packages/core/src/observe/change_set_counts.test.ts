// S5.5: sets and components are counted separately, from the audit chain, and an old record reads as a set of one step.
import { describe, it } from "node:test";
import { expect } from "expect";
import { dirname } from "node:path";
import { isolateCwdForFile } from "../test-support/isolated_cwd.js";
import { getDbFilePath } from "../manifest/store.js";
import { appendAuditRecord, readAuditChain, verifyAuditRows } from "../security/audit_tamper_evidence.js";
import { recordLandedChange, recordLandedChangeSet } from "../state/landed_change.js";
import { withChange } from "./change_context.js";
import { openLedger } from "./ledger_reader.js";

isolateCwdForFile();

describe("change sets in the ledger", () => {
  it("counts landed record both ways, never shows an old record as zero, and keeps the chain valid", () => {
    // Two changes recorded the way every release before change sets recorded them: no id in the audit record.
    appendAuditRecord({ event: "component_change", kind: "modify", component_id: "old-a", version: 2, sync_hash: "h", operation: "op", source: null });
    withChange(() => recordLandedChange({ kind: "modify", component_id: "old-b", version: 2, sync_hash: "h", operation: "op", source: "agent-x" }), "chg-oldsingle01");

    // One set of three steps.
    withChange(() => {
      ["a", "b", "c"].forEach((c, i) => recordLandedChange({ kind: "modify", component_id: c, version: 2, sync_hash: "h", operation: "op", source: "agent-x", change_set_id: "chg-threestep01", step: i + 1, steps: 3 }));
      recordLandedChangeSet({ change_set_id: "chg-threestep01", components: ["a", "b", "c"] });
    }, "chg-threestep01");

    const p = getDbFilePath();
    const ledger = openLedger(dirname(p!))!;
    const s = ledger.summary();
    expect(s.changesLanded).toBe(5); // components: unchanged meaning
    expect(s.landed!.componentChanges).toBe(5);
    expect(s.landed!.changeSets).toBe(3); // two old singles + one set
    expect(s.landed!.multiStepSets).toBe(1);
    expect(s.landed!.inRange).toEqual({ changeSets: 3, componentChanges: 5 });
    expect(s.landed!.unit).toMatch(/set of one step/);

    const set = ledger.change("chg-threestep01")!;
    expect([set.changeSetId, set.landedSteps, set.landedComponents, set.result]).toEqual(["chg-threestep01", 3, ["a", "b", "c"], "landed"]);
    const single = ledger.change("chg-oldsingle01")!;
    expect([single.changeSetId, single.landedSteps]).toEqual([null, 1]);
    ledger.close();

    const { rows, checkpoint } = readAuditChain();
    expect(verifyAuditRows(rows, checkpoint).valid).toBe(true);
  });

  it("a change recorded outside a set is a set of one step", () => {
    withChange(() => recordLandedChange({ kind: "modify", component_id: "x", version: 2, operation: "op" }) && undefined, "chg-landedone01");
    const ledger = openLedger(dirname(getDbFilePath()!))!;
    expect(ledger.change("chg-landedone01")!.landedSteps).toBe(1);
    ledger.close();
  });
});
