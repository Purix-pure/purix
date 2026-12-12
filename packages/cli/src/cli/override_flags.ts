// packages/cli/src/cli/override_flags.ts
//
// F03-09. `--override <reason>` used to arm the budget guard, the security gate and (at an abort) the trust gate with one reason,
// so a person who only meant to get past a cost stop also switched off the security gate. Research 03 task 6.1, option B: one
// flag per gate, each naming the gate it skips. The old flag is refused with a message that says what to use instead; it is
// not mapped to "all three", because that is the behaviour being removed.
import { Option, type Command } from "commander";

export interface OverrideFlagOptions {
  /** The retired single flag. Only ever read to refuse it. */
  override?: string;
  overrideBudget?: string;
  overrideSecurity?: string;
  overrideTrust?: string;
  /** S2.13: the one-run override of the coverage block. Only the commands that verify a change take it (see addCoverageOverrideOption). */
  overrideCoverage?: string;
}

export interface GateOverrides {
  budget?: string;
  security?: string;
  trust?: string;
  coverage?: string;
}

export const LEGACY_OVERRIDE_MESSAGE =
  "--override no longer exists: one flag used to skip the budget guard, the security gate and the trust gate together. " +
  "Name the gate you mean: --override-budget <reason>, --override-security <reason> or --override-trust <reason>. " +
  "Nothing was run.";

/** Turns the parsed flags into one reason per gate. Throws (with a message fit to print) when the flags cannot be honoured. */
export function resolveGateOverrides(opts: OverrideFlagOptions): GateOverrides {
  if (opts.override !== undefined) throw new Error(LEGACY_OVERRIDE_MESSAGE);
  const out: GateOverrides = {};
  const pairs: [keyof GateOverrides, string, string | undefined][] = [
    ["budget", "--override-budget", opts.overrideBudget],
    ["security", "--override-security", opts.overrideSecurity],
    ["trust", "--override-trust", opts.overrideTrust],
    ["coverage", "--override-coverage", opts.overrideCoverage],
  ];
  for (const [gate, flag, reason] of pairs) {
    if (reason === undefined) continue;
    if (reason.trim() === "") throw new Error(`${flag} needs a reason in words; an empty reason is not accepted. Nothing was run.`);
    out[gate] = reason;
  }
  return out;
}

/** Adds the three per-gate flags (and the hidden retired one, so it can be refused with an explanation) to a command. */
export function addOverrideOptions(cmd: Command): Command {
  return cmd
    .option("--override-budget <reason>", "Skip the cost guard once, with a reason (recorded in the audit chain)")
    .option("--override-security <reason>", "Skip the security gate once, with a reason (recorded in the audit chain)")
    .option("--override-trust <reason>", "Go on after a trust-gate stop, with a reason (still asks for approval; recorded)")
    .addOption(new Option("--override <reason>", "retired: use --override-budget, --override-security or --override-trust").hideHelp());
}

/**
 * S2.13: adds `--override-coverage <reason>`. Kept apart from addOverrideOptions on purpose: it belongs to the commands that verify a change to
 * existing code (change, modify), not to every command that takes a gate override. It lifts a coverage `block` for one run, the reason goes to the
 * audit chain before the block is lifted, and the result still says the policy would have stopped the change.
 */
export function addCoverageOverrideOption(cmd: Command): Command {
  return cmd.option("--override-coverage <reason>", "Go on once past a coverage block, with a reason (recorded in the audit chain; the result still says the policy would have stopped it)");
}
