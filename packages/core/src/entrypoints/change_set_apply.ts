// packages/core/src/entrypoints/change_set_apply.ts
//
// S5.2, first half (master plan, round 4, session L): apply the steps of a validated change set, in order, and run the checks that cost time
// in proportion to the change. The heavy checks (compile, tests) run once afterwards, on the combined result (change_set_verify.ts).
//
// What "apply" means here. Nothing is written to the project, and no copy is made yet. Each step's result is produced in memory on top of
// what is on disk, and each later step's model call is shown the results of the steps before it (as neighbouring files, within the same
// token budget the single-component path gives neighbours). That is the plan's "each step sees the earlier steps' results". The one sandbox
// copy is made once, by `verifyInSandbox`, with every step's files in it.
//
// What a step does not do. Escalation and self-repair are not run per step: both verify in their own copies, so running them inside a set
// would bring back one verification per step, which is the cost this design removes. A step whose edit cannot be compiled without them
// stops the set and says which step. A failing combined result is not repaired either: it is reported with the guilty step named.
//
// The model proposes, code decides. The producers below are the only place a model is called, and everything they return is checked by code
// before it counts: a created component keeps the name the step was given (a plan that names another is overridden, not trusted), a path
// outside the project or one that already exists is refused, and a modify result can only change the files of the component it was aimed at.
//
// No console output: this module returns data (the single-point check keeps printing in the front doors). The model-call helpers it uses
// still print their own progress lines, as they do on the single-component path.
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ManifestEntry, TopologyPlan } from "../manifest/schema.js";
import { readManifest, listManifest } from "../manifest/store.js";
import { buildAdoptedEntry, type AdoptedPlan } from "../manifest/adopt.js";
import { checkDrift } from "../state/drift.js";
import { readComponentFiles } from "./modify.js";
import { preflightVerification, formatPreflight } from "../verify/preflight.js";
import { precheckEdits } from "../verify/precheck.js";
import { scanForSecrets, scrubSecrets } from "../security/secrets.js";
import { scanForInjectionAttempts } from "../llm/injection.js";
import { scanFilesForInjectionAttempts } from "../llm/classify.js";
import type { InjectionSighting } from "../llm/injection_policy.js";
import { findUnsafePaths } from "../gates/path_guard.js";
import { resolveLanguage, getLanguageProvider } from "../language/registry.js";
import { runChangeReview } from "../verify/change_review.js";
import { classifyAndCompile } from "../recovery/classify_and_compile.js";
import { gatherNeighborContext } from "../recovery/escalate.js";
import { prepareModifyIntent } from "./modify_intent.js";
import { planNewComponent } from "./create_plan.js";
import { detectScaffoldLanguage } from "./scaffold.js";
import { loadContextConfig } from "../llm/context/config.js";
import { estimateTokens } from "../llm/context/tokens.js";
import type { ValidatedStep } from "./change_set_steps.js";

type FileIn = { path: string; content: string };
type FileOut = { path: string; new_content: string };
export type NeighbourFile = { component_id: string; path: string; content: string };

/** One file a step writes: what it held on disk (null for a new file) and what it holds after the step. */
export interface StepChange {
  path: string;
  before: string | null;
  after: string;
}

export interface TestIntegrityResult {
  flagged: boolean;
  findings: { path: string; reason: string }[];
}

/** What the model-backed part of a modify step gives back. Everything in it is a proposal that the code around it checks. */
export type ModifyProduction =
  | {
      ok: true;
      /** The operation the classifier named (for example update_prompt_text). */
      operation: string;
      confidence: number;
      contractChanging: boolean;
      injectionSuspected: boolean;
      /** The component's files after the edit: every file the component owns, changed or not. */
      files: FileOut[];
      interpretedAs?: string;
      assumptions?: string[];
      reasoning?: string;
      /** Paths whose replaced text was only part of a line (F04-04). */
      partialLinePaths?: string[];
    }
  | { ok: false; reason: string };

export type CreateProduction = { ok: true; plan: TopologyPlan; droppedDependsOn: string[] } | { ok: false; reason: string };

/** The two places a model is called. Production passes nothing and gets the real ones (defaultProducers); tests pass fakes. */
export interface ChangeSetProducers {
  modify(args: { step: ValidatedStep; entry: ManifestEntry; files: FileIn[]; neighbours: { files: NeighbourFile[]; omitted: string[] }; baseDir: string }): Promise<ModifyProduction>;
  create(args: { step: ValidatedStep; baseDir: string; language: string | undefined }): Promise<CreateProduction>;
}

export interface AppliedStep {
  id: string;
  operation: "modify" | "create" | "adopt";
  /** modify: the component; create: the new name; adopt: the id the component will get. */
  componentId: string;
  instruction: string;
  /** The files this step writes, changed or new, in step order. Empty for adopt, and for a modify that changed nothing. */
  changes: StepChange[];
  /** Report-only review lines for this step (the set-level diff budget is added once, in the set result). */
  reviewLines: string[];
  reviewFindings: { rule: string; path?: string | undefined; message: string }[];
  testIntegrity: TestIntegrityResult;
  /** Where the language of a created or modified step came from, for the one combined verification. */
  language: string | undefined;
  // modify
  entry?: ManifestEntry;
  /** modify: the component's files as they are on disk now (what the change was made against). */
  originalFiles?: FileIn[];
  /** modify: the component's files after the step. */
  finalFiles?: FileOut[];
  verdict?: { operation: string; confidence: number; contractChanging: boolean; injectionSuspected: boolean; reasoning?: string | undefined };
  interpretedAs?: string | undefined;
  assumptions?: string[] | undefined;
  partialLinePaths?: string[] | undefined;
  // create
  plan?: TopologyPlan;
  droppedDependsOn?: string[];
  plannedNameChangedFrom?: string;
  // adopt
  adopted?: AdoptedPlan;
  notes: string[];
}

export type ApplyStage = "intake" | "produce" | "cheap_check";

export type ApplyResult =
  | { ok: true; steps: AppliedStep[]; changes: (StepChange & { stepId: string })[]; injectionSightings: InjectionSighting[]; notes: string[] }
  | { ok: false; stage: ApplyStage; stepId: string; reason: string };

export interface ApplyDeps {
  producers: ChangeSetProducers;
  readManifest: typeof readManifest;
  listManifest: typeof listManifest;
  checkDrift: typeof checkDrift;
  /** Seam for tests: what a path holds on disk, or null when it does not exist. */
  fileExists: (baseDir: string, path: string) => boolean;
}

const norm = (p: string): string => p.replace(/\\/g, "/").replace(/^\.\//, "");

/** The real producers: the same model-backed helpers `purix modify` and `purix create` use, with the neighbour context widened to earlier steps. */
export function defaultProducers(): ChangeSetProducers {
  return {
    async modify({ step, entry, files, neighbours, baseDir }) {
      try {
        const { refined } = await prepareModifyIntent(entry.component_id, step.instruction, files);
        const result = await classifyAndCompile(entry.component_id, refined.explicit_instruction, files, {
          targetDir: baseDir,
          gatherNeighbors: async () => neighbours,
        });
        if (!result.compiled.ok) {
          return {
            ok: false,
            reason: `the edit could not be applied exactly (${result.compiled.reason.split("\n")[0]}). A change set does not escalate to a rewrite, because that would verify the step on its own; run this step with "purix modify" or reword it.`,
          };
        }
        const changed = new Map(result.compiled.files.map((f) => [norm(f.path), f.new_content]));
        return {
          ok: true,
          operation: result.verdict.operation,
          confidence: result.verdict.confidence,
          contractChanging: result.verdict.contract_changing,
          injectionSuspected: result.verdict.suspicious_injected_instruction,
          files: files.map((f) => ({ path: f.path, new_content: changed.get(norm(f.path)) ?? f.content })),
          interpretedAs: refined.explicit_instruction,
          assumptions: refined.assumptions,
          reasoning: result.verdict.reasoning,
          ...(result.compiled.partialLinePaths?.length ? { partialLinePaths: result.compiled.partialLinePaths } : {}),
        };
      } catch (err) {
        return { ok: false, reason: `the model call failed: ${err instanceof Error ? err.message : String(err)}. Nothing was changed. Run the command again; if it keeps failing, run \`purix provider status\`.` };
      }
    },
    async create({ step, language }) {
      try {
        const name = step.target.kind === "new" ? step.target.name : "";
        const planned = await planNewComponent(name, step.instruction, language !== undefined ? { language } : {});
        return { ok: true, plan: planned.plan, droppedDependsOn: planned.droppedDependsOn };
      } catch (err) {
        return { ok: false, reason: `the model call failed: ${err instanceof Error ? err.message : String(err)}. Nothing was changed. Run the command again; if it keeps failing, run \`purix provider status\`.` };
      }
    },
  };
}

export function defaultApplyDeps(): ApplyDeps {
  return {
    producers: defaultProducers(),
    readManifest,
    listManifest,
    checkDrift,
    fileExists: (baseDir, path) => existsSync(join(baseDir, path)),
  };
}

/**
 * The files of earlier steps' results as neighbour context for a later step: the steps it depends on first, then the others in order, whole
 * files only, inside `maxTokens`. A path the ordinary neighbour list already holds is replaced by the newer text, never listed twice.
 * Exported so the ordering and the token budget are testable without a model.
 */
export function earlierResultsAsNeighbours(
  base: { files: NeighbourFile[]; omitted: string[] },
  earlier: AppliedStep[],
  dependsOn: string[],
  maxTokens: number,
): { files: NeighbourFile[]; omitted: string[] } {
  const wanted = new Set(dependsOn);
  const ordered = [...earlier.filter((s) => wanted.has(s.id)), ...earlier.filter((s) => !wanted.has(s.id))];
  const newer = new Map<string, NeighbourFile>();
  for (const s of ordered) for (const c of s.changes) newer.set(norm(c.path), { component_id: s.componentId, path: c.path, content: c.after });
  const files: NeighbourFile[] = [];
  const omitted = [...base.omitted];
  let used = 0;
  const take = (f: NeighbourFile): void => {
    const cost = estimateTokens(f.content) + estimateTokens(`--- [dependency context: ${f.component_id}] ${f.path} ---`);
    if (used + cost > maxTokens) {
      omitted.push(`${f.component_id}/${f.path}`);
      return;
    }
    used += cost;
    files.push(f);
  };
  for (const f of newer.values()) take(f); // earlier steps' results first: they are what this step must be consistent with
  for (const f of base.files) if (!newer.has(norm(f.path))) take(f);
  return { files, omitted };
}

function reviewOf(
  step: { id: string; componentId: string; operation: string },
  componentFiles: string[],
  changes: StepChange[],
  baseDir: string,
  source: "cli" | "mcp",
): { lines: string[]; findings: { rule: string; path?: string | undefined; message: string }[] } {
  const originals = changes.filter((c) => c.before !== null).map((c) => ({ path: c.path, content: c.before as string }));
  const run = runChangeReview({
    componentId: step.componentId,
    operation: step.operation,
    source,
    baseDir,
    componentFiles,
    originalFiles: originals,
    finalFiles: changes.map((c) => ({ path: c.path, new_content: c.after })),
  });
  // The size of the whole set is judged once, on the combined diff (change_set.ts); a per-step size note would read as several small changes.
  const findings = run.result.findings.filter((f) => f.rule !== "diff_budget");
  const lines = [...findings.map((f) => `    [${f.rule}] ${f.message}`), ...run.result.notChecked.map((n) => `    [not checked] ${n}`)];
  return { lines, findings };
}

/** The test-integrity check, run as the single-component path runs it (a language with no checker fails closed). */
async function testIntegrityOf(languageId: string | undefined, before: FileIn[], after: FileIn[]): Promise<TestIntegrityResult> {
  const provider = languageId ? getLanguageProvider(languageId) : undefined;
  const checker = await provider?.getTestIntegrityChecker?.();
  const isTest = (p: string): boolean => checker?.isTestFile(p) ?? p.includes(".test.");
  const testBefore = before.filter((f) => isTest(f.path));
  const testAfter = after.filter((f) => isTest(f.path));
  if (testBefore.length === 0 && testAfter.length === 0) return { flagged: false, findings: [] };
  if (!checker) return { flagged: true, findings: [{ path: "unknown", reason: `no test integrity checker registered for language ${languageId ?? "unknown"} — failing closed` }] };
  return checker.check(testBefore, testAfter);
}

export async function applyChangeSetSteps(
  steps: ValidatedStep[],
  opts: { baseDir: string; source: "cli" | "mcp"; sourceAgent?: string | null },
  depsIn: Partial<ApplyDeps> = {},
): Promise<ApplyResult> {
  const deps = { ...defaultApplyDeps(), ...depsIn };
  const { baseDir } = opts;
  const applied: AppliedStep[] = [];
  const injection: InjectionSighting[] = [];
  const notes: string[] = [];
  const written = new Map<string, string>(); // path -> the step that writes it, so no two steps write one file
  const manifest = deps.listManifest();
  const plannedEntries: ManifestEntry[] = [];
  const maxNeighbourTokens = loadContextConfig().neighborMaxTokens;

  const fail = (stage: ApplyStage, stepId: string, reason: string): ApplyResult => ({ ok: false, stage, stepId, reason });
  const claim = (stepId: string, path: string): string | undefined => {
    const owner = written.get(norm(path));
    if (owner !== undefined && owner !== stepId) return `step "${stepId}" and step "${owner}" both write ${path}. Two steps cannot write one file.`;
    written.set(norm(path), stepId);
    return undefined;
  };

  for (const step of steps) {
    const where = `step "${step.id}"`;

    if (step.operation === "adopt") {
      if (step.target.kind !== "file") return fail("intake", step.id, `${where}: an adopt step needs a file target.`);
      try {
        const sightingFiles = step.instruction ? scanForInjectionAttempts(step.instruction) : [];
        if (sightingFiles.length > 0) injection.push({ where: `the instruction of ${where}`, hits: sightingFiles });
        const plan = buildAdoptedEntry({ file: step.target.file, manifest: [...manifest, ...plannedEntries], baseDir, sourceAgent: opts.sourceAgent ?? null });
        plannedEntries.push(plan.entry);
        applied.push({
          id: step.id,
          operation: "adopt",
          componentId: plan.entry.component_id,
          instruction: step.instruction,
          changes: [],
          reviewLines: [],
          reviewFindings: [],
          testIntegrity: { flagged: false, findings: [] },
          language: plan.entry.language,
          adopted: plan,
          notes: [`brings ${plan.entry.files.join(", ")} under governance as "${plan.entry.component_id}" (ownership only: no file text changes)`],
        });
      } catch (err) {
        return fail("intake", step.id, `${where}: ${err instanceof Error ? err.message : String(err)}`);
      }
      continue;
    }

    if (step.operation === "modify") {
      // Intake: what `purix modify` checks before it spends anything. All of it is plain code.
      let entry: ManifestEntry | null;
      let originalFiles: FileIn[];
      if (step.target.kind === "adopted_by_step") {
        const adoptStep = applied.find((a) => a.id === (step.target as { stepId: string }).stepId);
        if (!adoptStep?.adopted) return fail("intake", step.id, `${where}: the adopt step it points at has not been applied.`);
        entry = adoptStep.adopted.entry;
        originalFiles = await readComponentFiles(entry, baseDir);
      } else if (step.target.kind === "component") {
        entry = deps.readManifest(step.target.componentId);
        if (!entry) return fail("intake", step.id, `${where}: there is no manifest entry for "${step.target.componentId}" any more. Run the set again.`);
        const drift = await deps.checkDrift(entry, baseDir);
        if (drift.drifted) {
          return fail(
            "intake",
            step.id,
            `${where}: "${entry.component_id}" has drifted from its last known state: its files were edited outside Purix, or some are gone. Run "purix migration accept-drift ${entry.component_id}" first, then run the set again. Nothing was sent to the model and nothing was changed.`,
          );
        }
        originalFiles = drift.liveFiles;
      } else {
        return fail("intake", step.id, `${where}: a modify step needs a component target.`);
      }
      if (originalFiles.length === 0) return fail("intake", step.id, `${where}: "${entry.component_id}" has no readable files on disk — nothing to modify.`);
      const blocked = formatPreflight(preflightVerification(entry.files ?? [], baseDir));
      if (blocked) return fail("intake", step.id, `${where}: ${blocked}`);

      const hits = scanForInjectionAttempts(step.instruction);
      if (hits.length > 0) injection.push({ where: `the instruction of ${where}`, hits });
      for (const f of scanFilesForInjectionAttempts(originalFiles)) injection.push({ where: f.path, hits: f.hits });

      const neighbours = earlierResultsAsNeighbours(
        await gatherBase(entry.component_id, baseDir, step.target.kind === "adopted_by_step"),
        applied,
        step.dependsOn,
        maxNeighbourTokens,
      );
      const produced = await deps.producers.modify({ step, entry, files: originalFiles, neighbours, baseDir });
      if (!produced.ok) return fail("produce", step.id, `${where} ("${entry.component_id}"): ${produced.reason}`);

      // Code decides: the result may only hold the component's own files, each once.
      const own = new Set(originalFiles.map((f) => norm(f.path)));
      const stray = produced.files.filter((f) => !own.has(norm(f.path)));
      if (stray.length > 0) return fail("produce", step.id, `${where}: the proposed edit touches ${stray.map((f) => f.path).join(", ")}, which "${entry.component_id}" does not own. A step changes only its own component's files.`);

      const before = new Map(originalFiles.map((f) => [norm(f.path), f.content]));
      const changes: StepChange[] = produced.files
        .filter((f) => before.get(norm(f.path)) !== f.new_content)
        .map((f) => ({ path: f.path, before: before.get(norm(f.path)) ?? null, after: f.new_content }));

      const collision = changes.map((c) => claim(step.id, c.path)).find((m) => m !== undefined);
      if (collision) return fail("cheap_check", step.id, collision);
      const cheap = cheapChecks(step.id, changes, baseDir);
      if (cheap) return fail("cheap_check", step.id, `${where} ("${entry.component_id}"): ${cheap}`);

      const language = entry.language ?? safeLanguage(entry.component_id, baseDir, entry.files);
      const integrity = await testIntegrityOf(language, originalFiles, produced.files.map((f) => ({ path: f.path, content: f.new_content })));
      const review = changes.length > 0 ? reviewOf({ id: step.id, componentId: entry.component_id, operation: produced.operation }, entry.files, changes, baseDir, opts.source) : { lines: [], findings: [] };
      applied.push({
        id: step.id,
        operation: "modify",
        componentId: entry.component_id,
        instruction: step.instruction,
        changes,
        reviewLines: review.lines,
        reviewFindings: review.findings,
        testIntegrity: integrity,
        language,
        entry,
        originalFiles,
        finalFiles: produced.files,
        verdict: { operation: produced.operation, confidence: produced.confidence, contractChanging: produced.contractChanging, injectionSuspected: produced.injectionSuspected, reasoning: produced.reasoning },
        interpretedAs: produced.interpretedAs,
        assumptions: produced.assumptions,
        partialLinePaths: produced.partialLinePaths,
        notes: changes.length === 0 ? ["the proposed edit leaves every file identical: nothing to apply for this step"] : [],
      });
      continue;
    }

    // create
    if (step.target.kind !== "new") return fail("intake", step.id, `${where}: a create step needs a new name.`);
    const hits = scanForInjectionAttempts(step.instruction);
    if (hits.length > 0) injection.push({ where: `the instruction of ${where}`, hits });
    const language = safeLanguage(undefined, baseDir, []);
    const produced = await deps.producers.create({ step, baseDir, language });
    if (!produced.ok) return fail("produce", step.id, `${where} ("${step.target.name}"): ${produced.reason}`);
    const name = step.target.name;
    // The model never picks a target: the planner may propose another id, but the step's own name is the one that is used.
    const plan: TopologyPlan = { ...produced.plan, component_id: name };
    const changedFrom = produced.plan.component_id !== name ? produced.plan.component_id : undefined;
    if (plan.files.length === 0) return fail("produce", step.id, `${where} ("${name}"): the plan lists no files.`);
    const unsafe = findUnsafePaths(baseDir, plan.files.map((f) => f.path));
    if (unsafe.length > 0) return fail("produce", step.id, `${where} ("${name}"): the plan names path(s) outside the project: ${unsafe.map((u) => `"${u.path}" (${u.reason})`).join("; ")}.`);
    const exists = plan.files.map((f) => f.path).filter((p) => deps.fileExists(baseDir, p));
    if (exists.length > 0) return fail("produce", step.id, `${where} ("${name}"): file(s) already exist, and a create step never overwrites: ${exists.join(", ")}.`);
    const changes: StepChange[] = plan.files.map((f) => ({ path: f.path, before: null, after: f.starter_content }));
    const collision = changes.map((c) => claim(step.id, c.path)).find((m) => m !== undefined);
    if (collision) return fail("cheap_check", step.id, collision);
    const cheap = cheapChecks(step.id, changes, baseDir);
    if (cheap) return fail("cheap_check", step.id, `${where} ("${name}"): ${cheap}`);
    let lang: string | undefined;
    try {
      lang = detectScaffoldLanguage(plan.files, name, baseDir);
    } catch (err) {
      return fail("cheap_check", step.id, `${where} ("${name}"): could not determine a language for the new files: ${err instanceof Error ? err.message : String(err)}`);
    }
    const integrity = await testIntegrityOf(lang, [], changes.map((c) => ({ path: c.path, content: c.after })));
    const review = reviewOf({ id: step.id, componentId: name, operation: "create" }, plan.files.map((f) => f.path), changes, baseDir, opts.source);
    applied.push({
      id: step.id,
      operation: "create",
      componentId: name,
      instruction: step.instruction,
      changes,
      reviewLines: review.lines,
      reviewFindings: review.findings,
      testIntegrity: integrity,
      language: lang,
      plan,
      droppedDependsOn: produced.droppedDependsOn,
      ...(changedFrom !== undefined ? { plannedNameChangedFrom: changedFrom } : {}),
      notes: [
        ...(changedFrom !== undefined ? [`the planner proposed the name "${changedFrom}"; the step's own name "${name}" is used`] : []),
        ...(produced.droppedDependsOn.length > 0 ? [`the plan named component(s) that do not exist, left out of depends_on: ${produced.droppedDependsOn.join(", ")}`] : []),
      ],
    });
  }

  const changes = applied.flatMap((s) => s.changes.map((c) => ({ ...c, stepId: s.id })));
  return { ok: true, steps: applied, changes, injectionSightings: injection, notes };
}

/** Syntax and secrets, the two checks that need no copy and no tool. The first problem found, in words that name the files, or undefined. */
function cheapChecks(stepId: string, changes: StepChange[], baseDir: string): string | undefined {
  if (changes.length === 0) return undefined;
  const files = changes.map((c) => ({ path: c.path, new_content: c.after }));
  const secrets = scanForSecrets(files.map((f) => ({ path: f.path, content: f.new_content })));
  if (secrets.length > 0) {
    return `the secrets scan blocked it:\n${secrets.map((f) => `  ${f.path}:${f.line} — ${f.reason} (${f.match})`).join("\n")}`;
  }
  const syntax = precheckEdits(files, baseDir);
  if (syntax) return syntax.reason;
  void stepId;
  return undefined;
}

async function gatherBase(componentId: string, baseDir: string, newlyAdopted: boolean): Promise<{ files: NeighbourFile[]; omitted: string[] }> {
  if (newlyAdopted) return { files: [], omitted: [] }; // not in the store yet, so it has no recorded neighbours
  try {
    const got = await gatherNeighborContext(componentId, baseDir);
    const scrubbed = scrubSecrets(got.files);
    return { files: got.files.map((n, i) => ({ ...n, content: scrubbed[i]!.content })), omitted: got.omitted };
  } catch {
    return { files: [], omitted: [] }; // context is a help, not a requirement
  }
}

function safeLanguage(componentId: string | undefined, baseDir: string, _files: string[]): string | undefined {
  try {
    return resolveLanguage(componentId, baseDir);
  } catch {
    return undefined; // an ambiguous project is reported by the verification, which fails closed instead of guessing
  }
}
