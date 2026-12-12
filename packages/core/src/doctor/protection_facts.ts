// src/doctor/protection_facts.ts
//
// S2.1, `purix doctor`: one screen of what protects a change on this machine, in this folder. Core returns data; the CLI only formats it
// (rule R1: core does not print).
//
// What it reads: settings and what is installed. It does not run a change, call a model or use the network. It starts one short process
// at most (a bubblewrap start probe, Linux only, only when a bubblewrap program is on PATH), and `probeBwrap` replaces even that in tests.
//
// The rule it exists for: a fact reads "on" only when its own input says it is on. A missing compiler, a switch that is off, a hook that is
// not installed, a sandbox that was found but never started: none of these is ever "on". `describeProtection` is a pure function of its
// inputs so that rule is tested over every combination (protection_facts.test.ts), not by example.
//
// The four states:
//   on            the check or protection will run on the next change, going by what was read
//   off           it exists and is switched off, or not installed; the detail says how to turn it on
//   not-checked   Purix cannot say, or the check cannot run here (no compiler, no project, a config it could not read)
//   not-isolated  steps run with no sandbox around them
//
// Limits stated on purpose:
//   - "on" for the always-on checks (the security gate, the syntax check) is read in the code, not proven by running them here.
//   - bubblewrap "started" means one tiny command ran inside it a moment ago. It does not prove a real verification would run there.
//   - sandbox-exec on macOS is reported "on" because the code has that path; it has never been run on a real Mac by anyone who wrote
//     this, and the detail says so.
//   - Nothing here was run on Windows or macOS.
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { lookupModeFrom } from "../security/dep_lookup.js";
import { PACKAGE_EXISTENCE_ON_BY_DEFAULT, readLookupSetting } from "../security/dep_lookup_setting.js";
import { envSnapshot } from "../platform/env.js";
import { purixDir } from "../platform/layout.js";
import { spawnSync } from "../platform/spawn_sync.js";
import { storeExists } from "../manifest/store.js";
import { locateTool } from "../tools/broker.js";
import { HOOK_AGENTS, type HookAgent } from "../hooks/protocol.js";
import { agentLabel, detectHookAgents, readHookInstallState, scopesFor } from "../hooks/install.js";
import { readGitHooksSummary, type GitHooksSummary } from "../hooks/git_hooks.js";
import { describeProjectPolicy, loadProjectPolicy, type ProjectPolicy } from "../config/project_policy.js";
import { loadWaivers, type LoadedWaivers } from "../gates/waivers.js";
import { coverageSettings, type CoverageSettings } from "../verify/coverage_policy.js";
import { mutationSetting } from "../verify/mutation_run.js";

export type FactState = "on" | "off" | "not-checked" | "not-isolated";

export type FactId =
  | "security-gate"
  | "syntax-ts"
  | "syntax-py"
  | "type-check-ts"
  | "type-check-py"
  | "package-existence"
  | "package-advisories"
  | "isolation"
  | "agent-hooks"
  | "git-hooks"
  | "lock-file"
  | "record"
  | "duplication"
  | "policy-profile"
  | "waivers"
  | "coverage-policy"
  | "mutation-check";

export interface ProtectionFact {
  id: FactId;
  label: string;
  state: FactState;
  /** One plain sentence on why it has this state. */
  detail: string;
  /** What to run to change it, when there is something to run. */
  change?: string;
}

export interface ProtectionInputs {
  platform: NodeJS.Platform;
  ci: boolean;
  /** Null when there is no project folder to look at. */
  project: { root: string; recorded: boolean; lockFile: boolean } | null;
  lookup: { registry: boolean; osv: boolean; why: string };
  tools: { typescript: boolean; pyright: boolean; python: boolean };
  isolation: { tool: "bwrap" | "sandbox-exec" | "none"; /** null: never started here (no probe is run for that tool) */ started: boolean | null; strict: boolean };
  agentHooks: { agent: string; label: string; installed: boolean; unreadable?: boolean; partial?: boolean }[];
  gitHooks: GitHooksSummary;
  duplicationCheck: boolean;
  /** S6.3 / S6.4. Optional so a caller written before them is unaffected; gatherProtectionInputs fills both when there is a project. */
  policy?: ProjectPolicy;
  waivers?: LoadedWaivers;
  /** Round 5 (T, task 6): the two settings round 4 added, as the code that uses them will read them. Optional so an old caller is unaffected. */
  checks?: CheckSettings;
}

/** Where a setting's value comes from, in the order a reader should weigh it: the team's file, an environment variable, the profile, the default. */
export type SettingSource = "team-file" | "environment" | "profile" | "default";
export interface CheckSettings {
  coverage: CoverageSettings;
  coverageSource: SettingSource;
  mutation: "off" | "report";
  mutationSource: SettingSource;
  /** The profile name in force (for the wording of "profile"). */
  profile: string;
}

export interface ProtectionReport {
  facts: ProtectionFact[];
  counts: Record<FactState, number>;
  summary: string;
}

const noProject = "no project folder here";

export function describeProtection(i: ProtectionInputs): ProtectionReport {
  const facts: ProtectionFact[] = [];
  const add = (f: ProtectionFact): void => { facts.push(f); };
  const projectless = i.project === null;

  add({ id: "security-gate", label: "Security gate on changed files", state: "on", detail: "Looks for known secret formats, unsafe patterns (SQL built by joining strings, shell, eval) and look-alike npm package names. Read in the code; not run here." });
  add({ id: "syntax-ts", label: "Syntax check, TypeScript and JavaScript", state: "on", detail: "Uses the compiler library built into Purix, so nothing has to be installed." });
  add(i.tools.python
    ? { id: "syntax-py", label: "Syntax check, Python", state: "on", detail: "A python3 or python program was found on PATH. It was found, not started." }
    : { id: "syntax-py", label: "Syntax check, Python", state: "not-checked", detail: "No python3 or python program was found on PATH, so Python files are not syntax-checked.", change: "Install Python 3 and put it on PATH." });

  if (projectless) {
    add({ id: "type-check-ts", label: "Type check, TypeScript", state: "not-checked", detail: `The compiler is looked up in the project (${noProject}), so it cannot be said.` });
    add({ id: "type-check-py", label: "Type check, Python", state: "not-checked", detail: `The checker is looked up in the project (${noProject}), so it cannot be said.` });
  } else {
    add(i.tools.typescript
      ? { id: "type-check-ts", label: "Type check, TypeScript", state: "on", detail: "A TypeScript compiler was found (the project's own, or one installed through Purix). It was found, not started." }
      : { id: "type-check-ts", label: "Type check, TypeScript", state: "not-checked", detail: "No TypeScript compiler was found, so type errors in TypeScript are not caught.", change: "purix tools install typescript" });
    add(i.tools.pyright
      ? { id: "type-check-py", label: "Type check, Python", state: "on", detail: "pyright was found (the project's own, or one installed through Purix). It was found, not started." }
      : { id: "type-check-py", label: "Type check, Python", state: "not-checked", detail: "pyright was not found, so type errors in Python are not caught.", change: "purix tools install pyright" });
  }

  const lookupOff = (what: string): string => `${i.lookup.why}. ${what} is not checked.`;
  add(i.lookup.registry
    ? { id: "package-existence", label: "Do added packages exist", state: "on", detail: `On: ${i.lookup.why}. Sends package names to the registry (npmjs.org or pypi.org).` }
    : { id: "package-existence", label: "Do added packages exist", state: "off", detail: lookupOff("Whether an added package name exists"), change: "purix lookup on (sends package names to the registry; read `purix lookup status` first)" });
  add(i.lookup.osv
    ? { id: "package-advisories", label: "Known advisories for added packages", state: "on", detail: `On: ${i.lookup.why}. Sends package names and exact versions to api.osv.dev.` }
    : { id: "package-advisories", label: "Known advisories for added packages", state: "off", detail: lookupOff("Whether an added package has known advisories"), change: "purix lookup on" });

  add(isolationFact(i));

  if (projectless) {
    add({ id: "record", label: "Record of changes", state: "not-checked", detail: `No Purix record can be read (${noProject}).` });
    add({ id: "lock-file", label: "Lock file for CI", state: "not-checked", detail: `Cannot be looked for (${noProject}).` });
  } else {
    add(i.project!.recorded
      ? { id: "record", label: "Record of changes", state: "on", detail: "This project has a Purix record. Whether it is intact is what `purix check` says." }
      : { id: "record", label: "Record of changes", state: "not-checked", detail: "This folder has no Purix record yet, so nothing is governed here.", change: "purix adopt, or make a change with purix change" });
    add(i.project!.lockFile
      ? { id: "lock-file", label: "Lock file for CI", state: "on", detail: "purix.lock.json is present. Whether CI runs `purix check --strict` against it cannot be seen from here." }
      : { id: "lock-file", label: "Lock file for CI", state: "off", detail: "There is no purix.lock.json, so a CI run cannot compare governed files with a lock.", change: "purix lock" });
  }

  add(agentHooksFact(i));
  add(gitHooksFact(i.gitHooks));

  add(i.duplicationCheck
    ? { id: "duplication", label: "Duplicated-code count", state: "on", detail: "On (PURIX_DUPLICATION_CHECK). It only reports; it never blocks." }
    : { id: "duplication", label: "Duplicated-code count", state: "off", detail: "Off. It only reports and never blocks.", change: "set PURIX_DUPLICATION_CHECK=1" });

  if (i.policy) {
    add(i.policy.source === "file"
      ? { id: "policy-profile", label: "Team policy profile", state: "on", detail: describeProjectPolicy(i.policy) + ". The profile only tightens the optional checks; the trust-gate floor is not affected." }
      : { id: "policy-profile", label: "Team policy profile", state: "off", detail: describeProjectPolicy(i.policy), change: "add purix.policy.json with a profile (relaxed, standard or strict)" });
  }
  if (i.waivers) {
    const w = i.waivers;
    add(w.state === "invalid"
      ? { id: "waivers", label: "Waived findings", state: "not-checked", detail: `${w.problems.join("; ")}.` }
      : { id: "waivers", label: "Waived findings", state: "on", detail: w.active.length === 0 && w.expired.length === 0
          ? "No waivers: every finding counts."
          : `${w.active.length} active waiver${w.active.length === 1 ? "" : "s"} (a waived finding is counted as waived, never as a pass)${w.expired.length > 0 ? `; ${w.expired.length} expired and no longer honoured, so those findings count again` : ""}${w.problems.length > 0 ? `; ${w.problems.length} not honoured (${w.problems.join("; ")})` : ""}.`, change: "purix waive list" });
  }

  if (i.checks) facts.push(...checkSettingFacts(i.checks));

  const counts: Record<FactState, number> = { on: 0, off: 0, "not-checked": 0, "not-isolated": 0 };
  for (const f of facts) counts[f.state]++;
  const head = projectless ? "No project folder here, so the project-specific facts are not checked. " : "";
  return {
    facts,
    counts,
    summary: `${head}${counts.on} on, ${counts.off} off, ${counts["not-checked"]} not checked, ${counts["not-isolated"]} not isolated. This reads settings and what is installed; it does not run a change.${i.ci ? " Running in CI: a stored lookup answer is ignored there." : ""}`,
  };
}

const sourceText = (src: SettingSource, variable: string, profile: string): string =>
  src === "team-file" ? "set by the team file purix.policy.json"
    : src === "environment" ? `set by ${variable} in this environment (no record is kept of it)`
      : src === "profile" ? `from the ${profile} profile in purix.policy.json`
        : "the shipped default; there is no purix.policy.json";

/** The coverage policy and the mutation setting as on, off, or set by the team file. This reads the settings; it does not run either check. */
function checkSettingFacts(c: CheckSettings): ProtectionFact[] {
  const out: ProtectionFact[] = [];
  const cov = c.coverage;
  const covWhy = sourceText(c.coverageSource, "PURIX_COVERAGE_POLICY", c.profile);
  const notes = [...(cov.invalid ?? []), ...(cov.ignored ?? [])].map((n) => ` Note: ${n}.`).join("");
  const label = "Coverage of the changed lines";
  if (cov.policy === "off") {
    out.push({ id: "coverage-policy", label, state: "off", detail: `Off (${covWhy}): coverage is not asked for and nothing is said about it.${notes}`, change: "unset PURIX_COVERAGE_POLICY, or set it to warn" });
  } else if (cov.policy === "block") {
    const pct = Math.round(cov.minimum * 100);
    out.push({ id: "coverage-policy", label, state: "on", detail: `Block (${covWhy}): a change is stopped when fewer than ${pct}% of its measured changed lines were run by a test. Lines nobody could measure are not counted either way.${notes}` });
  } else {
    out.push({ id: "coverage-policy", label, state: "on", detail: `Warn (${covWhy}): the changed lines no test ran are named; nothing is blocked.${notes}` });
  }
  const mWhy = sourceText(c.mutationSource, "PURIX_MUTATION_CHECK", c.profile);
  out.push(c.mutation === "report"
    ? { id: "mutation-check", label: "Do tests catch edits to the changed lines", state: "on", detail: `Report (${mWhy}): a few edits to the changed lines are tried against the tests and the result is reported. It never blocks.` }
    : { id: "mutation-check", label: "Do tests catch edits to the changed lines", state: "off", detail: `Off (${mWhy}). Nothing is tried against the tests.`, change: 'set "mutation_check": "report" in purix.policy.json, or PURIX_MUTATION_CHECK=report' });
  return out;
}

function isolationFact(i: ProtectionInputs): ProtectionFact {
  const { tool, started, strict } = i.isolation;
  const label = "Isolation of compile and test runs";
  if (tool === "bwrap" && started === true) {
    return { id: "isolation", label, state: "on", detail: "bubblewrap is on PATH and one small command ran inside it just now: network off, project read-only. A real verification was not run." };
  }
  if (tool === "bwrap") {
    return { id: "isolation", label, state: "not-isolated", detail: `bubblewrap is on PATH but could not start here (common inside containers), so steps run with no sandbox.${strict ? " PURIX_STRICT_ISOLATION is on, so they are refused instead." : ""}`, change: "Allow user namespaces for bubblewrap, or run where it can start." };
  }
  if (tool === "sandbox-exec") {
    return { id: "isolation", label, state: "on", detail: "sandbox-exec was found, and the code uses it on macOS (network off, writes limited to a scratch folder). It has not been run or tested on a Mac, so treat this as found, not proven." };
  }
  const why = i.platform === "win32"
    ? "Windows has no sandbox tool Purix can use, so steps run with no sandbox around them."
    : i.platform === "darwin"
      ? "sandbox-exec was not found, so steps run with no sandbox around them."
      : "bubblewrap (bwrap) was not found on PATH, so steps run with no sandbox around them.";
  return {
    id: "isolation",
    label,
    state: "not-isolated",
    detail: strict ? `${why} PURIX_STRICT_ISOLATION is on, so those steps are refused instead of run.` : why,
    ...(i.platform === "linux" ? { change: "Install bubblewrap (bwrap)." } : {}),
  };
}

function agentHooksFact(i: ProtectionInputs): ProtectionFact {
  const label = "Edit-blocking hooks in coding agents";
  const agents = i.agentHooks;
  if (agents.length === 0) return { id: "agent-hooks", label, state: "not-checked", detail: "No supported coding agent was found in this folder." };
  const installed = agents.filter((a) => a.installed);
  if (installed.length > 0) {
    const rest = agents.filter((a) => !a.installed).map((a) => a.label);
    return { id: "agent-hooks", label, state: "on", detail: `Installed for ${installed.map((a) => a.label).join(", ")}.${rest.length ? ` Not installed: ${rest.join(", ")}.` : ""} No agent has been shown to load them in a live session by this check.` };
  }
  if (agents.some((a) => a.unreadable)) {
    return { id: "agent-hooks", label, state: "not-checked", detail: `A hook config for ${agents.filter((a) => a.unreadable).map((a) => a.label).join(", ")} could not be read, so it cannot be said.` };
  }
  const partial = agents.filter((a) => a.partial).map((a) => a.label);
  return { id: "agent-hooks", label, state: "off", detail: `${agents.map((a) => a.label).join(", ")} can edit governed files directly.${partial.length ? ` The hook for ${partial.join(", ")} is only partly installed.` : ""}`, change: "purix hooks install" };
}

function gitHooksFact(g: GitHooksSummary): ProtectionFact {
  const label = "Git hooks (pre-commit, pre-push)";
  if (g.kind === "no-repo") return { id: "git-hooks", label, state: "not-checked", detail: "This folder is not inside a git repository." };
  if (g.kind === "hooks-path") return { id: "git-hooks", label, state: "not-checked", detail: `core.hooksPath is set (${g.path}), so git does not read .git/hooks. Add \`purix check\` to the hooks in that folder yourself.` };
  if (g.kind === "unreadable") return { id: "git-hooks", label, state: "not-checked", detail: `Could not read the git hooks: ${g.reason}` };
  if (g.missing.length === 0) return { id: "git-hooks", label, state: "on", detail: "pre-commit and pre-push both run `purix check`. `git commit --no-verify` skips them." };
  return {
    id: "git-hooks",
    label,
    state: "off",
    detail: g.installed.length > 0 ? `Installed: ${g.installed.join(", ")}. Missing: ${g.missing.join(", ")}.` : "Neither pre-commit nor pre-push runs `purix check`.",
    change: "purix git-hooks install",
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Gathering the inputs
// ---------------------------------------------------------------------------------------------------------------------------------

/** Finds a program on PATH without starting anything. On Windows it tries the PATHEXT extensions. Returns the full path, or null. */
export function findOnPath(bin: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string | null {
  const path = env["PATH"] ?? env["Path"] ?? "";
  if (path === "") return null;
  const exts = platform === "win32" ? ["", ...(env["PATHEXT"] ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean)] : [""];
  for (const dir of path.split(platform === "win32" ? ";" : delimiter).filter(Boolean)) {
    for (const ext of exts) {
      const full = join(dir, bin + ext);
      try {
        const st = statSync(full);
        if (!st.isFile()) continue;
        if (platform !== "win32" && (st.mode & 0o111) === 0) continue;
        return full;
      } catch { /* not here */ }
    }
  }
  return null;
}

/** Starts the smallest command inside bubblewrap that uses the same kind of setup as a real run. True only when it ran and exited 0. */
export function probeBwrapStarts(): boolean {
  const r = spawnSync(["bwrap", "--ro-bind", "/", "/", "--unshare-net", "--unshare-pid", "--die-with-parent", "true"], { stdout: "pipe", stderr: "pipe", tier: "T0" });
  return r.exitCode === 0 && !r.stopped;
}

export interface GatherOptions {
  /** The project folder, or null when there is none. The store is found from the current directory, so pass the current directory. */
  root: string | null;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  home?: string;
  /** Test seams. */
  probeBwrap?: () => boolean;
  hasRecord?: (root: string) => boolean;
  locateTool?: (id: "typescript" | "pyright", root: string) => boolean;
  gitHooks?: (root: string) => GitHooksSummary;
}

function truthy(v: string | undefined): boolean {
  return v !== undefined && v !== "" && v !== "0" && v.toLowerCase() !== "false";
}

export function gatherProtectionInputs(opts: GatherOptions): ProtectionInputs {
  const env = opts.env ?? envSnapshot();
  const platform = opts.platform ?? process.platform;
  const home = opts.home ?? homedir();
  const root = opts.root;
  const ci = truthy(env["CI"]);

  // The lookup: the same rule as the gate (lookupModeFrom), applied to this environment.
  const configured = env["PURIX_USER_DIR"];
  const userFolder = configured !== undefined && configured.trim() !== "" ? configured : purixDir(home);
  const stored = readLookupSetting(userFolder);
  const variable = (env["PURIX_DEP_LOOKUP"] ?? "").trim();
  const byDefault = PACKAGE_EXISTENCE_ON_BY_DEFAULT && !ci && stored.state === "unset";
  const mode = lookupModeFrom(env["PURIX_DEP_LOOKUP"], !ci && stored.state === "on", byDefault);
  const why = variable !== ""
    ? `PURIX_DEP_LOOKUP=${variable} decides it`
    : ci && stored.state === "on"
      ? "your setting is on, but it is ignored in CI (name PURIX_DEP_LOOKUP there on purpose)"
      : stored.state === "unset" ? (byDefault ? "you have not decided yet, and the shipped default turns the existence check on until you do" : "you have not been asked or decided yet") : `your setting is ${stored.state}`;

  const locate = opts.locateTool ?? ((id: "typescript" | "pyright", r: string) => locateTool({ baseDir: r }, id) !== null);
  const tools = {
    typescript: root !== null && locate("typescript", root),
    pyright: root !== null && locate("pyright", root),
    python: findOnPath("python3", env, platform) !== null || findOnPath("python", env, platform) !== null,
  };

  // Isolation follows runIsolated(): bubblewrap on Linux, sandbox-exec on macOS, nothing anywhere else (Windows included).
  let isolation: ProtectionInputs["isolation"];
  // The same rule as sandbox_env.ts: any value but "", "0", "false" or "no" turns strict isolation on.
  const strict = !["", "0", "false", "no"].includes((env["PURIX_STRICT_ISOLATION"] ?? "").trim().toLowerCase());
  if (platform === "linux" && findOnPath("bwrap", env, platform) !== null) {
    isolation = { tool: "bwrap", started: (opts.probeBwrap ?? probeBwrapStarts)(), strict };
  } else if (platform === "darwin" && findOnPath("sandbox-exec", env, platform) !== null) {
    isolation = { tool: "sandbox-exec", started: null, strict };
  } else {
    isolation = { tool: "none", started: null, strict };
  }

  let project: ProtectionInputs["project"] = null;
  let agentHooks: ProtectionInputs["agentHooks"] = [];
  let gitHooks: GitHooksSummary = { kind: "no-repo" };
  if (root !== null) {
    project = { root, recorded: (opts.hasRecord ?? (() => storeExists()))(root), lockFile: existsSync(join(root, "purix.lock.json")) };
    agentHooks = readAgentHooks(root, home);
    gitHooks = (opts.gitHooks ?? readGitHooksSummary)(root);
  }

  return { platform, ci, project, lookup: { registry: mode.registry, osv: mode.osv, why }, tools, isolation, agentHooks, gitHooks, duplicationCheck: truthy(env["PURIX_DUPLICATION_CHECK"]), ...(root !== null ? policyInputs(root, env) : {}) };
}

/** Agents used in this folder, plus any that already have a Purix hook, with what their config files say. */
function readAgentHooks(root: string, home: string): ProtectionInputs["agentHooks"] {
  const out: ProtectionInputs["agentHooks"] = [];
  const detected = new Set<HookAgent>(detectHookAgents(root));
  for (const agent of HOOK_AGENTS) {
    const states = scopesFor(agent).map((scope) => readHookInstallState(agent, scope, root, home).state);
    const installed = states.includes("installed");
    if (!installed && !detected.has(agent)) continue;
    out.push({
      agent,
      label: agentLabel(agent),
      installed,
      ...(!installed && states.includes("unreadable") ? { unreadable: true } : {}),
      ...(!installed && states.includes("partial") ? { partial: true } : {}),
    });
  }
  return out;
}

function policyInputs(root: string, env: NodeJS.ProcessEnv): { policy: ProjectPolicy; waivers: LoadedWaivers; checks: CheckSettings } {
  const policy = loadProjectPolicy(root);
  return { policy, waivers: loadWaivers(root, new Date(), policy.settings.waiverMaxDays), checks: checkSettingsFrom(policy, env) };
}

/** The two settings as the verification code reads them (coverageSettings, mutationSetting), plus where each value came from. */
export function checkSettingsFrom(policy: ProjectPolicy, env: NodeJS.ProcessEnv): CheckSettings {
  const read = (name: string): string | undefined => env[name];
  const coverage = coverageSettings(read as never, policy);
  const mutation = mutationSetting(policy, read as never);
  const fromProfile: SettingSource = policy.source === "file" ? "profile" : "default";
  const coverageSource: SettingSource = coverage.policy !== policy.settings.coverage.policy || coverage.minimum !== policy.settings.coverage.minimum
    ? "environment"
    : policy.fileSets.coveragePolicy || policy.fileSets.coverageMinimum ? "team-file" : fromProfile;
  const mutationSource: SettingSource = mutation !== policy.settings.mutationCheck ? "environment" : policy.fileSets.mutationCheck ? "team-file" : fromProfile;
  return { coverage, coverageSource, mutation, mutationSource, profile: policy.profile };
}
