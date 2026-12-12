// packages/core/src/entrypoints/change_set_steps.ts
//
// S5.1 (master plan, round 4, session L): the step model of a change set and the validator that runs before anything else does.
//
// A change set is an ordered list of steps (master plan section 5). A step is one of three operations:
//   modify  edits one tracked component. The target is a component id that exists, or the adopt step (earlier in the same set) that
//           brings the file under governance first, which is what `purix change` already does for a file nobody owns.
//   create  adds a component. The target is a free name.
//   adopt   brings one indexed file that nobody owns under governance. The target is that file, or a symbol that names one file.
// Delete is outside `change`, so it is outside a change set.
//
// "The model proposes, code decides" (plan section 8): this module is plain code. It never calls a model and never reads a file. Every
// target a step names is checked here against what the manifest and the index hold, and a model that later fills in a step's content can
// not move it to another target. All problems are returned together, with the step they belong to and what to do, so one pass fixes a set.
//
// Why one step per component. Two steps that change the same component would have to land as two versions, in an order the person did not
// choose, or be merged into one. Neither is a decision this module should take silently, so it refuses the pair and says how to write it
// as one step. Adopt then modify on the same file is not "twice": adopt only registers ownership.
//
// The budget. S5.1 names "a step limit and a budget". The step limit is D6, ten, as one constant. The budget is the model-spend ceiling the
// repository already has (llm/budget.ts, PURIX_COST_CEILING_USD): the guard reserves a fixed amount before every model call, so a set whose
// reservations cannot fit in what remains would stop half way, after copies were made and calls were paid for. Saying so before the first
// call is cheaper. The estimate is the guard's own reservation unit times the calls each operation makes, not a forecast of real cost.
//
// Pure: no console output, no clock, no store. The caller hands in what the manifest and budget hold (loadChangeSetContext below does it).
import type { AdoptLookup } from "../manifest/adopt.js";
import { CODEBASE_INDEX_COMPONENT_ID, lookupAdoptable } from "../manifest/adopt.js";
import { listManifest } from "../manifest/store.js";
import { getBudgetSnapshot } from "../llm/budget.js";

/**
 * D6 (master plan section 10): at most this many steps in one change set. The author's choice, not a measurement: too low blocks real
 * work, too high weakens review. Changing it is a one-constant change.
 */
export const MAX_CHANGE_SET_STEPS = 10;

/** The most a step's instruction may hold. The same number the MCP tool `purix_change` already applies to one intent (server.ts), so a set is no way around it. */
export const MAX_STEP_INSTRUCTION_CHARS = 4000;

/** The most a step id or a new component name may hold. Sanity bounds, not a naming rule: the manifest accepts any id. */
export const MAX_STEP_ID_CHARS = 64;
export const MAX_COMPONENT_NAME_CHARS = 120;

/**
 * What the cost guard reserves before one model call (`assertBudgetAvailable`'s default, llm/budget.ts). Kept as its own constant here
 * so this module needs no budget state to estimate. The guard's default is a default argument, not an export, so nothing keeps the two equal
 * but this comment: if `assertBudgetAvailable`'s default changes, change this too.
 */
export const RESERVE_PER_CALL_USD = 0.05;

/**
 * Model calls an operation makes in its ordinary path, from reading the code: modify restates the request, classifies it and may re-ask once
 * when the first edit does not apply; create plans once and may re-ask once about depends_on; adopt calls no model. Escalation (up to two
 * more, higher-tier calls) is not counted: a set does not escalate (see change_set_apply.ts). The author's reading, not a measurement.
 */
export const ESTIMATED_MODEL_CALLS = { modify: 3, create: 2, adopt: 0 } as const;

export type StepOperation = "modify" | "create" | "adopt";

/** One step as a person, the resolver or (later, S5.6) an agent writes it. Plain data, so it can arrive as JSON. */
export interface ChangeSetStepInput {
  /** Names the step inside the set, so another step can depend on it. */
  id: string;
  operation: StepOperation;
  /** modify: a component id. create: the new component's name. adopt: an indexed file path or an exact symbol name. */
  target?: string;
  /** modify only, instead of `target`: the id of an earlier adopt step in this set. */
  targetStep?: string;
  /** What to do. Required for modify and create; optional for adopt. */
  instruction?: string;
  /** Ids of the steps that must come first. */
  dependsOn?: string[];
}

export type StepTarget =
  | { kind: "component"; componentId: string }
  | { kind: "new"; name: string }
  | { kind: "file"; file: string }
  | { kind: "adopted_by_step"; stepId: string };

export interface ValidatedStep {
  id: string;
  operation: StepOperation;
  instruction: string;
  /** Step ids that come first, including the one a `targetStep` implies. */
  dependsOn: string[];
  target: StepTarget;
  /** Where the step stood in the list as written, for stable ordering and for messages. */
  position: number;
}

export type ChangeSetProblemCode =
  | "not_an_array"
  | "empty"
  | "too_many_steps"
  | "bad_step"
  | "bad_id"
  | "duplicate_id"
  | "bad_operation"
  | "delete_not_allowed"
  | "missing_instruction"
  | "instruction_too_long"
  | "missing_target"
  | "target_conflict"
  | "bad_dependencies"
  | "unknown_dependency"
  | "self_dependency"
  | "cycle"
  | "target_not_found"
  | "target_is_index"
  | "name_invalid"
  | "name_taken"
  | "not_indexed"
  | "already_owned"
  | "ambiguous"
  | "adopt_duplicate"
  | "target_step_invalid"
  | "component_twice"
  | "budget_exceeded";

export interface ChangeSetProblem {
  code: ChangeSetProblemCode;
  stepId?: string | undefined;
  message: string;
}

export interface ChangeSetEstimate {
  /** Model calls the set is expected to make. */
  calls: number;
  /** calls times the guard's reservation. */
  reservedUsd: number;
  /** What the ceiling still allows, or null when the budget could not be read. */
  remainingUsd: number | null;
  /** false: the budget could not be read, so nothing was compared. */
  checked: boolean;
  /** true: the estimate is over what remains and the caller asked to go on anyway. The caller records that as an override. */
  overBudget: boolean;
}

export type ChangeSetValidation =
  | { ok: true; steps: ValidatedStep[]; estimate: ChangeSetEstimate; notes: string[] }
  | { ok: false; problems: ChangeSetProblem[] };

/** What the validator needs to know about the project. Handed in, so the validator stays pure and testable with hand-built lists. */
export interface ChangeSetContext {
  /** Every manifest row, with its id. The aggregate index row may be among them; it is never a valid target. */
  components: { component_id: string; files?: string[] }[];
  /** The index lookup `purix adopt` uses, bound to the manifest and the project folder. */
  adoptLookup: (target: string) => AdoptLookup;
  /** What the cost guard holds, or null when it could not be read. */
  budget: { spentUsd: number; ceilingUsd: number } | null;
}

export interface ValidateOptions {
  /** Do not refuse a set only because its estimate is over the remaining budget. The result says `overBudget`, so the caller can record the override. */
  acceptOverBudget?: boolean;
}

const OPERATIONS: readonly StepOperation[] = ["modify", "create", "adopt"];

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

const label = (id: string | undefined, position: number): string => (id !== undefined ? `step "${id}"` : `step ${position + 1}`);

/** Builds the context from the project: the manifest, the index lookup and the cost guard. The one place this module touches state. */
export function loadChangeSetContext(baseDir: string): ChangeSetContext {
  const manifest = listManifest();
  const snapshot = getBudgetSnapshot();
  return {
    components: manifest.map((e) => ({ component_id: e.component_id, files: e.files })),
    adoptLookup: (target) => lookupAdoptable(target, manifest, baseDir),
    budget: snapshot ? { spentUsd: snapshot.totalSpentUsd, ceilingUsd: snapshot.ceiling } : null,
  };
}

interface Draft {
  step: ChangeSetStepInput;
  position: number;
  id: string;
}

export function validateChangeSet(input: unknown, ctx: ChangeSetContext, options: ValidateOptions = {}): ChangeSetValidation {
  if (!Array.isArray(input)) return { ok: false, problems: [{ code: "not_an_array", message: "A change set is a list of steps. Pass an array." }] };
  if (input.length === 0) return { ok: false, problems: [{ code: "empty", message: "A change set needs at least one step." }] };

  const problems: ChangeSetProblem[] = [];
  const problem = (code: ChangeSetProblemCode, stepId: string | undefined, message: string): void => {
    problems.push({ code, stepId, message });
  };

  if (input.length > MAX_CHANGE_SET_STEPS) {
    problem("too_many_steps", undefined, `A change set holds at most ${MAX_CHANGE_SET_STEPS} steps and this one has ${input.length}. Split it into two sets, and put what the second needs from the first in its own instruction.`);
    return { ok: false, problems };
  }

  const manifestIds = new Set(ctx.components.map((c) => c.component_id));

  // ---- pass 1: the shape of each step. A step with no usable id cannot be named by others, so it is reported and left out of later passes.
  const drafts: Draft[] = [];
  const seenIds = new Set<string>();
  input.forEach((raw, position) => {
    if (!isRecord(raw)) {
      problem("bad_step", undefined, `${label(undefined, position)} is not an object with an id, an operation and a target.`);
      return;
    }
    const id = raw["id"];
    if (typeof id !== "string" || id.trim() === "" || id.length > MAX_STEP_ID_CHARS) {
      problem("bad_id", undefined, `${label(undefined, position)} needs an id: a non-empty text of at most ${MAX_STEP_ID_CHARS} characters, so other steps can depend on it.`);
      return;
    }
    if (seenIds.has(id)) {
      problem("duplicate_id", id, `${label(id, position)}: the id "${id}" is used by more than one step. Every step needs its own id.`);
      return;
    }
    seenIds.add(id);
    drafts.push({ step: raw as unknown as ChangeSetStepInput, position, id });
  });

  const byId = new Map(drafts.map((d) => [d.id, d]));
  const validated: ValidatedStep[] = [];
  const planned = { names: new Set<string>(), files: new Set<string>(), adoptStepIds: new Set<string>() };
  const changedBy = new Map<string, string[]>(); // component id -> the steps that change it

  for (const d of drafts) {
    const { step, id, position } = d;
    const where = label(id, position);
    const opRaw = (step as unknown as Record<string, unknown>)["operation"];
    if (opRaw === "delete") {
      problem("delete_not_allowed", id, `${where}: delete is outside change sets. Deleting a component is a separate, explicit action.`);
      continue;
    }
    if (typeof opRaw !== "string" || !OPERATIONS.includes(opRaw as StepOperation)) {
      problem("bad_operation", id, `${where}: the operation must be "modify", "create" or "adopt".`);
      continue;
    }
    const operation = opRaw as StepOperation;

    // instruction
    const instructionRaw = step.instruction;
    if (instructionRaw !== undefined && typeof instructionRaw !== "string") {
      problem("missing_instruction", id, `${where}: the instruction must be text.`);
      continue;
    }
    const instruction = (instructionRaw ?? "").trim();
    if (operation !== "adopt" && instruction === "") {
      problem("missing_instruction", id, `${where}: a ${operation} step needs an instruction that says what to ${operation === "modify" ? "change" : "build"}.`);
      continue;
    }
    if (instruction.length > MAX_STEP_INSTRUCTION_CHARS) {
      problem("instruction_too_long", id, `${where}: the instruction is ${instruction.length} characters; the most one step takes is ${MAX_STEP_INSTRUCTION_CHARS}. Shorten it, or split the work into more steps.`);
      continue;
    }

    // dependencies, as written
    let dependsOn: string[] = [];
    if (step.dependsOn !== undefined) {
      if (!Array.isArray(step.dependsOn) || step.dependsOn.some((x) => typeof x !== "string")) {
        problem("bad_dependencies", id, `${where}: dependsOn must be a list of step ids.`);
        continue;
      }
      dependsOn = [...new Set(step.dependsOn)];
    }

    // target
    let target: StepTarget | undefined;
    const targetText = typeof step.target === "string" ? step.target.trim() : undefined;
    if (step.target !== undefined && typeof step.target !== "string") {
      problem("missing_target", id, `${where}: the target must be text.`);
      continue;
    }
    if (step.targetStep !== undefined && operation !== "modify") {
      problem("target_conflict", id, `${where}: targetStep is only for a modify step that changes a file an earlier adopt step brings under governance.`);
      continue;
    }

    if (operation === "modify" && step.targetStep !== undefined) {
      if (targetText !== undefined && targetText !== "") {
        problem("target_conflict", id, `${where}: give either a target (an existing component) or a targetStep (an earlier adopt step), not both.`);
        continue;
      }
      const ref = byId.get(String(step.targetStep));
      const refOp = ref ? (ref.step as unknown as Record<string, unknown>)["operation"] : undefined;
      if (!ref || refOp !== "adopt") {
        problem(
          "target_step_invalid",
          id,
          ref
            ? `${where}: targetStep "${String(step.targetStep)}" is a ${String(refOp)} step. Only an adopt step can be a target: change a component that a create step makes in that create step's own instruction.`
            : `${where}: targetStep "${String(step.targetStep)}" is not a step in this set.`,
        );
        continue;
      }
      if (!dependsOn.includes(ref.id)) dependsOn = [...dependsOn, ref.id]; // the order follows from the target, so it is added, not asked for
      target = { kind: "adopted_by_step", stepId: ref.id };
      const list = changedBy.get(`step:${ref.id}`) ?? [];
      list.push(id);
      changedBy.set(`step:${ref.id}`, list);
    } else {
      if (targetText === undefined || targetText === "") {
        problem("missing_target", id, `${where}: a ${operation} step needs a target (${operation === "modify" ? "the id of an existing component" : operation === "create" ? "the name of the new component" : "an indexed file or an exact symbol name"}).`);
        continue;
      }
      if (operation === "modify") {
        if (targetText === CODEBASE_INDEX_COMPONENT_ID) {
          problem("target_is_index", id, `${where}: "${CODEBASE_INDEX_COMPONENT_ID}" is the index of the codebase, not a component. Adopt the file you mean first (an adopt step), then change it.`);
          continue;
        }
        if (!manifestIds.has(targetText)) {
          problem("target_not_found", id, `${where}: there is no component "${targetText}". If it is an indexed file nobody owns, adopt it in an earlier step and point this step at that one with targetStep.`);
          continue;
        }
        target = { kind: "component", componentId: targetText };
        const list = changedBy.get(targetText) ?? [];
        list.push(id);
        changedBy.set(targetText, list);
      } else if (operation === "create") {
        if (/[\u0000-\u001f\u007f]/.test(targetText) || targetText.length > MAX_COMPONENT_NAME_CHARS) {
          problem("name_invalid", id, `${where}: "${targetText.slice(0, 40)}" is not a usable component name (no control characters, at most ${MAX_COMPONENT_NAME_CHARS} characters).`);
          continue;
        }
        if (manifestIds.has(targetText) || targetText === CODEBASE_INDEX_COMPONENT_ID) {
          problem("name_taken", id, `${where}: a component called "${targetText}" already exists. Use a modify step to change it, or pick another name.`);
          continue;
        }
        if (planned.names.has(targetText)) {
          problem("name_taken", id, `${where}: another step in this set already creates "${targetText}". Pick another name.`);
          continue;
        }
        planned.names.add(targetText);
        target = { kind: "new", name: targetText };
      } else {
        const found = ctx.adoptLookup(targetText);
        if (found.outcome === "already_owned") {
          problem("already_owned", id, `${where}: "${found.file}" already belongs to component "${found.owner}". Use a modify step on "${found.owner}".`);
          continue;
        }
        if (found.outcome === "ambiguous") {
          problem("ambiguous", id, `${where}: "${targetText}" is defined in more than one indexed file: ${found.candidates.join(", ")}. Give the file path of the one you mean.`);
          continue;
        }
        if (found.outcome === "not_indexed") {
          problem("not_indexed", id, `${where}: "${targetText}" is not in the index. Run "purix index" first (only TypeScript and Python files are indexed), or give the exact file path or symbol name.`);
          continue;
        }
        if (planned.files.has(found.file)) {
          problem("adopt_duplicate", id, `${where}: another step in this set already adopts "${found.file}".`);
          continue;
        }
        planned.files.add(found.file);
        planned.adoptStepIds.add(id);
        target = { kind: "file", file: found.file };
      }
    }
    validated.push({ id, operation, instruction, dependsOn, target, position });
  }

  // One step per component (see the header).
  for (const [key, ids] of changedBy) {
    if (ids.length < 2) continue;
    const name = key.startsWith("step:") ? `the file adopted by step "${key.slice(5)}"` : `component "${key}"`;
    problem("component_twice", ids[1], `${name} is changed by steps ${ids.map((x) => `"${x}"`).join(" and ")}. A change set takes one step per component in this version: put both changes in one instruction.`);
  }

  // ---- pass 2: dependencies, among the steps that passed pass 1.
  const known = new Set(validated.map((s) => s.id));
  for (const s of validated) {
    for (const dep of s.dependsOn) {
      if (dep === s.id) problem("self_dependency", s.id, `${label(s.id, s.position)} depends on itself.`);
      else if (!known.has(dep)) problem("unknown_dependency", s.id, `${label(s.id, s.position)} depends on "${dep}", which is not a step in this set${byId.has(dep) ? " (that step has a problem of its own, listed here)" : ""}.`);
    }
  }
  const edges = new Map(validated.map((s) => [s.id, s.dependsOn.filter((d) => d !== s.id && known.has(d))]));
  const order = orderSteps(validated, edges);
  if (order.cycle) {
    const names = order.cycle;
    const sentence = names.map((n, i) => `"${n}" depends on "${names[(i + 1) % names.length]}"`).join(", ");
    problem("cycle", names[0], `The steps form a cycle: ${sentence}. Remove one dependsOn so there is a first step.`);
  }

  // ---- the budget (only meaningful once the steps themselves are sound).
  const calls = validated.reduce((n, s) => n + ESTIMATED_MODEL_CALLS[s.operation], 0);
  const reservedUsd = calls * RESERVE_PER_CALL_USD;
  const notes: string[] = [];
  let remainingUsd: number | null = null;
  let checked = false;
  let overBudget = false;
  if (ctx.budget) {
    checked = true;
    remainingUsd = Math.max(0, ctx.budget.ceilingUsd - ctx.budget.spentUsd);
    if (reservedUsd > remainingUsd + 1e-9) {
      overBudget = true;
      if (!options.acceptOverBudget) {
        problem(
          "budget_exceeded",
          undefined,
          `The model-call budget cannot cover this set: it needs about $${reservedUsd.toFixed(2)} of reservations (${calls} calls at $${RESERVE_PER_CALL_USD.toFixed(2)}) and $${remainingUsd.toFixed(2)} of the $${ctx.budget.ceilingUsd.toFixed(2)} ceiling is left. ` +
            `Start a new budget with: purix budget reset --reason "<why>", raise PURIX_COST_CEILING_USD, or go on with an override reason (recorded once for the set).`,
        );
      }
    }
  } else if (calls > 0) {
    notes.push("The model-call budget was not checked: it could not be read.");
  }

  if (problems.length > 0) return { ok: false, problems };
  return {
    ok: true,
    steps: order.ordered!,
    estimate: { calls, reservedUsd, remainingUsd, checked, overBudget },
    notes,
  };
}

/**
 * Orders steps so each comes after everything it depends on. Among steps that are ready at once, the one written first goes first, so a set
 * with no dependencies keeps the order it was written in. Returns the first cycle found when there is one, as the ids in order of "depends on".
 */
function orderSteps(steps: ValidatedStep[], edges: Map<string, string[]>): { ordered?: ValidatedStep[]; cycle?: string[] } {
  const remaining = new Map(steps.map((s) => [s.id, new Set(edges.get(s.id) ?? [])]));
  const byId = new Map(steps.map((s) => [s.id, s]));
  const ordered: ValidatedStep[] = [];
  while (remaining.size > 0) {
    const ready = [...remaining.entries()].filter(([, deps]) => deps.size === 0).map(([id]) => byId.get(id)!).sort((a, b) => a.position - b.position);
    if (ready.length === 0) return { cycle: findCycle(remaining) };
    const next = ready[0]!;
    ordered.push(next);
    remaining.delete(next.id);
    for (const deps of remaining.values()) deps.delete(next.id);
  }
  return { ordered };
}

/** A cycle among the steps that could not be ordered: every one of them still waits on another, so following "waits on" must repeat. */
function findCycle(remaining: Map<string, Set<string>>): string[] {
  const start = [...remaining.keys()][0]!;
  const path: string[] = [];
  const at = new Map<string, number>();
  let cur: string | undefined = start;
  while (cur !== undefined && !at.has(cur)) {
    at.set(cur, path.length);
    path.push(cur);
    cur = [...(remaining.get(cur) ?? [])].find((d) => remaining.has(d));
  }
  return cur === undefined ? path : path.slice(at.get(cur)!);
}
