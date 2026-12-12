// S5.1 (master plan, round 4, session L): the step model and its validator, tested before the module exists.
//
// What is pinned here: a change set is validated by plain code, before any model is called and before anything is copied. The cases the
// brief names (a cycle, a missing target, a taken name) are each refused with a reason that says which step and what to do, and all
// problems are returned together so a person fixes them in one pass. The model never picks a target: every target is checked against the
// manifest or the index here, not taken on trust.
import { describe, it } from "node:test";
import { expect } from "expect";
import {
  MAX_CHANGE_SET_STEPS,
  MAX_STEP_INSTRUCTION_CHARS,
  validateChangeSet,
  type ChangeSetContext,
} from "./change_set_steps.js";
import type { AdoptLookup } from "../manifest/adopt.js";

const ctx = (over: Partial<ChangeSetContext> = {}): ChangeSetContext => ({
  components: [
    { component_id: "billing", files: ["src/billing.ts"] },
    { component_id: "invoice", files: ["src/invoice.ts"] },
    { component_id: "purix-codebase-index", files: ["src/loose.ts"] },
  ],
  adoptLookup: (target): AdoptLookup =>
    target === "src/loose.ts"
      ? { outcome: "adoptable", file: "src/loose.ts", via: "file_path", matchedOn: target }
      : target === "src/billing.ts"
        ? { outcome: "already_owned", file: "src/billing.ts", owner: "billing" }
        : target === "helper"
          ? { outcome: "ambiguous", candidates: ["src/a.ts", "src/b.ts"] }
          : { outcome: "not_indexed" },
  budget: { spentUsd: 0, ceilingUsd: 5 },
  ...over,
});

const modify = (id: string, target: string, extra: Record<string, unknown> = {}) => ({ id, operation: "modify", target, instruction: `change ${target}`, ...extra });
const create = (id: string, target: string, extra: Record<string, unknown> = {}) => ({ id, operation: "create", target, instruction: `make ${target}`, ...extra });
const adopt = (id: string, target: string, extra: Record<string, unknown> = {}) => ({ id, operation: "adopt", target, ...extra });

function problems(r: ReturnType<typeof validateChangeSet>): { code: string; stepId?: string | undefined; message: string }[] {
  if (r.ok) throw new Error("expected the set to be refused");
  return r.problems;
}

describe("validateChangeSet: accepting a good set", () => {
  it("accepts one modify step and keeps the order given", () => {
    const r = validateChangeSet([modify("a", "billing")], ctx());
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.steps.map((s) => s.id)).toEqual(["a"]);
      expect(r.steps[0]!.target).toEqual({ kind: "component", componentId: "billing" });
    }
  });

  it("orders steps by their dependencies, not by the order they were written in", () => {
    const r = validateChangeSet([modify("use", "billing", { dependsOn: ["make"] }), create("make", "tax-rules")], ctx());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.steps.map((s) => s.id)).toEqual(["make", "use"]);
  });

  it("keeps the written order among steps that do not depend on each other (stable)", () => {
    const r = validateChangeSet([modify("b", "invoice"), create("a", "new-one"), modify("c", "billing")], ctx());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.steps.map((s) => s.id)).toEqual(["b", "a", "c"]);
  });

  it("lets a modify step name an earlier adopt step as its target, and adds that dependency itself", () => {
    const r = validateChangeSet([modify("edit", "ignored-when-targetStep-is-set", { targetStep: "own" }), adopt("own", "src/loose.ts")], ctx());
    // `target` must not be given together with `targetStep`: the two ways of naming a target never mix.
    expect(r.ok).toBe(false);
    const ok = validateChangeSet([{ id: "edit", operation: "modify", targetStep: "own", instruction: "tidy it" }, adopt("own", "src/loose.ts")], ctx());
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.steps.map((s) => s.id)).toEqual(["own", "edit"]);
      expect(ok.steps[1]!.dependsOn).toEqual(["own"]);
      expect(ok.steps[1]!.target).toEqual({ kind: "adopted_by_step", stepId: "own" });
      expect(ok.steps[0]!.target).toEqual({ kind: "file", file: "src/loose.ts" });
    }
  });

  it("is deterministic: the same input gives the same result", () => {
    const input = [modify("b", "invoice", { dependsOn: ["a"] }), create("a", "x"), modify("c", "billing")];
    expect(JSON.stringify(validateChangeSet(input, ctx()))).toBe(JSON.stringify(validateChangeSet(input, ctx())));
  });
});

describe("validateChangeSet: the three refusals the brief names", () => {
  it("refuses a cycle and names the steps in it", () => {
    const r = validateChangeSet([modify("a", "billing", { dependsOn: ["c"] }), modify("b", "invoice", { dependsOn: ["a"] }), create("c", "x", { dependsOn: ["b"] })], ctx());
    const p = problems(r).find((x) => x.code === "cycle")!;
    expect(p).toBeDefined();
    expect(p.message).toMatch(/a/);
    expect(p.message).toMatch(/b/);
    expect(p.message).toMatch(/c/);
    expect(p.message).toMatch(/depends? on/i);
  });

  it("refuses a step that depends on itself", () => {
    const p = problems(validateChangeSet([modify("a", "billing", { dependsOn: ["a"] })], ctx()));
    expect(p.map((x) => x.code)).toContain("self_dependency");
  });

  it("refuses a modify step whose component does not exist, and says which step", () => {
    const p = problems(validateChangeSet([modify("a", "nope")], ctx())).find((x) => x.code === "target_not_found")!;
    expect(p.stepId).toBe("a");
    expect(p.message).toContain("nope");
    expect(p.message).toMatch(/no component/i);
  });

  it("never lets the aggregate index row be a modify target", () => {
    const p = problems(validateChangeSet([modify("a", "purix-codebase-index")], ctx()));
    expect(p.map((x) => x.code)).toContain("target_is_index");
  });

  it("refuses a create step whose name is already a component", () => {
    const p = problems(validateChangeSet([create("a", "billing")], ctx())).find((x) => x.code === "name_taken")!;
    expect(p.stepId).toBe("a");
    expect(p.message).toContain("billing");
  });

  it("refuses two create steps that want the same new name", () => {
    const p = problems(validateChangeSet([create("a", "fresh"), create("b", "fresh")], ctx()));
    expect(p.filter((x) => x.code === "name_taken").map((x) => x.stepId)).toEqual(["b"]);
  });

  it("refuses a create step named like the aggregate index row", () => {
    expect(problems(validateChangeSet([create("a", "purix-codebase-index")], ctx())).map((x) => x.code)).toContain("name_taken");
  });
});

describe("validateChangeSet: adopt steps", () => {
  it("accepts an indexed file nobody owns", () => {
    const r = validateChangeSet([adopt("a", "src/loose.ts")], ctx());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.steps[0]!.target).toEqual({ kind: "file", file: "src/loose.ts" });
  });

  it("refuses a file that a component already owns and names the owner", () => {
    const p = problems(validateChangeSet([adopt("a", "src/billing.ts")], ctx())).find((x) => x.code === "already_owned")!;
    expect(p.message).toContain("billing");
  });

  it("refuses a name that matches more than one indexed file, and lists them", () => {
    const p = problems(validateChangeSet([adopt("a", "helper")], ctx())).find((x) => x.code === "ambiguous")!;
    expect(p.message).toContain("src/a.ts");
    expect(p.message).toContain("src/b.ts");
  });

  it("refuses a file that is not indexed", () => {
    expect(problems(validateChangeSet([adopt("a", "src/none.ts")], ctx())).map((x) => x.code)).toContain("not_indexed");
  });

  it("refuses adopting the same file twice in one set", () => {
    const p = problems(validateChangeSet([adopt("a", "src/loose.ts"), adopt("b", "src/loose.ts")], ctx()));
    expect(p.map((x) => x.code)).toContain("adopt_duplicate");
  });

  it("refuses a targetStep that is not an adopt step (a created component is changed in its own create step)", () => {
    const p = problems(validateChangeSet([create("make", "fresh"), { id: "edit", operation: "modify", targetStep: "make", instruction: "x" }], ctx()));
    expect(p.map((x) => x.code)).toContain("target_step_invalid");
  });

  it("refuses a targetStep that does not exist", () => {
    expect(problems(validateChangeSet([{ id: "edit", operation: "modify", targetStep: "ghost", instruction: "x" }], ctx())).map((x) => x.code)).toContain("target_step_invalid");
  });
});

describe("validateChangeSet: limits", () => {
  it("allows exactly the step limit and refuses one more (D6: ten)", () => {
    expect(MAX_CHANGE_SET_STEPS).toBe(10);
    const many = (n: number) => Array.from({ length: n }, (_, i) => create(`s${i}`, `new-${i}`));
    expect(validateChangeSet(many(10), ctx()).ok).toBe(true);
    const p = problems(validateChangeSet(many(11), ctx())).find((x) => x.code === "too_many_steps")!;
    expect(p.message).toContain("10");
  });

  it("refuses an empty set", () => {
    expect(problems(validateChangeSet([], ctx())).map((x) => x.code)).toEqual(["empty"]);
  });

  it("refuses something that is not a list", () => {
    expect(problems(validateChangeSet({ steps: [] }, ctx())).map((x) => x.code)).toEqual(["not_an_array"]);
  });

  it("refuses a missing or over-long instruction", () => {
    const p = problems(validateChangeSet([{ id: "a", operation: "modify", target: "billing" }, modify("b", "invoice", { instruction: "x".repeat(MAX_STEP_INSTRUCTION_CHARS + 1) })], ctx()));
    expect(p.map((x) => x.code).sort()).toEqual(["instruction_too_long", "missing_instruction"]);
  });

  it("refuses two steps that change the same component (one step per component in this version)", () => {
    const p = problems(validateChangeSet([modify("a", "billing"), modify("b", "billing", { dependsOn: ["a"] })], ctx()));
    const found = p.find((x) => x.code === "component_twice")!;
    expect(found.message).toContain("billing");
    expect(found.message).toMatch(/a/);
    expect(found.message).toMatch(/b/);
  });

  it("refuses delete, which is outside change sets, in words that say so", () => {
    const p = problems(validateChangeSet([{ id: "a", operation: "delete", target: "billing" }], ctx())).find((x) => x.code === "delete_not_allowed")!;
    expect(p.message).toMatch(/delete/i);
    expect(p.message).toMatch(/outside/i);
  });

  it("refuses an unknown operation and a bad or duplicate id", () => {
    const p = problems(validateChangeSet([{ id: "a", operation: "rename", target: "x" }, modify("dup", "billing"), modify("dup", "invoice"), { operation: "modify", target: "billing", instruction: "x" }], ctx()));
    const codes = p.map((x) => x.code);
    expect(codes).toContain("bad_operation");
    expect(codes).toContain("duplicate_id");
    expect(codes).toContain("bad_id");
  });

  it("refuses a dependency on a step that is not in the set", () => {
    expect(problems(validateChangeSet([modify("a", "billing", { dependsOn: ["ghost"] })], ctx())).map((x) => x.code)).toContain("unknown_dependency");
  });

  it("returns every problem together, so one pass fixes the set", () => {
    const p = problems(validateChangeSet([modify("a", "nope"), create("b", "billing"), adopt("c", "src/none.ts")], ctx()));
    expect(p.map((x) => x.code).sort()).toEqual(["name_taken", "not_indexed", "target_not_found"]);
  });
});

describe("validateChangeSet: the model-spend budget", () => {
  it("estimates the reservations the cost guard will make and accepts a set that fits", () => {
    const r = validateChangeSet([modify("a", "billing"), create("b", "fresh")], ctx());
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.estimate.calls).toBe(5); // modify 3 (restate, classify, one re-ask) + create 2 (plan, one corrective retry)
      expect(r.estimate.checked).toBe(true);
      expect(r.estimate.reservedUsd).toBeCloseTo(0.25, 10);
    }
  });

  it("refuses a set the remaining ceiling cannot cover, and names the two ways forward", () => {
    const p = problems(validateChangeSet([modify("a", "billing"), modify("b", "invoice")], ctx({ budget: { spentUsd: 4.8, ceilingUsd: 5 } }))).find((x) => x.code === "budget_exceeded")!;
    expect(p.message).toMatch(/purix budget reset|PURIX_COST_CEILING_USD/);
    expect(p.message).toMatch(/override/i);
  });

  it("does not guess when the budget cannot be read: the set passes and says the budget was not checked", () => {
    const r = validateChangeSet([modify("a", "billing")], ctx({ budget: null }));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.estimate.checked).toBe(false);
      expect(r.notes.join(" ")).toMatch(/budget.*not checked/i);
    }
  });

  it("an adopt-only set makes no model call and costs nothing", () => {
    const r = validateChangeSet([adopt("a", "src/loose.ts")], ctx({ budget: { spentUsd: 5, ceilingUsd: 5 } }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.estimate.calls).toBe(0);
  });
});
