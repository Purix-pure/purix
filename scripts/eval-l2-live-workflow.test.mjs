// Tests for .github/workflows/eval-l2-live.yml. No YAML library is a dependency of this repository, so the file is read as text: each step's shell
// text is pulled out and RUN under bash with a stub `pnpm`, so what is tested is the text the runner would execute. No model call, no network, no key.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const workflowPath = join(root, ".github/workflows/eval-l2-live.yml");
// A checkout with CRLF line endings (git autocrlf) would leave a carriage return on every line and in every extracted shell script, which bash rejects.
const text = readFileSync(workflowPath, "utf8").replace(/\r\n/g, "\n");
const lines = text.split("\n");

/** The lines of the step whose name is `name`, from its "- name:" line to the line before the next step. */
function stepLines(name) {
  const start = lines.findIndex((l) => l === `      - name: ${name}`);
  assert.notEqual(start, -1, `no step named "${name}"`);
  let end = start + 1;
  while (end < lines.length && !/^      - /.test(lines[end]) && lines[end].trim() !== "") end++;
  return lines.slice(start, end);
}
/** The shell text of a step's `run: |` block, de-indented. */
function stepScript(name) {
  const block = stepLines(name);
  const at = block.findIndex((l) => l === "        run: |");
  assert.notEqual(at, -1, `step "${name}" has no run block`);
  return block
    .slice(at + 1)
    .map((l) => l.slice(10))
    .join("\n");
}
const allStepNames = lines.filter((l) => /^      - (name|uses):/.test(l));

// The workflow runs on ubuntu-latest, so its step scripts are bash. The "run for real" suites below need a bash that can start from Node.
// On Windows the bash that is on PATH is often not usable (the WSL launcher in System32 runs a Linux distribution that cannot see these
// Windows folders, and there may be none at all), so Git for Windows' own bash is looked for first. Set PURIX_TEST_BASH to a bash.exe to choose one.
const isWin = process.platform === "win32";
/** A path as bash wants it: forward slashes work for Git bash on Windows and change nothing elsewhere. */
const bp = (p) => p.replace(/\\/g, "/");
const WIN_KEEP = ["systemroot", "windir", "temp", "tmp", "comspec", "userprofile", "homedrive", "homepath", "programdata"];

// No startup files, as on the runner (GitHub starts bash with --noprofile --norc). Without this, bash on macOS reads ~/.bashrc even for `-c`
// when its input is a socket, which is how Node connects it, and a PATH set there puts the real pnpm ahead of the stub.
const NO_RC = ["--noprofile", "--norc"];

function bashCandidates() {
  const out = [];
  if (process.env.PURIX_TEST_BASH) out.push(process.env.PURIX_TEST_BASH);
  if (!isWin) return [...out, "bash"];
  const roots = new Set();
  const git = spawnSync("git", ["--exec-path"], { encoding: "utf8" });
  if (git.status === 0 && git.stdout.trim()) roots.add(resolve(git.stdout.trim(), "..", "..", "..")); // <root>/mingw64/libexec/git-core -> <root>
  for (const v of ["ProgramFiles", "ProgramW6432", "ProgramFiles(x86)"]) if (process.env[v]) roots.add(join(process.env[v], "Git"));
  if (process.env.LOCALAPPDATA) roots.add(join(process.env.LOCALAPPDATA, "Programs", "Git"));
  for (const r of roots) out.push(join(r, "bin", "bash.exe"), join(r, "usr", "bin", "bash.exe"));
  return out;
}
function findBash() {
  for (const c of bashCandidates()) {
    if (c !== "bash" && !existsSync(c)) continue;
    const r = spawnSync(c, [...NO_RC, "-c", "echo ok"], { encoding: "utf8", env: cleanEnv({}, [], c) });
    if (r.status === 0 && r.stdout.trim() === "ok") return c;
  }
  return null;
}

/**
 * The environment a step script runs in: PATH and nothing else of the caller's (so a developer's own CEILING, keys or CI variables cannot leak in),
 * plus what Windows programs need to start at all (SystemRoot, TEMP, and so on; without them Git bash can fail to start). `pathFirst` folders go
 * before PATH; on Windows the folders of Git's own tools (grep, awk, tee) follow it, because bash is started with a PATH that does not name them.
 */
function cleanEnv(extra = {}, pathFirst = [], bash = BASH) {
  const env = {};
  if (isWin) for (const k of Object.keys(process.env)) if (WIN_KEEP.includes(k.toLowerCase())) env[k] = process.env[k];
  const gitTools = isWin && bash ? [dirname(bash), resolve(dirname(bash), "..", "usr", "bin"), resolve(dirname(bash), "..", "bin")] : [];
  env.PATH = [...pathFirst, process.env.PATH ?? "", ...gitTools].filter(Boolean).join(delimiter);
  return { ...env, ...extra };
}
let BASH = null; // declared before findBash() runs: cleanEnv() reads it as its default
BASH = findBash();
const skipBash = BASH ? false : "no usable bash found (on Windows install Git for Windows, or set PURIX_TEST_BASH to its bash.exe); the workflow itself runs on ubuntu-latest";
/** What went wrong with a spawn, for an assertion message: the spawn error first, because a bash that never started has no output at all. */
const why = (r) => `${r.error ? `spawn error: ${r.error.message}\n` : ""}${r.signal ? `signal ${r.signal}\n` : ""}${r.stderr ?? ""}${r.stdout ?? ""}`;

const sh = (script, env, cwd) => spawnSync(BASH, [...NO_RC, "-e", "-c", script], { env: cleanEnv(env), cwd, encoding: "utf8" });

describe("structure", () => {
  it("has a weekly schedule and an on-demand trigger", () => {
    assert.match(text, /schedule:\n\s+- cron: '0 4 \* \* 1'/);
    assert.match(text, /workflow_dispatch:/);
    assert.doesNotMatch(text, /pull_request/);
  });
  it("can only read the repository", () => {
    assert.match(text, /permissions:\n  contents: read\n/);
    assert.equal((text.match(/^permissions:/gm) ?? []).length, 1);
  });
  it("checks the settings in the very first step, before checkout or any install", () => {
    assert.match(allStepNames[0], /name: Check the settings before anything else/);
  });
  it("pins every action to a full commit and reuses SHAs already pinned in the other workflows", () => {
    const used = [...text.matchAll(/uses: (\S+)@(\S+)/g)];
    assert.ok(used.length >= 4);
    const others = readdirSync(join(root, ".github/workflows"))
      .filter((f) => f !== "eval-l2-live.yml" && f.endsWith(".yml"))
      .map((f) => readFileSync(join(root, ".github/workflows", f), "utf8"))
      .join("\n");
    for (const [, action, ref] of used) {
      assert.match(ref, /^[0-9a-f]{40}$/, `${action} is not pinned to a commit`);
      assert.ok(others.includes(`${action}@${ref}`), `${action}@${ref} is not pinned the same way in another workflow`);
    }
  });
  it("never passes --keep-replies and never records replies", () => {
    assert.doesNotMatch(text, /keep-replies/);
  });
  it("puts no workflow input into a shell script as text (inputs reach scripts only through env)", () => {
    for (const l of lines) {
      if (/^ {10}/.test(l) && !/^ {10}\S+: /.test(l)) assert.doesNotMatch(l, /\$\{\{/, `an expression inside a script: ${l.trim()}`);
    }
    const scripts = ["Check the settings before anything else", "Dry run (canned replies, no key)", "Live run", "Fail when the run stopped for budget", "Compare the regression set with the baseline"].map(stepScript);
    for (const s of scripts) assert.doesNotMatch(s, /\$\{\{/);
  });
  it("mentions the key secret in exactly two places: a presence check and the live step's environment", () => {
    const hits = lines.map((l, i) => [i, l]).filter(([, l]) => /secrets\./.test(l) && !l.trim().startsWith("#"));
    assert.equal(hits.length, 2, hits.map(([, l]) => l.trim()).join(" | "));
    assert.ok(hits.every(([, l]) => l.includes("secrets.PURIX_L2_API_KEY")));
    assert.ok(hits.some(([, l]) => l.includes("!= ''")), "one use is only a presence check");
    const live = stepLines("Live run").join("\n");
    assert.ok(live.includes("L2_SECRET: ${{ secrets.PURIX_L2_API_KEY }}"));
  });
  it("never writes the key to a file or a log", () => {
    const live = stepScript("Live run");
    assert.doesNotMatch(live, /L2_SECRET\s*>|>\s*\S*L2_SECRET|echo .*L2_SECRET|printf .*L2_SECRET|set -x|tee /);
    assert.match(live, /unset L2_SECRET/);
  });
  it("calls eval:l2 only with flags the script accepts", () => {
    const evalSrc = readFileSync(join(root, "scripts/eval-l2.ts"), "utf8");
    const accepted = new Set([...evalSrc.matchAll(/^\s{4}"?([a-z-]+)"?: \{ type: "(?:string|boolean)"/gm)].map((m) => m[1]));
    assert.ok(accepted.has("budget-usd") && accepted.has("dry") && accepted.has("trials") && accepted.has("provider") && accepted.has("out"));
    const calls = [...text.matchAll(/pnpm eval:l2 (.*)/g)].map((m) => m[1]);
    assert.equal(calls.length, 3, "one dry call and two live calls (with and without a configuration)");
    for (const call of calls) {
      for (const [, flag] of call.matchAll(/--([a-z-]+)/g)) assert.ok(accepted.has(flag), `--${flag} is not a flag of scripts/eval-l2.ts`);
      assert.match(call, /--budget-usd "\$CEILING"/);
    }
    assert.doesNotMatch(calls[1], /--dry/);
    assert.doesNotMatch(calls[2], /--dry/);
    assert.match(calls[1], /--config "\$L2_CONFIG"/);
  });
  it("relies on a report line that still exists", () => {
    const report = readFileSync(join(root, "packages/core/src/eval/l2/report.ts"), "utf8");
    assert.ok(report.includes("STOPPED EARLY"));
    assert.ok(stepScript("Fail when the run stopped for budget").includes('"STOPPED EARLY"'));
  });
  it("uploads the result files even when an earlier step failed", () => {
    const block = stepLines("Keep the result files").join("\n");
    assert.match(block, /if: always\(\)/);
    assert.match(block, /\.eval\/l2-live\.jsonl/);
    assert.match(block, /\.eval\/l2-live\.md/);
  });
});

describe("the settings check, run for real", { skip: skipBash }, () => {
  const script = stepScript("Check the settings before anything else");
  const good = { CEILING: "5", PROVIDER: "anthropic", KEY_ENV_VAR: "ANTHROPIC_API_KEY", HAVE_KEY: "true", TRIALS: "3", DRY_RUN: "false" };
  const run = (over) => sh(script, { ...good, ...over });

  it("passes with every setting present", () => {
    const r = run({});
    assert.equal(r.status, 0, why(r));
    assert.match(r.stdout, /ceiling is 5 USD/);
  });
  it("fails before any call when the ceiling is unset or empty, and names the variable", () => {
    for (const over of [{ CEILING: "" }, { CEILING: undefined }]) {
      const env = { ...good, ...over };
      if (over.CEILING === undefined) delete env.CEILING;
      const r = sh(script, env);
      assert.equal(r.status, 1, `${JSON.stringify(over)}\n${why(r)}`);
      assert.match(r.stdout, /::error::repository variable PURIX_L2_COST_CEILING_USD is not set/);
    }
  });
  it("fails for a ceiling that is not a positive plain number", () => {
    for (const bad of ["0", "0.0", "-1", "abc", "1e3", "5 ", "$5", "5;ls", "1.2.3"]) {
      const r = run({ CEILING: bad });
      assert.equal(r.status, 1, `ceiling ${JSON.stringify(bad)} was accepted\n${why(r)}`);
    }
  });
  it("accepts a fractional ceiling", () => {
    assert.equal(run({ CEILING: "0.5" }).status, 0);
  });
  it("fails for bad trials and a bad dry_run value", () => {
    for (const t of ["0", "11", "x", "", "2.5"]) assert.equal(run({ TRIALS: t }).status, 1, `trials ${JSON.stringify(t)}`);
    assert.equal(run({ DRY_RUN: "maybe" }).status, 1);
  });
  it("live mode needs the provider, the key variable name and the secret", () => {
    assert.match(run({ PROVIDER: "" }).stdout, /PURIX_L2_PROVIDER is not set/);
    assert.match(run({ KEY_ENV_VAR: "" }).stdout, /PURIX_L2_KEY_ENV_VAR is not set/);
    assert.match(run({ KEY_ENV_VAR: "anthropic_key" }).stdout, /upper-case variable name/);
    assert.match(run({ KEY_ENV_VAR: "A B" }).stdout, /upper-case variable name/);
    assert.match(run({ HAVE_KEY: "false" }).stdout, /PURIX_L2_API_KEY is not set/);
  });
  it("dry mode needs the ceiling but no provider and no key", () => {
    assert.equal(run({ DRY_RUN: "true", PROVIDER: "", KEY_ENV_VAR: "", HAVE_KEY: "false" }).status, 0);
    assert.equal(run({ DRY_RUN: "true", CEILING: "" }).status, 1);
  });
});

describe("the live and compare steps, run with a stub pnpm", { skip: skipBash }, () => {
  // Nothing is created when the suite is skipped (no bash), so a skipped run leaves no folder behind.
  const dir = skipBash ? "" : mkdtempSync(join(tmpdir(), "l2-wf-"));
  const bin = join(dir, "bin");
  const stubLog = join(dir, "stub.log");
  const work = join(dir, "work");
  if (!skipBash) {
    mkdirSync(bin);
    writeFileSync(
      join(bin, "pnpm"),
      `#!/bin/bash
# stub: records its arguments and what it can see of the key, and writes no key to disk
echo "args: $*" >> "${bp(stubLog)}"
echo "key_visible_under_provider_name: $([ "\${ANTHROPIC_API_KEY:-}" = "$EXPECT_KEY" ] && echo yes || echo no)" >> "${bp(stubLog)}"
echo "l2_secret_visible: $([ -n "\${L2_SECRET:-}" ] && echo yes || echo no)" >> "${bp(stubLog)}"
# (a \`case\` inside $( ) is a syntax error in the bash 3.2 that macOS ships, so the answer is set outside it)
key_in_args=no
case "$*" in *"$EXPECT_KEY"*) key_in_args=yes;; esac
echo "key_in_args: $key_in_args" >> "${bp(stubLog)}"
mkdir -p .eval && : > .eval/l2-live.jsonl && : > .eval/l2-live.md
`,
    );
    chmodSync(join(bin, "pnpm"), 0o755);
    mkdirSync(join(work, "scripts"), { recursive: true });
    mkdirSync(join(work, "eval"), { recursive: true });
    copyFileSync(join(root, "scripts/eval-l2-compare.mjs"), join(work, "scripts/eval-l2-compare.mjs"));
  }
  const KEY = "stub-key-for-test-0123456789";
  // The stub folder goes first on PATH (joined with the platform's own separator: ";" on Windows, where drive letters also contain ":").
  const baseEnv = { ...cleanEnv({}, [bin]), EXPECT_KEY: KEY, GITHUB_STEP_SUMMARY: bp(join(dir, "summary.md")) };

  it("hands the key to the eval only under the provider's variable name, never in arguments, and drops the secret variable", () => {
    const r = spawnSync(BASH, [...NO_RC, "-e", "-c", stepScript("Live run")], {
      cwd: work,
      encoding: "utf8",
      env: { ...baseEnv, CEILING: "7.5", PROVIDER: "anthropic", KEY_ENV_VAR: "ANTHROPIC_API_KEY", TRIALS: "3", L2_SECRET: KEY },
    });
    assert.equal(r.status, 0, why(r));
    const log = readFileSync(stubLog, "utf8");
    assert.match(log, /args: eval:l2 --budget-usd 7\.5 --trials 3 --provider anthropic --out \.eval\/l2-live/);
    assert.match(log, /key_visible_under_provider_name: yes/);
    assert.match(log, /l2_secret_visible: no/);
    assert.match(log, /key_in_args: no/);
    assert.ok(!r.stdout.includes(KEY) && !r.stderr.includes(KEY), "the key was printed");
  });

  it("passes the optional configuration through, quoted, only when the variable is set", () => {
    const env = { ...baseEnv, CEILING: "7.5", PROVIDER: "anthropic", KEY_ENV_VAR: "ANTHROPIC_API_KEY", TRIALS: "3", L2_SECRET: KEY };
    rmSync(stubLog, { force: true });
    const cfg = "haiku:PURIX_ANTHROPIC_MODEL_LOW=m-1,PURIX_TIER_REPAIR=low";
    const r = spawnSync(BASH, [...NO_RC, "-e", "-c", stepScript("Live run")], { cwd: work, encoding: "utf8", env: { ...env, L2_CONFIG: cfg } });
    assert.equal(r.status, 0, why(r));
    assert.ok(readFileSync(stubLog, "utf8").includes(`--config ${cfg} --out`));
    rmSync(stubLog, { force: true });
    const r2 = spawnSync(BASH, [...NO_RC, "-e", "-c", stepScript("Live run")], { cwd: work, encoding: "utf8", env: { ...env, L2_CONFIG: "" } });
    assert.equal(r2.status, 0, why(r2));
    assert.ok(!readFileSync(stubLog, "utf8").includes("--config"));
  });

  it("fails the run when the report says it stopped for budget", () => {
    writeFileSync(join(work, ".eval/l2-live.md"), "Cases 40. STOPPED EARLY: the budget would have been passed; 12 case runs were not made.\n");
    assert.equal(sh(stepScript("Fail when the run stopped for budget"), {}, work).status, 1);
    writeFileSync(join(work, ".eval/l2-live.md"), "Cases 40. Spent $1.\n");
    assert.equal(sh(stepScript("Fail when the run stopped for budget"), {}, work).status, 0);
  });

  const rec = (caseId, passed) => JSON.stringify({ schema: "purix.eval.l2.record", version: 1, caseId, kind: "classify", set: "regression", config: "default", trial: 1, passed });
  const file = (n, passes) => Array.from({ length: n }, (_, i) => rec(`c${i % 10}`, i < passes)).join("\n") + "\n";
  const compareStep = stepScript("Compare the regression set with the baseline");
  const runCompare = (allow) => spawnSync(BASH, [...NO_RC, "-c", compareStep], { cwd: work, encoding: "utf8", env: { ...baseEnv, ALLOW_NO_BASELINE: allow } });

  it("compare step: no baseline fails, unless explicitly allowed", () => {
    rmSync(join(work, "eval/l2-baseline.jsonl"), { force: true });
    assert.equal(runCompare("false").status, 1);
    const allowed = runCompare("true");
    assert.equal(allowed.status, 0);
    assert.match(allowed.stdout, /nothing was compared/);
  });
  it("compare step: the exit code of the compare script is the step's exit code (the pipe to the summary does not hide it)", () => {
    writeFileSync(join(work, "eval/l2-baseline.jsonl"), file(30, 30));
    writeFileSync(join(work, ".eval/l2-live.jsonl"), file(30, 30));
    assert.equal(runCompare("false").status, 0);
    writeFileSync(join(work, ".eval/l2-live.jsonl"), file(30, 15));
    const bad = runCompare("false");
    assert.equal(bad.status, 1);
    assert.match(bad.stdout, /REGRESSION/);
    assert.match(readFileSync(join(dir, "summary.md"), "utf8"), /REGRESSION/);
  });
  it("cleans up", () => rmSync(dir, { recursive: true, force: true }));
});
