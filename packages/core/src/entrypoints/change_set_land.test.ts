// S5.9: the seam between the front door and the code that lands a verified change set.
import { describe, test } from "node:test";
import { expect } from "expect";
import { createChangeSetLander, landVerifiedSet, type ChangeSetLander } from "./change_set_land.js";
import type { VerifiedChangeSet } from "./change_set.js";
import type { LandChangeSetResult } from "../manifest/commit_change_set.js";

const modifyItem = (stepId: string, componentId: string) => ({ kind: "modify" as const, stepId, params: { componentId } as never });

function fakeSet(over: Partial<VerifiedChangeSet> = {}): VerifiedChangeSet {
  return {
    changeSetId: "cs_test1",
    steps: [],
    decision: { action: "human_confirm", reason: "x", perStep: [], decidedBy: [], floor: { hit: false } as never, injectionHeld: false },
    verification: undefined,
    verifyCalls: 1,
    verifyMs: 1,
    diff: { text: "" } as never,
    landing: [modifyItem("s1", "a"), modifyItem("s2", "b")],
    estimate: {} as never,
    injectionSightings: [],
    notes: [],
    ...over,
  };
}

const okResult = (id: string): LandChangeSetResult => ({ ok: true, changeSetId: id, steps: [{ componentId: "a", newVersion: 2 }], recordProblems: [] });

describe("landVerifiedSet", () => {
  test("hands the modify items, in step order, with the set id and the folder to the lander", async () => {
    const seen: unknown[] = [];
    const lander: ChangeSetLander = { land: async (items, opts) => (seen.push({ ids: items.map((i) => i.componentId), opts }), okResult(opts.changeSetId)) };
    const r = await landVerifiedSet(fakeSet(), "/proj", lander);
    expect(r.ok).toBe(true);
    expect(seen).toMatchObject([{ ids: ["a", "b"], opts: { changeSetId: "cs_test1", targetDir: "/proj" } }]);
  });

  test("a set whose decision is an abort lands nothing and says why", async () => {
    let called = false;
    const lander: ChangeSetLander = { land: async () => ((called = true), okResult("x")) };
    const r = await landVerifiedSet(fakeSet({ decision: { ...fakeSet().decision, action: "abort", reason: "too risky" } }), "/proj", lander);
    expect(called).toBe(false);
    expect(r).toMatchObject({ ok: false, state: "nothing_changed" });
    expect((r as { reason: string }).reason).toMatch(/too risky/);
  });

  test("a set with nothing to land says so instead of reporting a landing", async () => {
    let called = false;
    const lander: ChangeSetLander = { land: async () => ((called = true), okResult("x")) };
    const r = await landVerifiedSet(fakeSet({ landing: [] }), "/proj", lander);
    expect(called).toBe(false);
    expect(r).toMatchObject({ ok: false, state: "nothing_changed" });
  });

  test("the set itself is handed to the lander, so one that lands create and adopt steps can", async () => {
    let got: VerifiedChangeSet | undefined;
    const lander: ChangeSetLander = { land: async (_i, opts) => ((got = opts.set), okResult(opts.changeSetId)) };
    const set = fakeSet();
    await landVerifiedSet(set, "/proj", lander);
    expect(got).toBe(set);
  });
});

describe("the default lander (S5.8 merged into S5.9)", () => {
  const createItem = { kind: "create" as const, stepId: "s2", plan: { component_id: "newthing" } as never, verificationStatus: "pass" as const };
  const withCreate = () => fakeSet({ landing: [modifyItem("s1", "a"), createItem], steps: [{ id: "s2", componentId: "newthing", instruction: "Add a new thing" } as never] });

  test("lands the whole set, create steps included, through the all-or-nothing landing, with the set id", async () => {
    const seen: unknown[] = [];
    const lander = createChangeSetLander({ land: async (set, o) => (seen.push({ landing: set.landing.length, o }), okResult(o.changeSetId!)), afterCreate: () => {} });
    const r = await landVerifiedSet(withCreate(), "/proj", lander);
    expect(r.ok).toBe(true);
    expect(seen).toEqual([{ landing: 2, o: { targetDir: "/proj", changeSetId: "cs_test1" } }]);
  });

  test("records what the create door records, for each component the set created, only after a successful landing", async () => {
    const recorded: unknown[] = [];
    const lander = createChangeSetLander({ land: async (_s, o) => okResult(o.changeSetId!), afterCreate: (id, instruction) => recorded.push({ id, instruction }) });
    await landVerifiedSet(withCreate(), "/proj", lander);
    expect(recorded).toEqual([{ id: "newthing", instruction: "Add a new thing" }]);
  });

  test("a refused landing records nothing and passes the refusal on", async () => {
    const recorded: unknown[] = [];
    const lander = createChangeSetLander({
      land: async (_s, o) => ({ ok: false, changeSetId: o.changeSetId!, reason: "a file changed", state: "nothing_changed" }),
      afterCreate: (id) => recorded.push(id),
    });
    const r = await landVerifiedSet(withCreate(), "/proj", lander);
    expect(r).toMatchObject({ ok: false, reason: "a file changed" });
    expect(recorded).toEqual([]);
  });

  test("a failure in the extra records is reported and does not turn a landed set into a failed one", async () => {
    const lander = createChangeSetLander({ land: async (_s, o) => okResult(o.changeSetId!), afterCreate: () => { throw new Error("disk full"); } });
    const r = await landVerifiedSet(withCreate(), "/proj", lander);
    expect(r.ok).toBe(true);
    expect((r as { recordProblems: string[] }).recordProblems.join(" ")).toMatch(/newthing.*disk full/);
  });
});

describe("R8-X task 2 item C: a verified set leaves a verification_pass for its change id", () => {
  const verification = { status: "pass", isolation: "none", testCounts: { passed: 7, failed: 0, skipped: 1 }, verifyMs: 900 } as never;
  const pass = (over: Partial<VerifiedChangeSet> = {}) => fakeSet({ verification, ...over });

  test("a modify-only set records one set-level pass, after the landing, carrying the counts", async () => {
    const seen: unknown[] = [];
    const lander = createChangeSetLander({ land: async (_s, o) => okResult(o.changeSetId!), recordSetPass: (componentId, v) => seen.push({ componentId, counts: (v as { testCounts: unknown }).testCounts }) });
    await landVerifiedSet(pass(), "/proj", lander);
    expect(seen).toEqual([{ componentId: "a", counts: { passed: 7, failed: 0, skipped: 1 } }]);
  });

  test("a set with a create step does not record a second pass (the create record already is one)", async () => {
    const seen: unknown[] = [];
    const createItem = { kind: "create" as const, stepId: "s2", plan: { component_id: "newthing" } as never, verificationStatus: "pass" as const };
    const lander = createChangeSetLander({ land: async (_s, o) => okResult(o.changeSetId!), afterCreate: () => {}, recordSetPass: (id) => seen.push(id) });
    await landVerifiedSet(pass({ landing: [modifyItem("s1", "a"), createItem], steps: [{ id: "s2", componentId: "newthing", instruction: "x" } as never] }), "/proj", lander);
    expect(seen).toEqual([]);
  });

  test("a set that was not verified records no pass, and a refused landing records none", async () => {
    const seen: unknown[] = [];
    const rec = (id: string) => seen.push(id);
    await landVerifiedSet(fakeSet(), "/proj", createChangeSetLander({ land: async (_s, o) => okResult(o.changeSetId!), recordSetPass: rec }));
    await landVerifiedSet(pass(), "/proj", createChangeSetLander({ land: async (_s, o) => ({ ok: false, changeSetId: o.changeSetId!, reason: "r", state: "nothing_changed" }), recordSetPass: rec }));
    expect(seen).toEqual([]);
  });

  test("a failure while recording the pass is reported, and the set stays landed", async () => {
    const lander = createChangeSetLander({ land: async (_s, o) => okResult(o.changeSetId!), recordSetPass: () => { throw new Error("disk full"); } });
    const r = await landVerifiedSet(pass(), "/proj", lander);
    expect(r.ok).toBe(true);
    expect((r as { recordProblems: string[] }).recordProblems.join(" ")).toMatch(/verification.*disk full/);
  });
});
