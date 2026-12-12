// src/verify/mutation_run.ts
//
// S4.2: runs the mutants mutation.ts makes, inside the verification copy, against the tests the passing run already selected. Report-only: it
// never blocks anything. Off unless a team turns it on in purix.policy.json (`"mutation_check": "report"`) or PURIX_MUTATION_CHECK=report is set,
// because its cost has to be measured on the project before it is switched on for anyone (see the R3-E and R4-E2 handoffs for the numbers).
//
// Each mutant is written into the COPY, the selected tests run once, and the file is put back. Nothing here touches the real project, and a
// file that is a link (or has more than one name) is refused, so a write could never reach through the copy.
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomic } from "../platform/atomic_write.js";
import { purixEnv } from "../platform/env.js";
import { PROFILE_SETTINGS, type ProjectPolicy } from "../config/project_policy.js";
import { applyMutant, generateMutants, isMutableSource, type Mutant } from "./mutation.js";
import { runMutantTests, type MutantOutcome } from "./tests.js";
import { generatePythonMutants, isPythonMutableSource, runPytestMutant } from "./python_mutation.js";

/**
 * Where mutation is on. "report" is the only value besides off: this check has no gate. The profile in purix.policy.json (`policy`) sets the value; the
 * environment variable PURIX_MUTATION_CHECK is read over it, with the limit the coverage settings have: when the team's FILE turned the check on, an
 * environment variable cannot turn it off. Where the file says nothing, the variable decides, as before. An unrecognised value is no opinion.
 */
export function mutationSetting(policy?: ProjectPolicy, env: (name: "PURIX_MUTATION_CHECK") => string | undefined = purixEnv): "off" | "report" {
  const base = policy?.settings.mutationCheck ?? PROFILE_SETTINGS.standard.mutationCheck;
  const v = (env("PURIX_MUTATION_CHECK") ?? "").trim().toLowerCase();
  if (v === "report" || v === "1" || v === "on" || v === "true") return "report";
  if ((v === "off" || v === "0" || v === "false") && !(policy?.fileSets.mutationCheck === true && base === "report")) return "off";
  return base;
}

export interface MutationBudget {
  /** Mutants run for one change. The rest are counted as not run. */
  maxMutants: number;
  /** Wall time for the whole check; once spent, no new mutant starts. */
  timeMs: number;
}

/** Set from the measurement in the R3-E handoff (time per mutant on this project's own tests), not from a guess. */
export const DEFAULT_MUTATION_BUDGET: MutationBudget = { maxMutants: 10, timeMs: 60_000 };

/** Stryker's rule for one mutant's time limit: the normal run time times 1.5, plus 5 seconds (timeoutFactor and timeoutMS defaults). */
export function mutantDeadlineMs(initialRunMs: number): number {
  return Math.ceil(initialRunMs * 1.5) + 5_000;
}

export interface MutationSurvivor {
  file: string;
  line: number;
  operator: string;
  description: string;
}

export interface MutationSummary {
  /** Mutants that ran to a verdict or a stop. */
  tried: number;
  /** A selected test failed, by name. The only kind that counts as caught. */
  killed: number;
  /** Every selected test still passed. May be an equivalent mutant (an edit that changes nothing observable); a person decides. */
  survived: MutationSurvivor[];
  /** Crashed or reported nothing countable: not counted as caught, not as surviving. */
  errored: number;
  /** Stopped at the time limit: not counted either way. */
  timedOut: number;
  /** Mutants made but not run because the count or time budget was spent. */
  notRun: number;
  /** Candidate edits dropped because the result did not parse. */
  invalid: number;
  /** Wall time of the check. */
  ms: number;
  /** Why the check could not be done, or was cut short. When set with tried 0, read it as "not checked". */
  note?: string;
}

export interface MutationFile {
  /** Relative to `root`. */
  path: string;
  changedLines: number[];
  /** Changed lines no test ran (from coverage). Mutants there would only survive for a known reason. */
  skipLines?: number[];
}

export interface MutationInput {
  /** The verification copy, with the change already written into it. */
  root: string;
  files: MutationFile[];
  /** The JavaScript / TypeScript test files the passing run selected, relative to `root`. */
  testFiles: string[];
  /** The pytest files the passing run selected, relative to `root` (R4-E2). Python sources are mutated only when this is not empty. */
  pythonTestFiles?: string[];
  /** How long the passing run of those tests took. */
  initialRunMs: number;
  budget?: Partial<MutationBudget>;
  /** Seams for tests. */
  run?: typeof runMutantTests;
  runPython?: (testFiles: string[], baseDir: string, deadlineMs?: number) => { outcome: MutantOutcome; ms: number };
  generatePython?: typeof generatePythonMutants;
  now?: () => number;
}

function refuseIfLinked(abs: string): string | undefined {
  const st = lstatSync(abs);
  if (st.isSymbolicLink()) return "is a link";
  if (st.nlink > 1) return "has more than one name";
  if (!st.isFile()) return "is not a regular file";
  return undefined;
}

export function runMutationCheck(input: MutationInput): MutationSummary {
  const now = input.now ?? Date.now;
  const run = input.run ?? runMutantTests;
  const runPython = input.runPython ?? runPytestMutant;
  const generatePython = input.generatePython ?? generatePythonMutants;
  const pythonTests = input.pythonTestFiles ?? [];
  const budget: MutationBudget = { ...DEFAULT_MUTATION_BUDGET, ...input.budget };
  const started = now();
  const summary: MutationSummary = { tried: 0, killed: 0, survived: [], errored: 0, timedOut: 0, notRun: 0, invalid: 0, ms: 0 };
  const finish = (note?: string): MutationSummary => {
    summary.ms = now() - started;
    if (note) summary.note = summary.note ? `${summary.note}; ${note}` : note;
    return summary;
  };

  if (input.testFiles.length === 0 && pythonTests.length === 0) return finish("no test was selected for these files");

  // Read every file once, before any mutant is written. These are the texts that are put back.
  const originals = new Map<string, string>();
  const perFile: { file: string; mutants: Mutant[] }[] = [];
  for (const f of input.files) {
    const py = isPythonMutableSource(f.path);
    // A file is mutated only when a test of its own language was selected: a JavaScript test says nothing about a Python file.
    if (py ? pythonTests.length === 0 : !isMutableSource(f.path) || input.testFiles.length === 0) continue;
    const abs = join(input.root, f.path);
    let why: string | undefined;
    try {
      why = refuseIfLinked(abs);
    } catch {
      continue; // the file is not in the copy (a deleted file): nothing to mutate
    }
    if (why) return finish(`${f.path} ${why} in the verification copy, so it was not changed`);
    const text = readFileSync(abs, "utf-8");
    originals.set(f.path, text);
    const set = py ? generatePython(f.path, text, f.changedLines, new Set(f.skipLines ?? [])) : generateMutants(f.path, text, f.changedLines, new Set(f.skipLines ?? []));
    summary.invalid += set.invalid;
    if ("unreadable" in set && set.unreadable) summary.note = summary.note ? `${summary.note}; ${f.path}: ${set.unreadable}` : `${f.path}: ${set.unreadable}`;
    if (set.mutants.length > 0) perFile.push({ file: f.path, mutants: set.mutants });
  }

  // Round-robin over files so the budget is spread, not spent on the first file.
  const queue: Mutant[] = [];
  for (let i = 0; perFile.some((p) => i < p.mutants.length); i++) {
    for (const p of perFile) if (i < p.mutants.length) queue.push(p.mutants[i]!);
  }
  if (queue.length === 0) return finish();
  const unavailable = new Set<"js" | "py">();

  const deadline = mutantDeadlineMs(input.initialRunMs);
  try {
    for (let i = 0; i < queue.length; i++) {
      const m = queue[i]!;
      if (summary.tried >= budget.maxMutants || now() - started >= budget.timeMs) {
        summary.notRun += queue.length - i;
        summary.note = (summary.note ? `${summary.note}; ` : "") + (summary.tried >= budget.maxMutants ? `stopped at the limit of ${budget.maxMutants} mutants` : `stopped at the time limit of ${Math.round(budget.timeMs / 1000)} s`);
        break;
      }
      const abs = join(input.root, m.file);
      const original = originals.get(m.file)!;
      const lang = isPythonMutableSource(m.file) ? "py" : "js";
      // A runner that was found missing stays missing for the rest of the check: its other mutants are counted as not run, the other language goes on.
      if (unavailable.has(lang)) {
        summary.notRun += 1;
        continue;
      }
      try {
        writeFileAtomic(abs, applyMutant(original, m));
        const { outcome } = lang === "py" ? runPython(pythonTests, input.root, deadline) : run(input.testFiles, input.root, deadline);
        if (outcome.kind === "unavailable") {
          unavailable.add(lang);
          summary.notRun += 1;
          summary.note = `${summary.note ? `${summary.note}; ` : ""}not checked: ${outcome.reason}`;
          continue;
        }
        summary.tried += 1;
        if (outcome.kind === "killed") summary.killed += 1;
        else if (outcome.kind === "survived") summary.survived.push({ file: m.file, line: m.line, operator: m.operator, description: m.description });
        else if (outcome.kind === "timeout") summary.timedOut += 1;
        else summary.errored += 1;
      } finally {
        writeFileAtomic(abs, original);
      }
    }
  } finally {
    // Belt and braces: whatever happened above, every file is back as it was.
    for (const [path, text] of originals) writeFileAtomic(join(input.root, path), text);
  }
  return finish();
}

/** One line for a person. Names what survived and says plainly what a survivor does and does not prove. Undefined when there is nothing to say. */
export function mutationNote(m: MutationSummary | undefined): string | undefined {
  if (!m) return undefined;
  if (m.tried === 0) return m.note ? `Mutation check: not done (${m.note}).` : undefined;
  const parts = [`${m.killed} of ${m.tried} small edits to the changed lines made a test fail`];
  if (m.survived.length > 0) {
    const shown = m.survived.slice(0, 5).map((s) => `${s.file}:${s.line} (${s.description})`);
    parts.push(`no test noticed: ${shown.join("; ")}${m.survived.length > 5 ? `; and ${m.survived.length - 5} more` : ""}`);
  }
  if (m.errored + m.timedOut > 0) parts.push(`${m.errored + m.timedOut} could not be judged (crashed or timed out)`);
  if (m.notRun > 0) parts.push(`${m.notRun} not run (${m.note ?? "budget spent"})`);
  else if (m.note) parts.push(m.note);
  return `Mutation check: ${parts.join(". ")}. An edit no test noticed can also be one that changes nothing observable. Information only, nothing is blocked.`;
}
