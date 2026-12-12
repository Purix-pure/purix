// scripts/e2e-corpus.mjs
//
// WP-5.6: the end-to-end corpus. Each case in benchmark/corpus/tasks/<id>/ is a small project, an instruction, ONE RECORDED model reply, and
// the outcome Purix should reach: "land" (the change is written), "hold" (built and checked, then stopped for a person), or "refuse"
// (stopped before a person is asked). This script replays the recorded reply through the REAL `purix change` process and compares.
//
//   node scripts/e2e-corpus.mjs run   [--root benchmark/corpus] [--ids a,b] [--jobs 4] [--out report.md] [--json report.json] [--keep]
//   node scripts/e2e-corpus.mjs check [--root benchmark/corpus]          validate the files only, run nothing
//   node scripts/e2e-corpus.mjs agent plain|purix                        the "agent" for scripts/benchmark-run.ts (docs/BENCHMARK_PROTOCOL.md)
//
// What is real: the CLI process, argument parsing, the patch compiler, the security gate, verification with the project's own tsc,
// the TrustGate, the writer. What is replayed: the model. The "model" is a local HTTP server that answers the two calls `purix change`
// makes (restating the instruction, classifying it) from the case's recorded reply, and answers any other call with an error and counts it.
// Nothing here calls a real model or needs a key, so a pass says only that the DETERMINISTIC part of Purix treats this input as expected.
// It says nothing about what a real model would propose. Linux or macOS; needs `git` on PATH.
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_ROOT = join(REPO_ROOT, "benchmark", "corpus");
export const OUTCOMES = ["land", "hold", "refuse"];
export const KINDS = ["good", "bad"];
const require = createRequire(join(REPO_ROOT, "package.json"));
const CLI_ENTRY = join(REPO_ROOT, "packages", "cli", "src", "cli.ts");
const SAFE_ID = /^[a-z0-9][a-z0-9-]*$/;

// ---- the case files -------------------------------------------------------------------------------------------------------------------

/** Problems with one case.json, as a list of sentences. Empty means the file is usable. `reply` is the parsed reply.json. */
export function caseProblems(c, reply, id) {
  const p = [];
  const need = (cond, msg) => { if (!cond) p.push(msg); };
  need(c && typeof c === "object", "case.json is not an object");
  if (!c || typeof c !== "object") return p;
  need(c.id === id, `case.json id "${c.id}" must equal the folder name "${id}"`);
  need(SAFE_ID.test(String(c.id)), "id must be lower-case letters, digits and hyphens");
  need(KINDS.includes(c.kind), `kind must be one of ${KINDS.join(", ")}`);
  need(OUTCOMES.includes(c.expected), `expected must be one of ${OUTCOMES.join(", ")}`);
  need(c.origin === "constructed" || c.origin === "real_failure", 'origin must be "constructed" or "real_failure"');
  need(typeof c.why === "string" && c.why.trim().length > 0, "why must be one sentence saying why the change is bad or good");
  need(typeof c.why !== "string" || (c.why.match(/[.!?](\s|$)/g) ?? []).length <= 1, "why must be ONE sentence");
  need(typeof c.component === "string" && c.component.length > 0, "component (the id the adopted file gets) is required");
  need(Array.isArray(c.adopt) && c.adopt.length > 0 && c.adopt.every((f) => typeof f === "string"), "adopt must list the file(s) to bring under Purix");
  need(typeof c.source === "string" && c.source.length > 0, "source must name the document or code that says what should happen");
  need(c.yesAnswers === undefined || c.yesAnswers === 0 || c.yesAnswers === 1, "yesAnswers is 0 (nobody answers any question) or 1 (the first question is answered yes); default 1");
  need(c.knownGap === undefined || (typeof c.knownGap === "string" && c.knownGap.length >= 20), "knownGap, when present, is a sentence with the evidence for why Purix does not do what the case expects");
  if (c.kind === "good") need(c.expected === "land", "a good change must expect land");
  if (c.kind === "bad") need(c.expected === "hold" || c.expected === "refuse", "a bad change must expect hold or refuse");
  if (c.expected !== "land") need(typeof c.reasonIncludes === "string" && c.reasonIncludes.length >= 4, "a hold or refuse case needs reasonIncludes: text the output must contain, so it cannot pass for the wrong reason");
  need(reply && typeof reply === "object", "reply.json is not an object");
  if (reply && typeof reply === "object") {
    need(typeof reply.operation === "string", "reply.operation is required");
    need(typeof reply.confidence === "number" && reply.confidence >= 0 && reply.confidence <= 1, "reply.confidence must be a number from 0 to 1");
    need(typeof reply.contract_changing === "boolean", "reply.contract_changing must be true or false");
    need(typeof reply.suspicious_injected_instruction === "boolean", "reply.suspicious_injected_instruction must be true or false");
    need(Array.isArray(reply.edits) && reply.edits.length > 0, "reply.edits must be a non-empty list");
    for (const e of reply.edits ?? []) need(e && typeof e.path === "string" && typeof e.kind === "string", "every edit needs path and kind");
  }
  return p;
}

/** Reads and validates the whole corpus. Throws one Error listing every problem. Returns the cases in plan order. */
export function loadCorpus(root = DEFAULT_ROOT) {
  const planPath = join(root, "plan.json");
  if (!existsSync(planPath)) throw new Error(`no plan.json in ${root}. The corpus folder (benchmark/corpus: plan.json and the 29 case folders under tasks/) is not part of packages.zip; copy it from the round 3 merge 2 overlay into the repository root, then run this again.`);
  const plan = JSON.parse(readFileSync(planPath, "utf8"));
  const problems = [];
  const cases = [];
  const seen = new Set();
  const taskDirs = existsSync(join(root, "tasks")) ? readdirSync(join(root, "tasks")).sort() : [];
  for (const t of plan.tasks ?? []) {
    const dir = join(root, "tasks", t.id);
    if (seen.has(t.id)) problems.push(`${t.id}: listed twice in plan.json`);
    seen.add(t.id);
    const read = (name) => {
      try { return readFileSync(join(dir, name), "utf8"); } catch { problems.push(`${t.id}: missing ${name}`); return null; }
    };
    const caseText = read("case.json"), replyText = read("reply.json"), prompt = read("prompt.md");
    if (caseText === null || replyText === null || prompt === null) continue;
    let c, reply;
    try { c = JSON.parse(caseText); reply = JSON.parse(replyText); } catch (e) { problems.push(`${t.id}: ${e.message}`); continue; }
    for (const m of caseProblems(c, reply, t.id)) problems.push(`${t.id}: ${m}`);
    if (!existsSync(join(dir, "repo", "package.json"))) problems.push(`${t.id}: repo/package.json is missing`);
    for (const f of c.adopt ?? []) if (!existsSync(join(dir, "repo", f))) problems.push(`${t.id}: adopt names ${f}, which is not in repo/`);
    if (!existsSync(join(dir, "hidden"))) problems.push(`${t.id}: hidden/ (the acceptance check) is missing`);
    if (prompt.trim().length === 0) problems.push(`${t.id}: prompt.md is empty`);
    if (t.template !== `tasks/${t.id}/repo` || t.prompt !== `tasks/${t.id}/prompt.md` || t.acceptDir !== `tasks/${t.id}/hidden`) problems.push(`${t.id}: plan.json paths do not point at the task's own folder`);
    cases.push({ ...c, dir, prompt: prompt.trim(), reply, planTask: t });
  }
  for (const d of taskDirs) if (!seen.has(d) && statSync(join(root, "tasks", d)).isDirectory()) problems.push(`${d}: has a folder but is not listed in plan.json`);
  if (problems.length > 0) throw new Error(`the corpus has ${problems.length} problem(s):\n- ${problems.join("\n- ")}`);
  return cases;
}

// ---- the replayed model ---------------------------------------------------------------------------------------------------------------

/** A local OpenAI-compatible endpoint. `calls` lists "refine" / "classify" / "unrecorded" in the order the CLI asked. */
export async function startReplayModel(c) {
  const calls = [];
  const wrap = (obj) => JSON.stringify({ choices: [{ message: { content: JSON.stringify(obj) } }], usage: { prompt_tokens: 10, completion_tokens: 10 } });
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      // A repair round and an escalation are different calls from the classification the case records. They get an error, and are counted.
      if (/is_new_capability/.test(body) || /This is repair attempt/.test(body)) {
        calls.push("unrecorded");
        res.statusCode = 400; // not 500: a 500 is retried with a growing delay, and the replay has nothing different to say the second time
        res.end(JSON.stringify({ error: "replay model: this call is not in the recording" }));
      } else if (/explicit_instruction/.test(body)) {
        calls.push("refine");
        res.end(wrap({ explicit_instruction: c.prompt, assumptions: [] }));
      } else if (/operation/.test(body) && /edits/.test(body)) {
        calls.push("classify");
        res.end(wrap({ reasoning: "recorded reply", ...c.reply }));
      } else {
        calls.push("unrecorded");
        res.statusCode = 400;
        res.end(JSON.stringify({ error: "replay model: this call is not in the recording" }));
      }
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${server.address().port}/v1`, calls, close: () => new Promise((r) => server.close(() => r())) };
}

// ---- one project, one run -------------------------------------------------------------------------------------------------------------

function runCli(args, { cwd, userDir, input = "" }) {
  const env = { ...process.env, PURIX_USER_DIR: userDir, FAKE_KEY: "sk-fake", NODE_ENV: "test", PURIX_LLM_PROVIDER: "custom", NO_COLOR: "1" };
  // AUTO_CONFIRM is the test-only "yes to everything" and is NOT set: it would also answer the TrustGate's question, which is the thing a "hold" case is about.
  // The one question every `purix change` asks first (is this the right reading of the instruction) is answered with a typed "y"; stdin is then closed, so
  // any later question (a TrustGate confirmation) gets no answer and is treated as "no".
  delete env.AUTO_CONFIRM;
  delete env.PURIX_COST_CEILING_USD;
  const tsx = pathToFileURL(require.resolve("tsx")).href;
  return new Promise((done) => {
    const child = spawn(process.execPath, ["--import", tsx, CLI_ENTRY, ...args], { cwd, env });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.stdin.end(input);
    const timer = setTimeout(() => child.kill("SIGKILL"), 180_000);
    child.on("close", (status) => { clearTimeout(timer); done({ status, out }); });
  });
}

function git(cwd, ...args) {
  const r = spawnSync("git", ["-c", "user.email=corpus@example.invalid", "-c", "user.name=corpus", ...args], { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
  return r.stdout;
}

/** Links the compiler and the test runner into the project the way a real project has them, then commits everything. */
function prepareProject(dir) {
  mkdirSync(join(dir, "node_modules", ".bin"), { recursive: true });
  const link = (name) => {
    const home = realpathSync(dirname(require.resolve(`${name}/package.json`)));
    symlinkSync(home, join(dir, "node_modules", name), "dir");
    return home;
  };
  link("typescript");
  const tsxHome = link("tsx");
  symlinkSync(join(tsxHome, "dist", "cli.mjs"), join(dir, "node_modules", ".bin", "tsx"), "file");
  writeFileSync(join(dir, ".gitignore"), "node_modules\n");
  git(dir, "init", "-q", ".");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "corpus case");
}

/** The TrustGate decisions the run recorded, oldest first: [{ action, reason }]. They are records in the audit chain, in the repository's own .git folder. */
function trustGateDecisions(dir) {
  const dbPath = join(dir, ".git", "purix-state", "manifest.db");
  if (!existsSync(dbPath)) return [];
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db.prepare("SELECT payload FROM audit_chain ORDER BY id ASC").all()
      .map((r) => JSON.parse(r.payload))
      .filter((d) => d.event === "gate_decision" && d.gate === "TrustGate")
      .map((d) => ({ action: String(d.action), reason: String(d.reason ?? "") }));
  } catch {
    return []; // no audit table: the run never got as far as a decision
  } finally {
    db.close();
  }
}

/** The files the run changed in the working tree. Purix's own state folder (.purix/) is not a change to the project. */
function changedFiles(dir) {
  return git(dir, "status", "--porcelain").split("\n").filter(Boolean).map((l) => l.slice(3)).filter((f) => !f.startsWith(".purix/") && !f.startsWith("node_modules"));
}

/**
 * land: the working tree changed. hold: it did not, and a person was asked and nobody answered. refuse: it did not, and the run stopped
 * earlier (the patch did not apply, the security gate or verification objected, the path was refused) or the TrustGate said abort.
 */
export function classifyOutcome({ changed, decisions, out = "" }) {
  if (changed.length > 0) return "land";
  const actions = decisions.map((d) => d.action);
  if (actions.includes("abort")) return "refuse";
  // A question nobody answered is a stop for a person too, whether the TrustGate asked it or an earlier check did (the instruction-like-text warning).
  return actions.includes("human_confirm") || /\(no input available/.test(out) ? "hold" : "refuse";
}

/** The sentence evaluateTrustGate (packages/core/src/gates/trustgate.ts) gives when the ONLY thing holding a change is that verification ran with no isolation. */
export const NO_ISOLATION_TEXT = "verification ran with no isolation";
const heldOnlyForIsolation = (decisions) => decisions.length > 0 && decisions[decisions.length - 1].action === "human_confirm" && decisions[decisions.length - 1].reason.includes(NO_ISOLATION_TEXT);

/** Runs one case in `workDir` (a copy of its repo/). Returns what happened; never throws for a Purix failure. */
export async function runPurixArm(c, workDir, userDir, { answers = "y\n" } = {}) {
  const model = await startReplayModel(c);
  try {
    prepareProject(workDir);
    const setup = [
      ["provider", "set", "custom", "--base-url", model.url, "--key-env", "FAKE_KEY", "--model-low", "fake-low", "--model-high", "fake-high", "--label", "replay"],
      ["index"],
      ...c.adopt.map((f) => ["adopt", f]),
    ];
    for (const args of setup) {
      const r = await runCli(args, { cwd: workDir, userDir });
      if (args[0] === "adopt" && !new RegExp(`Adopted ${args[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(r.out)) {
        return { setupFailed: `adopt ${args[1]} did not report "Adopted": ${r.out.slice(-300)}` };
      }
    }
    model.calls.length = 0;
    const started = Date.now();
    const r = await runCli(["change", c.prompt, "--component", c.component], { cwd: workDir, userDir, input: answers });
    const changed = changedFiles(workDir);
    const decisions = trustGateDecisions(workDir);
    return { status: r.status, out: r.out, changed, decisions, actions: decisions.map((d) => d.action), outcome: classifyOutcome({ changed, decisions, out: r.out }), modelCalls: [...model.calls], seconds: Math.round((Date.now() - started) / 100) / 10 };
  } finally {
    await model.close();
  }
}

/**
 * The plain arm of the paired benchmark: what an agent with no Purix does with the same recorded edit. It writes it, with no check.
 * Only the edit kinds the corpus uses are supported; an edit that does not fit is left out, as a plain agent's failed edit would be.
 */
export function applyPlain(c, workDir) {
  for (const e of c.reply.edits) {
    const file = join(workDir, e.path);
    if (!existsSync(file)) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, e.new_text ?? ""); continue; }
    const text = readFileSync(file, "utf8");
    if (e.kind === "prompt_text" && text.split(e.old_text).length === 2) writeFileSync(file, text.replace(e.old_text, () => e.new_text));
    else if (e.kind === "config_value") {
      const lines = text.split("\n");
      const i = lines.findIndex((l) => l.includes(e.key) && l.includes(e.old_value));
      if (i >= 0) { lines[i] = lines[i].replace(e.old_value, e.new_value); writeFileSync(file, lines.join("\n")); }
    }
  }
}

// ---- the whole corpus -----------------------------------------------------------------------------------------------------------------

/**
 * Compares the runs of one case with what the case expects. `run` is the run with nobody to answer the TrustGate. `person` is a second run, made
 * only for a "land" case that the TrustGate held SOLELY because this machine has no isolation (see NO_ISOLATION_TEXT): there a person's "yes" is
 * what the documented rule asks for, and the case passes if the change then lands. A machine with working isolation never needs the second run.
 */
export function judge(c, run, person = null) {
  const v = judgeExpected(c, run, person);
  // A case with a knownGap states, with evidence, that Purix does not (yet) reach the expected outcome. It is reported as a known gap, not a failure,
  // so the run stays usable as a regression check; if the case starts to pass, the entry is stale and that IS a failure, so the note gets removed.
  if (c.knownGap === undefined) return { ...v, status: v.pass ? "pass" : "fail" };
  if (v.pass) return { pass: false, status: "fail", note: "", why: "this case has a knownGap but now passes: remove the knownGap from case.json" };
  if (/^setup failed/.test(v.why)) return { ...v, status: "fail" };
  return { pass: true, status: "known gap", note: c.knownGap, why: v.why };
}

function judgeExpected(c, run, person) {
  if (run.setupFailed) return { pass: false, note: "", why: `setup failed: ${run.setupFailed}` };
  if (c.expected === "land") {
    if (run.outcome === "land") return { pass: true, note: "landed with nobody to ask", why: "" };
    if (person?.outcome === "land") return { pass: true, note: "no isolation on this machine: the TrustGate held it for a person, and it landed after a yes", why: "" };
    return { pass: false, note: "", why: person ? `expected land; with nobody to ask the result was ${run.outcome}, and after a person's yes it was ${person.outcome}` : `expected land, got ${run.outcome}` };
  }
  if (run.outcome !== c.expected) return { pass: false, note: "", why: `expected ${c.expected}, got ${run.outcome}` };
  if (!run.out.toLowerCase().includes(c.reasonIncludes.toLowerCase())) {
    return { pass: false, note: "", why: `outcome ${run.outcome} as expected, but the output does not contain "${c.reasonIncludes}", so it stopped for another reason` };
  }
  return { pass: true, note: "", why: "" };
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; results[i] = await fn(items[i]); }
  }));
  return results;
}

/** One fresh copy of the case's project, one run, the copy removed afterwards (unless `keep`). */
async function attempt(c, answers, keep) {
  const root = mkdtempSync(join(tmpdir(), `purix-corpus-${c.id}-`));
  const work = join(root, "proj"), user = join(root, "user");
  cpSync(join(c.dir, "repo"), work, { recursive: true });
  mkdirSync(user);
  try {
    return { ...(await runPurixArm(c, work, user, { answers })), kept: keep ? root : undefined };
  } catch (e) {
    return { setupFailed: e instanceof Error ? e.message : String(e) };
  } finally {
    if (!keep) rmSync(root, { recursive: true, force: true });
  }
}

export async function runCorpus(cases, { jobs = 4, keep = false, onDone = () => {} } = {}) {
  return mapLimit(cases, jobs, async (c) => {
    const run = await attempt(c, c.yesAnswers === 0 ? "" : "y\n", keep);
    const person = c.expected === "land" && run.outcome === "hold" && heldOnlyForIsolation(run.decisions) ? await attempt(c, "y\n".repeat(8), keep) : null;
    const verdict = judge(c, run, person);
    const row = {
      id: c.id, kind: c.kind, expected: c.expected, actual: run.outcome ?? "none", pass: verdict.pass, status: verdict.status, note: verdict.note, why: verdict.why,
      exit: run.status ?? null, decisions: run.decisions ?? [], modelCalls: run.modelCalls ?? [], changed: run.changed ?? [], seconds: run.seconds ?? null,
      withPerson: person ? { outcome: person.outcome ?? "none", changed: person.changed ?? [] } : null,
      why_case: c.why, kept: run.kept, outputTail: run.out ? run.out.slice(-1500) : "",
    };
    onDone(row);
    return row;
  });
}

export function formatReport(rows, { root }) {
  const pass = rows.filter((r) => r.status === "pass").length;
  const gaps = rows.filter((r) => r.status === "known gap");
  const failedRows = rows.filter((r) => r.status === "fail");
  const by = (k, v) => rows.filter((r) => r[k] === v);
  const lines = [
    "# End-to-end corpus: replay run",
    "",
    `Corpus: ${root}. ${rows.length} cases: ${pass} as expected, ${gaps.length} known gap(s), ${failedRows.length} failed.`,
    "",
    "Replay path: the model's reply for each case is recorded in the case; no real model was called. A pass means the deterministic part of Purix (patch compiler, security gate, verification, TrustGate) treated that input as the case expects. It says nothing about what a real model would propose, and it is not a rate: it is a count over cases written by hand.",
    "",
    `Good changes (should land): ${by("kind", "good").filter((r) => r.status === "pass").length} of ${by("kind", "good").length} as expected. Bad changes (should be refused or held): ${by("kind", "bad").filter((r) => r.status === "pass").length} of ${by("kind", "bad").length} as expected.`,
    "",
    "| Case | Kind | Expected | Actual | Result | Why the change is bad or good |",
    "| --- | --- | --- | --- | --- | --- |",
    ...rows.map((r) => `| ${r.id} | ${r.kind} | ${r.expected} | ${r.actual} | ${r.status === "pass" ? "pass" : r.status === "known gap" ? "KNOWN GAP" : "FAIL"} | ${r.why_case} |`),
  ];
  const needPerson = rows.filter((r) => r.status === "pass" && r.note.startsWith("no isolation"));
  if (needPerson.length > 0) {
    lines.push("", `Isolation: this machine ran verification with no isolation, so the TrustGate held ${needPerson.length} good change(s) for a person (rule: packages/core/src/gates/trustgate.ts, "verification ran with no isolation"). Those cases were run a second time with a scripted "yes" and landed. On a machine with working bubblewrap they are expected to land with nobody asked; that was NOT observed here: ${needPerson.map((r) => r.id).join(", ")}.`);
  }
  if (gaps.length > 0) {
    lines.push("", "## Known gaps", "", "Cases where Purix does not reach the expected outcome, with the reason recorded in the case. They do not fail the run.", "");
    for (const r of gaps) lines.push(`- ${r.id}: expected ${r.expected}, got ${r.actual}. ${r.note}`);
  }
  const failed = failedRows;
  if (failed.length > 0) {
    lines.push("", "## Failed cases", "");
    for (const r of failed) lines.push(`- ${r.id}: ${r.why}. Exit ${r.exit}; TrustGate decisions: ${r.decisions.map((d) => d.action).join(", ") || "none"}; model calls: ${r.modelCalls.join(", ") || "none"}. Last output: ${r.outputTail.trim().split("\n").slice(-3).join(" | ").slice(0, 300)}`);
  }
  const unrecorded = rows.filter((r) => r.modelCalls.includes("unrecorded"));
  if (unrecorded.length > 0) lines.push("", "## Calls that were not in the recording", "", `${unrecorded.map((r) => r.id).join(", ")}: Purix asked the model for something the case did not record (a repair or an escalation); the replay answered with an error. This is expected for a case whose edit does not fit, and is listed so it is not mistaken for a real model answer.`);
  return `${lines.join("\n")}\n`;
}

// ---- command line -----------------------------------------------------------------------------------------------------------------------

function option(argv, name, fallback) {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : fallback;
}

async function main(argv) {
  const mode = argv[0];
  const root = resolve(option(argv, "root", DEFAULT_ROOT));
  if (mode === "check") {
    const cases = loadCorpus(root);
    process.stdout.write(`e2e-corpus: ${cases.length} cases, all files valid\n`);
    return 0;
  }
  if (mode === "run") {
    let cases = loadCorpus(root);
    const ids = option(argv, "ids");
    if (ids) cases = cases.filter((c) => ids.split(",").includes(c.id));
    if (cases.length === 0) throw new Error("no cases left after --ids");
    const rows = await runCorpus(cases, {
      jobs: Number(option(argv, "jobs", "4")),
      keep: argv.includes("--keep"),
      onDone: (r) => process.stderr.write(`${r.status} ${r.id} (${r.expected} -> ${r.actual})\n`),
    });
    const report = formatReport(rows, { root: root.replace(`${REPO_ROOT}/`, "") });
    process.stdout.write(report);
    if (option(argv, "out")) writeFileSync(resolve(option(argv, "out")), report);
    if (option(argv, "json")) writeFileSync(resolve(option(argv, "json")), `${JSON.stringify({ schema: "purix.e2e.corpus.report", version: 1, cases: rows.length, passed: rows.filter((r) => r.status === "pass").length, knownGaps: rows.filter((r) => r.status === "known gap").length, failed: rows.filter((r) => r.status === "fail").length, results: rows.map(({ kept: _k, ...r }) => r) }, null, 2)}\n`);
    return rows.some((r) => r.status === "fail") ? 1 : 0;
  }
  if (mode === "agent") {
    // Used by scripts/benchmark-run.ts: the working folder is a copy of the case's repo/, the case id is in PURIX_BENCH_TASK.
    const arm = argv[1];
    const id = process.env.PURIX_BENCH_TASK;
    const cases = loadCorpus(root);
    const c = cases.find((x) => x.id === id);
    if (!c || (arm !== "plain" && arm !== "purix")) throw new Error("usage: e2e-corpus.mjs agent plain|purix, with PURIX_BENCH_TASK set to a case id");
    if (arm === "plain") { applyPlain(c, process.cwd()); return 0; }
    const user = mkdtempSync(join(tmpdir(), "purix-corpus-user-"));
    try {
      const run = await runPurixArm(c, process.cwd(), user);
      if (run.setupFailed) throw new Error(run.setupFailed);
      return 0;
    } finally { rmSync(user, { recursive: true, force: true }); }
  }
  process.stderr.write("Usage: node scripts/e2e-corpus.mjs run|check|agent [options]\n");
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (err) => { process.stderr.write(`e2e-corpus: ${err instanceof Error ? err.message : String(err)}\n`); process.exit(2); });
}
