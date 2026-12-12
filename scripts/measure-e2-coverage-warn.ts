// scripts/measure-e2-coverage-warn.ts: R4-E2 task 6. How often does the coverage `warn` note ("Changed lines no test ran: ...") fire on ordinary
// human changes, and how many of them would fall under the strict (90%) and standard (75%) profile minimums?
//
//   node --import tsx scripts/measure-e2-coverage-warn.ts --work <dir> --commits 30 --json out.json
//
// The sample is the history of three public pure-Python projects (more-itertools was tried first and dropped: one pytest run of its test_more.py under --cov-branch took over 150 s, so a 30-commit sample would not finish) (named in SAMPLE below). For each of the last N non-merge commits that changed a
// non-test .py file: check the commit out, ask Purix's own discoverRelatedPythonTests which tests relate to the changed files, run exactly those
// with `python -m pytest --cov=. --cov-branch` (the flags the Python provider uses), and feed the lcov through Purix's own changedLineNumbers,
// changedLineCoverage, summarizeCoverage and evaluateCoveragePolicy. Nothing here is Purix's pipeline end to end: no sandbox, no pyright, and
// `python -m pytest` instead of the broker's pytest (so the checkout is on sys.path).
//
// Harness accommodation: toolz test_has_version asks the installed package metadata, and the checkout is not installed, so it fails on every commit
// whatever the change; it is deselected for toolz only. Without it toolz runs would all read "tests failed".
//
// WHAT THIS DOES NOT SHOW: JavaScript projects (none in the sample); commits whose tests fail or cannot run at that commit (counted apart, not
// guessed); how a different team's changes look. Python tests are named as selected by Purix's discovery, which over-matches by design, so the
// share of lines "run" is, if anything, a little high.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { changedLineCoverage, changedLineNumbers, parseLcov, parseLcovBranchMisses, summarizeCoverage } from "../packages/core/src/verify/changed_line_coverage.js";
import { evaluateCoveragePolicy } from "../packages/core/src/verify/coverage_policy.js";
import { discoverRelatedPythonTests, isPythonTestPath } from "../packages/core/src/verify/python_test_discovery.js";

const argv = process.argv.slice(2);
const val = (n: string) => { const i = argv.indexOf(n); return i > -1 ? argv[i + 1] : undefined; };
const work = val("--work") ?? "/tmp/e2-cov";
const N = Number.parseInt(val("--commits") ?? "30", 10);
const only = val("--only")?.split(",");
const SAMPLE = [
  { name: "toolz", url: "https://github.com/pytoolz/toolz", deselect: ["toolz/tests/test_package.py::test_has_version"] },
  { name: "cachetools", url: "https://github.com/tkem/cachetools" },
  { name: "boltons", url: "https://github.com/mahmoud/boltons" },
].filter((r) => !only || only.includes(r.name));
const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, encoding: "utf8", maxBuffer: 64 << 20 });

interface Row { repo: string; sha: string; subject: string; changedFiles: string[]; tests: number; status: "measured" | "no_test_selected" | "tests_failed" | "no_report"; measuredLines: number; linesNoTestRan: number; share?: number; warn: boolean; under75: boolean; under90: boolean; testChangedToo: boolean }
const rows: Row[] = [];
const tips: Record<string, string> = {};
mkdirSync(work, { recursive: true });

for (const repo of SAMPLE) {
  const dir = join(work, repo.name);
  if (!existsSync(dir)) git(work, "clone", "--quiet", "--depth", "400", repo.url, repo.name);
  // The tip is fetched fresh, so the sample is "the latest commits", not wherever an earlier checkout left HEAD.
  git(dir, "fetch", "--quiet", "--depth", "400", "origin", "HEAD");
  const tip = git(dir, "rev-parse", "FETCH_HEAD").trim();
  tips[repo.name] = tip;
  const log = git(dir, "log", "--no-merges", "--format=%H%x09%s", "-n", "400", tip).trim().split("\n").map((l) => l.split("\t") as [string, string]);
  let taken = 0;
  for (const [sha, subject] of log) {
    if (taken >= N) break;
    let parent: string;
    try { parent = git(dir, "rev-parse", `${sha}^`).trim(); } catch { continue; }
    const files = git(dir, "diff", "--name-status", "--no-renames", parent, sha).trim().split("\n").map((l) => l.split("\t") as [string, string]);
    const pyChanged = files.filter(([s, f]) => (s === "A" || s === "M") && f.endsWith(".py"));
    const sources = pyChanged.filter(([, f]) => !isPythonTestPath(f) && !/(^|\/)(docs?|examples?|setup|conftest)\b/.test(f));
    if (sources.length === 0) continue;
    taken++;
    git(dir, "checkout", "--quiet", "--force", sha);
    git(dir, "clean", "-fdxq");
    const changed: Record<string, number[]> = {};
    for (const [s, f] of sources) {
      const old = s === "A" ? undefined : git(dir, "show", `${parent}:${f}`);
      changed[f] = changedLineNumbers(old, readFileSync(join(dir, f), "utf8"));
    }
    const base: Omit<Row, "status" | "measuredLines" | "linesNoTestRan" | "warn" | "under75" | "under90"> = { repo: repo.name, sha: sha.slice(0, 10), subject: subject.slice(0, 70), changedFiles: Object.keys(changed), tests: 0, testChangedToo: pyChanged.some(([, f]) => isPythonTestPath(f)) };
    const disc = discoverRelatedPythonTests(pyChanged.map(([, f]) => f), dir);
    if (disc.tests.length === 0) { rows.push({ ...base, status: "no_test_selected", measuredLines: 0, linesNoTestRan: 0, warn: false, under75: false, under90: false }); continue; }
    const lcov = join(work, `${repo.name}.lcov`);
    rmSync(lcov, { force: true });
    const run = spawnSync("python3", ["-m", "pytest", "-q", "-p", "no:cacheprovider", ...disc.tests, ...((repo as { deselect?: string[] }).deselect ?? []).flatMap((d) => ["--deselect", d]), "--cov=.", "--cov-branch", `--cov-report=lcov:${lcov}`, "--cov-fail-under=0"], { cwd: dir, encoding: "utf8", timeout: 150_000, env: { ...process.env, PYTHONPATH: `${dir}:${join(dir, "src")}`, COVERAGE_FILE: join(work, `.coverage-${repo.name}`) } });
    if (run.status !== 0) { process.stderr.write(`FAILED ${repo.name} ${sha.slice(0, 8)} exit ${run.status}: ${(run.stdout + run.stderr).trim().split("\n").slice(-2).join(" | ").slice(0, 200)}\n`); rows.push({ ...base, tests: disc.tests.length, status: "tests_failed", measuredLines: 0, linesNoTestRan: 0, warn: false, under75: false, under90: false }); continue; }
    if (!existsSync(lcov)) { rows.push({ ...base, tests: disc.tests.length, status: "no_report", measuredLines: 0, linesNoTestRan: 0, warn: false, under75: false, under90: false }); continue; }
    process.stderr.write(`${repo.name} ${sha.slice(0, 8)} ${disc.tests.length} tests\n`);
    const text = readFileSync(lcov, "utf8");
    const cov = changedLineCoverage(changed, parseLcov(text), parseLcovBranchMisses(text));
    const summary = summarizeCoverage([{ coverage: cov, files: Object.keys(changed) }]);
    const decision = evaluateCoveragePolicy(summary, { policy: "warn", minimum: 0.75 });
    const share = decision.shareRun;
    rows.push({ ...base, tests: disc.tests.length, status: "measured", measuredLines: decision.measuredLines, linesNoTestRan: decision.linesNoTestRan, ...(share === undefined ? {} : { share: Math.round(share * 100) / 100 }), warn: decision.action === "warn", under75: share !== undefined && share < 0.75, under90: share !== undefined && share < 0.9 });
  }
}

const per = SAMPLE.map((r) => {
  const mine = rows.filter((x) => x.repo === r.name);
  const m = mine.filter((x) => x.status === "measured" && x.measuredLines > 0);
  return { repo: r.name, commits: mine.length, measured: m.length, noTestSelected: mine.filter((x) => x.status === "no_test_selected").length, testsFailedOrNoReport: mine.filter((x) => x.status === "tests_failed" || x.status === "no_report").length, warnFired: m.filter((x) => x.warn).length, under75: m.filter((x) => x.under75).length, under90: m.filter((x) => x.under90).length };
});
const all = rows.filter((x) => x.status === "measured" && x.measuredLines > 0);
const summaryOut = { sample: SAMPLE, tips, measuredOn: new Date().toISOString().slice(0, 10), commitsPerRepo: N, perRepo: per, total: { commits: rows.length, measured: all.length, warnFired: all.filter((x) => x.warn).length, under75: all.filter((x) => x.under75).length, under90: all.filter((x) => x.under90).length, noTestSelected: rows.filter((x) => x.status === "no_test_selected").length }, rows };
console.log(JSON.stringify({ ...summaryOut, rows: undefined }, null, 2));
const out = val("--json");
if (out) writeFileSync(out, JSON.stringify(summaryOut, null, 2) + "\n");
