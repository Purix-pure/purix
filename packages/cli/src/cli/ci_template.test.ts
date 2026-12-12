// S6.2: docs/ci/purix-check.yml. What is tested: the "Build the report" step is EXTRACTED from the template and RUN with real bash and real git in a
// temp repository (a fake `purix-check.txt` stands in for purix's output), so the receipt/trailer comparison is observed, not read. The
// structure of the file is checked against what the plan and docs/PR_RECEIPTS.md require. NOT tested: GitHub itself (the comment step, the
// token, a fork run) - none of that can run here. actionlint 1.7.12 with shellcheck 0.11 was run over the file by hand; see the handoff.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeRmSync } from "@purix/core/platform/fs_retry";

const yml = readFileSync(join(import.meta.dirname, "..", "..", "..", "..", "docs", "ci", "purix-check.yml"), "utf-8");

/** The `run: |` block of the step with this name, de-indented. */
function runBlock(stepName: string): string {
  const lines = yml.split("\n");
  const at = lines.findIndex((l) => l.trim() === `- name: ${stepName}`);
  if (at < 0) throw new Error(`no step ${stepName}`);
  const runAt = lines.findIndex((l, i) => i > at && /^\s+run: \|$/.test(l));
  const indent = lines[runAt]!.search(/\S/) + 2;
  const out: string[] = [];
  for (let i = runAt + 1; i < lines.length; i++) {
    const l = lines[i]!;
    if (l.trim() !== "" && l.search(/\S/) < indent) break;
    out.push(l.slice(indent));
  }
  return out.join("\n");
}

describe("docs/ci/purix-check.yml structure", () => {
  it("fails on purix check --strict, and only on that", () => {
    expect(yml).toMatch(/purix check --strict > purix-check\.txt/);
    expect(runBlock("Fail if purix check --strict failed")).toMatch(/exit 1/);
    expect(yml).toMatch(/if: \$\{\{ always\(\) && steps\.check\.outputs\.code != '' && steps\.check\.outputs\.code != '0' \}\}/);
  });
  it("never puts the pull request's title or body inside a shell command", () => {
    for (const name of ["purix check --strict", "Build the report", "Post the report on the pull request", "Fail if purix check --strict failed"]) {
      expect(runBlock(name)).not.toMatch(/\$\{\{/);
    }
    expect(yml).toMatch(/PR_BODY: \$\{\{ github\.event\.pull_request\.body \}\}/);
  });
  it("asks for the least permission, posts only for same-repository pull requests, and does not let a failed comment fail the job", () => {
    expect(yml).toMatch(/^permissions:\n  contents: read/m);
    expect(yml).toMatch(/pull-requests: write/);
    expect(yml).toMatch(/head\.repo\.full_name == github\.repository/);
    expect(yml).toMatch(/continue-on-error: true/);
  });
  it("only edits a comment written by the Actions bot, so a copied marker cannot redirect it", () => {
    expect(runBlock("Post the report on the pull request")).toContain('select(.user.login == "github-actions[bot]")');
  });
  it("fetches the whole history, because the trailers are on the pull request's commits", () => {
    expect(yml).toMatch(/fetch-depth: 0/);
  });
});

/**
 * A bash that can really run the step. On Windows the first `bash` on PATH is often WSL's launcher (which does not pass the environment
 * through), and Git's own bash is usually not on PATH at all, so look in Git's install folders first. null: none works.
 */
function findBash(): string | null {
  const pf = [process.env["ProgramFiles"], process.env["ProgramFiles(x86)"], process.env["LocalAppData"] && join(process.env["LocalAppData"], "Programs")];
  const candidates = process.platform === "win32"
    ? [...pf.flatMap((d) => (d ? [join(d, "Git", "bin", "bash.exe"), join(d, "Git", "usr", "bin", "bash.exe")] : [])).filter((f) => existsSync(f)), "bash"]
    : ["bash"];
  for (const c of candidates) {
    const r = spawnSync(c, ["-c", "exit 0"], { encoding: "utf-8" });
    if (r.status === 0 && !r.error) return c;
  }
  return null;
}
const BASH = findBash();

describe("the report step, run for real", { skip: BASH === null ? "no working bash found (on Windows: install Git for Windows); the step needs real bash and git" : false }, () => {
  let dir: string;
  const script = runBlock("Build the report");
  const git = (args: string[]) => spawnSync("git", args, { cwd: dir, encoding: "utf-8" });
  const commit = (msg: string): string => {
    writeFileSync(join(dir, `f${Math.random()}.txt`), "x");
    git(["add", "-A"]);
    git(["commit", "-qm", msg]);
    return git(["rev-parse", "HEAD"]).stdout.trim();
  };
  const HEAD_A = `sha256:${"a".repeat(64)}`;
  const HEAD_B = `sha256:${"b".repeat(64)}`;
  const run = (env: Record<string, string>, check = "all governed files match the lock\n") => {
    writeFileSync(join(dir, "purix-check.txt"), check);
    writeFileSync(join(dir, "summary.md"), "");
    // The few variables Windows programs need to start; none of them can influence the step's output.
    const os = Object.fromEntries(["SystemRoot", "SYSTEMROOT", "TEMP", "TMP", "HOME", "USERPROFILE", "PATHEXT"].filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]!]));
    const r = spawnSync(BASH!, ["-eo", "pipefail", "-c", script], { cwd: dir, encoding: "utf-8", env: { ...os, PATH: process.env["PATH"]!, GITHUB_STEP_SUMMARY: join(dir, "summary.md").split("\\").join("/"), ...env } });
    // Say why, instead of the bare ENOENT that reading a report that was never written gives.
    if (r.error || r.status !== 0 || !existsSync(join(dir, "purix-report.md"))) {
      throw new Error(`the report step did not produce purix-report.md (bash: ${BASH}, status: ${r.status}, error: ${r.error?.message ?? "none"})\nstderr:\n${r.stderr}\nstdout:\n${r.stdout}`);
    }
    return { status: r.status, err: r.stderr, report: readFileSync(join(dir, "purix-report.md"), "utf-8"), summary: readFileSync(join(dir, "summary.md"), "utf-8") };
  };
  const receipt = (head: string, eol = "\n") => ["### Purix receipt for change `abc`", "", "```text", "x", "```", "", `Chain head: \`${head}\`. Chain: intact over 3 records.`].join(eol);
  let base: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "purix-ci-"));
    git(["init", "-q"]);
    git(["config", "user.email", "t@example.com"]);
    git(["config", "user.name", "t"]);
    git(["config", "commit.gpgsign", "false"]);
    base = commit("base");
  });
  afterEach(() => safeRmSync(dir, { recursive: true, force: true }));

  it("a receipt whose head matches a commit's trailer is reported as matching, and the chain is said NOT to be verified", () => {
    const head = commit(`change\n\nPurix-Evidence: ${HEAD_A}\nPurix-Records: 3`);
    const r = run({ BASE_SHA: base, HEAD_SHA: head, PR_BODY: receipt(HEAD_A), CHECK_CODE: "0" });
    expect(r.status).toBe(0);
    expect(r.report).toContain("<!-- purix-check-report -->");
    expect(r.report).toContain("passed");
    expect(r.report).toMatch(/matches the `Purix-Evidence` trailer/);
    expect(r.report).toMatch(/not verified here/);
    expect(r.report).toContain(`- \`${HEAD_A}\``);
    expect(r.summary).toBe(r.report);
  });

  it("a CRLF description (as the GitHub web editor saves it) still matches", () => {
    const head = commit(`change\n\nPurix-Evidence: ${HEAD_A}`);
    const r = run({ BASE_SHA: base, HEAD_SHA: head, PR_BODY: receipt(HEAD_A, "\r\n"), CHECK_CODE: "0" });
    expect(r.report).toMatch(/matches the `Purix-Evidence` trailer/);
  });

  it("a receipt that matches no trailer is reported as NOT matching, and the step still succeeds", () => {
    const head = commit(`change\n\nPurix-Evidence: ${HEAD_A}`);
    const r = run({ BASE_SHA: base, HEAD_SHA: head, PR_BODY: receipt(HEAD_B), CHECK_CODE: "0" });
    expect(r.status).toBe(0);
    expect(r.report).toMatch(/does NOT match/);
  });

  it("a trailer on a commit from BEFORE the pull request does not count", () => {
    const old = commit(`old\n\nPurix-Evidence: ${HEAD_A}`);
    const head = commit("plain change");
    const r = run({ BASE_SHA: old, HEAD_SHA: head, PR_BODY: receipt(HEAD_A), CHECK_CODE: "0" });
    expect(r.report).toMatch(/none of this pull request's commits has a `Purix-Evidence` trailer/);
  });

  it("no receipt in the description is said plainly and is not a failure", () => {
    const head = commit("change");
    const r = run({ BASE_SHA: base, HEAD_SHA: head, PR_BODY: "just a description", CHECK_CODE: "0" });
    expect(r.status).toBe(0);
    expect(r.report).toMatch(/No Purix receipt in the description/);
  });

  it("an empty description, and a receipt with no readable head, do not crash the step", () => {
    const head = commit("change");
    expect(run({ BASE_SHA: base, HEAD_SHA: head, PR_BODY: "", CHECK_CODE: "0" }).status).toBe(0);
    const r = run({ BASE_SHA: base, HEAD_SHA: head, PR_BODY: "### Purix receipt for change `x`\nno head here", CHECK_CODE: "0" });
    expect(r.report).toMatch(/chain head could not be read/);
  });

  it("a push (no base or head) reports the check and says there is no description to read", () => {
    const r = run({ BASE_SHA: "", HEAD_SHA: "", PR_BODY: "", CHECK_CODE: "0" });
    expect(r.status).toBe(0);
    expect(r.report).toMatch(/Not a pull request/);
  });

  it("a failed check says FAILED with the exit code and shows the output", () => {
    const head = commit("change");
    const r = run({ BASE_SHA: base, HEAD_SHA: head, PR_BODY: "", CHECK_CODE: "1" }, "src/a.ts differs from the lock\n");
    expect(r.report).toContain("FAILED (exit code 1)");
    expect(r.report).toContain("src/a.ts differs from the lock");
  });

  it("long check output is cut to 60 lines, so a comment cannot hit GitHub's size limit", () => {
    const head = commit("change");
    const lines = Array.from({ length: 500 }, (_, i) => `line ${i}`).join("\n") + "\n";
    const r = run({ BASE_SHA: base, HEAD_SHA: head, PR_BODY: "", CHECK_CODE: "1" }, lines);
    expect(r.report).toContain("line 59");
    expect(r.report).not.toContain("line 60\n");
  });
});
