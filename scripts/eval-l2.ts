// scripts/eval-l2.ts
//
// WP-0.1: runner for the L2 classification eval. Library code is packages/core/src/eval/l2/; this file is the command line, the file reading
// and the provider hookup. It is not part of any published package.
//
//   pnpm eval:l2 --dry --budget-usd 1                           canned replies, no key, no network (tests the harness)
//   pnpm eval:l2 --budget-usd 2 --trials 1                      screening run against the configured provider
//   pnpm eval:l2 --budget-usd 10 --trials 3 --out .eval/l2-a    a run to decide on; writes l2-a.jsonl and l2-a.md
//   pnpm eval:l2 --budget-usd 10 --config "high:PURIX_TIER_CHANGE_CLASSIFICATION=high,PURIX_TIER_REPAIR=high" --config "low:PURIX_TIER_CHANGE_CLASSIFICATION=low,PURIX_TIER_REPAIR=low"
//
// It REFUSES to start without --budget-usd (exit 2), and stops before a call that would pass it. The live path calls the real classify and
// repair functions inside a THROWAWAY project folder and user folder (made here, removed at the end), so the eval's budget ledger and call log
// never touch a real project's. A second guard sits under the first: the throwaway project's own cost ceiling is set to the budget.
// It records ids, tokens, cost, latency and outcomes per case run. It never records prompts, files or replies.
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { DEFAULT_CASES_DIR, loadCases } from "../packages/core/src/eval/l2/loader.ts";
import { dryReply, loadReference } from "../packages/core/src/eval/l2/dry.ts";
import { CHARS_PER_TOKEN } from "../packages/core/src/llm/context/tokens.ts";
import { runL2, type L2Config, type RunCase } from "../packages/core/src/eval/l2/runner.ts";
import { formatL2Report } from "../packages/core/src/eval/l2/report.ts";
import { L2_KINDS, type L2Case, type L2Kind } from "../packages/core/src/eval/l2/schema.ts";

function fail(message: string): never {
  process.stderr.write(`eval-l2: ${message}\n`);
  process.exit(2);
}

const { values } = parseArgs({
  options: {
    "budget-usd": { type: "string" },
    dry: { type: "boolean", default: false },
    trials: { type: "string", default: "1" },
    config: { type: "string", multiple: true },
    kinds: { type: "string" },
    ids: { type: "string" },
    set: { type: "string" },
    "cases-dir": { type: "string", default: DEFAULT_CASES_DIR },
    provider: { type: "string" },
    out: { type: "string" },
    help: { type: "boolean", default: false },
  },
  strict: true,
});

if (values.help) {
  process.stdout.write(
    'Usage: pnpm eval:l2 --budget-usd <n> [--dry] [--trials 1] [--config "<id>:<ENV>=<value>,<ENV>=<value>" ...] [--kinds classify,repair,untrusted] [--ids a,b] [--set regression|capability] [--cases-dir <dir>] [--provider <id>] [--out <path>]\n' +
      "A configuration is a name and the PURIX_* settings applied around each case (for example PURIX_TIER_REPAIR=high). With no --config there is one, named \"default\".\n",
  );
  process.exit(0);
}

const budgetUsd = Number(values["budget-usd"]);
if (values["budget-usd"] === undefined || !Number.isFinite(budgetUsd) || budgetUsd <= 0) {
  fail("--budget-usd is required and must be a positive number. The run will not start without a spending limit.");
}
const trials = Number(values.trials);
if (!Number.isInteger(trials) || trials < 1) fail("--trials must be an integer of at least 1");

// ---- configurations ------------------------------------------------------------------------------------------------

function parseConfig(raw: string): L2Config {
  const m = /^([A-Za-z0-9][A-Za-z0-9_-]*):(.+)$/.exec(raw);
  if (!m) fail(`--config "${raw}": expected <id>:<ENV>=<value>[,<ENV>=<value>...]`);
  const settings: Record<string, string> = {};
  for (const pair of m[2]!.split(",")) {
    const eq = pair.indexOf("=");
    const key = pair.slice(0, eq);
    if (eq < 1 || !/^PURIX_[A-Z0-9_]+$/.test(key)) fail(`--config "${raw}": "${pair}" must be a PURIX_* variable and a value`);
    settings[key] = pair.slice(eq + 1);
  }
  return { id: m[1]!, settings };
}
const configs: L2Config[] = (values.config ?? []).length > 0 ? (values.config ?? []).map(parseConfig) : [{ id: "default" }];
if (new Set(configs.map((c) => c.id)).size !== configs.length) fail("--config ids must be different from each other");

// ---- cases ---------------------------------------------------------------------------------------------------------

let cases: L2Case[];
try {
  cases = loadCases(resolve(values["cases-dir"] ?? DEFAULT_CASES_DIR));
} catch (err) {
  fail(err instanceof Error ? err.message : "could not load the case files");
}
if (values.kinds) {
  const kinds = values.kinds.split(",").map((k) => k.trim()) as L2Kind[];
  if (kinds.some((k) => !L2_KINDS.includes(k))) fail(`--kinds must be a list from ${L2_KINDS.join(", ")}`);
  cases = cases.filter((c) => kinds.includes(c.kind));
}
if (values.ids) {
  const ids = new Set(values.ids.split(",").map((s) => s.trim()));
  cases = cases.filter((c) => ids.has(c.id));
}
if (values.set) {
  if (values.set !== "regression" && values.set !== "capability") fail('--set must be "regression" or "capability"');
  cases = cases.filter((c) => c.set === values.set);
}
if (cases.length === 0) fail("no cases left after filtering");

// ---- model ---------------------------------------------------------------------------------------------------------

let runCase: RunCase;
let estimateUsd: (c: L2Case, config: L2Config) => number;
let providerName: string | undefined;
let cleanup = (): void => {};
let ledgerCheck: (() => string) | undefined;

if (values.dry) {
  const ref = loadReference();
  runCase = async (c, ctx) => dryReply(c, ctx, ref);
  estimateUsd = () => 0;
} else {
  if (values.provider) process.env.PURIX_LLM_PROVIDER = values.provider;
  const { activeProviderId, listProviders, priceFor } = await import("../packages/core/src/llm/providers.ts");
  const { resolveCredential } = await import("../packages/core/src/security/user_secrets.ts");
  const { classifyModification, classifyRepair } = await import("../packages/core/src/llm/classify.ts");
  const { makeLiveRunCase } = await import("../packages/core/src/eval/l2/live.ts");
  const { closeDb } = await import("../packages/core/src/manifest/store.ts");

  // Resolve the provider and its key from the person's real setup BEFORE the throwaway folders replace it, then hand both over through the environment.
  let providerId: string;
  try {
    providerId = activeProviderId();
  } catch (err) {
    fail(err instanceof Error ? err.message : "no provider is configured");
  }
  if (providerId === "custom") fail('the "custom" provider is not supported by eval:l2: its endpoint settings live in the real project folder. Use a registry provider, or --dry.');
  const def = listProviders().find((p) => p.id === providerId);
  if (!def) fail(`provider "${providerId}" is not in the registry`);
  const cred = resolveCredential(def.keyEnvVar);
  if (!cred) fail(`${def.keyEnvVar} is not available. Set it (purix secret set ${def.keyEnvVar}) or export it, then run again. The key is never printed or written.`);
  providerName = providerId;

  // Where the real project's state lives, so the end of the run can show it was not touched.
  const realProject = process.cwd();
  const ledgerFiles = [join(realProject, ".purix")];
  const stamp = (): string => ledgerFiles.map((f) => (existsSync(f) ? `${statSync(f).mtimeMs}` : "absent")).join("|");
  const before = stamp();

  const projectDir = mkdtempSync(join(tmpdir(), "purix-eval-l2-project-"));
  const userDir = mkdtempSync(join(tmpdir(), "purix-eval-l2-user-"));
  process.env.PURIX_USER_DIR = userDir;
  process.env.PURIX_LLM_PROVIDER = providerId;
  process.env[def.keyEnvVar] = cred.value;
  process.env.PURIX_COST_CEILING_USD = String(budgetUsd); // the second guard: the provider layer's own ceiling, in the throwaway project
  process.chdir(projectDir);

  const notesPath = join(projectDir, "AGENTS.md");
  runCase = makeLiveRunCase({
    classify: (id, instruction, files) => classifyModification(id, instruction, files),
    repair: (id, operation, files, failure, attempt) => classifyRepair(id, operation, files, failure, attempt),
    applySettings: (settings) => {
      const saved = new Map<string, string | undefined>();
      for (const [k, v] of Object.entries(settings ?? {})) {
        saved.set(k, process.env[k]);
        process.env[k] = v;
      }
      return () => {
        for (const [k, v] of saved) {
          if (v === undefined) delete process.env[k];
          else process.env[k] = v;
        }
      };
    },
    writeProjectNotes: (notes) => {
      if (notes === undefined) rmSync(notesPath, { force: true });
      else writeFileSync(notesPath, notes);
    },
  });
  estimateUsd = (c, config) => {
    const tier = config.settings?.[c.kind === "repair" ? "PURIX_TIER_REPAIR" : "PURIX_TIER_CHANGE_CLASSIFICATION"] === "high" ? "high" : "low";
    const p = priceFor(providerId, tier);
    const inTok = (c.files.reduce((a, f) => a + f.content.length, 0) + c.instruction.length + (c.projectNotes?.length ?? 0) + 7000) / CHARS_PER_TOKEN;
    return (inTok / 1e6) * p.input + (1500 / 1e6) * p.output;
  };
  cleanup = () => {
    closeDb();
    process.chdir(realProject);
    rmSync(projectDir, { recursive: true, force: true });
    rmSync(userDir, { recursive: true, force: true });
  };
  ledgerCheck = () => `real project's .purix folder ${stamp() === before ? "untouched (same modification time before and after)" : "CHANGED during the run: investigate"}`;
}

// ---- run -----------------------------------------------------------------------------------------------------------

const outBase = values.out ? resolve(values.out) : null;
if (outBase) {
  mkdirSync(dirname(outBase), { recursive: true });
  writeFileSync(`${outBase}.jsonl`, "");
}
process.stderr.write(`eval-l2: ${cases.length} cases x ${configs.length} configuration(s) x ${trials} trial(s), budget $${budgetUsd}${values.dry ? " (dry run)" : ""}\n`);

let result;
try {
  result = await runL2({
    cases,
    configs,
    trials,
    runCase,
    budgetUsd,
    estimateUsd,
    onRecord: (r) => {
      if (outBase) appendFileSync(`${outBase}.jsonl`, `${JSON.stringify(r)}\n`);
    },
  });
} finally {
  cleanup();
}

const report = formatL2Report(result.records, {
  dry: values.dry === true,
  provider: providerName,
  cases: cases.length,
  trials,
  spentUsd: result.spentUsd,
  budgetUsd,
  stoppedForBudget: result.stoppedForBudget,
  notRun: result.notRun,
});
if (outBase) writeFileSync(`${outBase}.md`, report);
process.stdout.write(report);
if (ledgerCheck) process.stderr.write(`eval-l2: ${ledgerCheck()}\n`);
if (outBase) process.stderr.write(`eval-l2: wrote ${outBase}.jsonl and ${outBase}.md\n`);
