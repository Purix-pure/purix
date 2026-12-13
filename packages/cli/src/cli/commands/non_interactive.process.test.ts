// WP-3.3 / CL-4: what a command does when nobody can answer it. Real CLI, as a child process, on a throwaway git project, with stdin
// CLOSED (not left open): `index`, `change`, `delete`, `provider set` and `login`, with and without --no-input / PURIX_NO_INPUT=1.
//
// Each case asserts: the exit code (the code the program uses TODAY; WP-3.2's code 6 is not defined yet, see docs/NON_INTERACTIVE.md),
// that STDERR names the alternative, that no project file changed, and that the process ended on its own within TIME_LIMIT_MS.
// The model is fake (a local server); no real model, key or terminal is involved. AUTO_CONFIRM is set to "" in every run: no test here
// uses the test-only bypass. Linux only; needs git on PATH.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, describe, test } from "node:test";
import { expect } from "expect";
import { SAFE_BODY, ORIGINAL_BODY, makeProject, startFakeModel, type FakeModel, type Project } from "./lifecycle_harness.test.js";

const require = createRequire(import.meta.url);
const CLI_ENTRY = join(import.meta.dirname, "..", "..", "cli.ts");
const TSX = pathToFileURL(require.resolve("tsx")).href;
/** The longest any of these runs may take. A prompt that hangs on closed input would run into this. */
const TIME_LIMIT_MS = 60_000;

interface Split {
  status: number | null;
  stdout: string;
  stderr: string;
  ms: number;
}

/** Runs the CLI in `p`'s folder with `input` typed and then stdin closed. stdout and stderr are kept apart. */
function run(p: Project, args: string[], opts: { input?: string; env?: Record<string, string> } = {}): Promise<Split> {
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    PURIX_USER_DIR: join(dirname(p.dir), "user"),
    FAKE_KEY: "sk-fake",
    NODE_ENV: "test",
    AUTO_CONFIRM: "", // no test here uses the bypass
    PURIX_LLM_PROVIDER: "custom",
    NO_COLOR: "1",
    ...opts.env,
  };
  delete env.PURIX_COST_CEILING_USD;
  delete env.FORCE_COLOR; // with NO_COLOR set it makes Node print a warning at the start of every child, and the words no longer match
  for (const k of ["PURIX_YES", "PURIX_NO_INPUT"]) if (!(opts.env && k in opts.env)) delete env[k];
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, ["--import", TSX, CLI_ENTRY, ...args], { cwd: p.dir, env });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.stdin.end(opts.input ?? ""); // closed, not left open
    const timer = setTimeout(() => child.kill("SIGKILL"), TIME_LIMIT_MS);
    child.on("close", (status) => {
      clearTimeout(timer);
      resolve({ status, stdout, stderr, ms: Date.now() - started });
    });
  });
}

/**
 * Fails with the whole run attached. A bare "Expected: 0, Received: 1" says nothing about why a command ended as it did; the process's own
 * lines (for a model call that failed, "Transient error from custom, retrying ...: <reason>") are what name the cause.
 */
function mustBe(r: Split, ok: boolean, what: string): void {
  if (!ok) throw new Error(`${what}\nexit ${r.status} after ${r.ms} ms\n--- stdout ---\n${r.stdout}\n--- stderr ---\n${r.stderr}`);
}

/** Every project file's content, except what Purix and git keep for themselves. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of readdirSync(d)) {
      if (e === ".git" || e === "node_modules" || e === ".purix") continue;
      const f = join(d, e);
      if (statSync(f).isDirectory()) walk(f);
      else out[relative(dir, f)] = readFileSync(f, "utf8");
    }
  };
  walk(dir);
  return out;
}

const CHANGE = ["change", "make greet return the greeting in lower case", "--component", "greet"];

describe("non-interactive contract (real process, stdin closed, fake model)", () => {
  let model: FakeModel;
  let p: Project;
  before(async () => {
    model = await startFakeModel(SAFE_BODY);
    p = await makeProject(model);
  });
  after(async () => {
    p.cleanup();
    await model.close();
  });

  test("index --full: no answer means Cancelled; stderr names --yes; with --no-input a waiting 'y' is not taken as the answer", async () => {
    const before = snapshot(p.dir);
    const closed = await run(p, ["index", "--full"]);
    expect(closed.status).toBe(0); // today's code (WP-3.2 decides whether it changes)
    expect(closed.stdout).toContain("Cancelled.");
    expect(closed.stderr).toContain("no input available");
    expect(closed.stderr).toContain("--yes");
    const piped = await run(p, ["index", "--full", "--no-input"], { input: "y\n" });
    expect(piped.status).toBe(0);
    expect(piped.stdout).toContain("Cancelled.");
    expect(piped.stdout).not.toContain("Indexing codebase");
    expect(piped.stderr).toContain("--no-input");
    expect(piped.stderr).toContain("--yes");
    const viaEnv = await run(p, ["index", "--full"], { input: "y\n", env: { PURIX_NO_INPUT: "1" } });
    expect(viaEnv.stdout).toContain("Cancelled.");
    expect(snapshot(p.dir)).toEqual(before);
    for (const r of [closed, piped, viaEnv]) expect(r.ms).toBeLessThan(TIME_LIMIT_MS);
  });

  test("index --full --yes still pre-answers its own advisory question (the existing route)", async () => {
    const r = await run(p, ["index", "--full", "--yes", "--no-input"]);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("Indexing codebase");
  });

  test("change, closed input: the first question (the interpretation) is not answered, so it ends Cancelled with nothing touched; stderr names --dry-run", async () => {
    const before = snapshot(p.dir);
    const r = await run(p, CHANGE);
    mustBe(r, r.status === 0, "change with closed input should end Cancelled with exit 0"); // today's code
    expect(r.stdout).toContain("Cancelled — nothing touched.");
    expect(r.stderr).toContain("no input available");
    expect(r.stderr).toContain("--dry-run");
    expect(snapshot(p.dir)).toEqual(before);
    expect(r.ms).toBeLessThan(TIME_LIMIT_MS);
  });

  test("change on a project with no approver on record: exit 1, stderr names `purix approve --register`, nothing written", async () => {
    const before = snapshot(p.dir);
    // One 'y' answers the interpretation question; the next question registers the approver and meets closed input.
    const r = await run(p, CHANGE, { input: "y\n" });
    mustBe(r, r.status === 1 && r.stderr.includes("purix approve --register"), "change with no approver should exit 1 and name `purix approve --register`");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("purix approve --register");
    expect(snapshot(p.dir)).toEqual(before);
    expect(r.ms).toBeLessThan(TIME_LIMIT_MS);
  });

  test("a diff approval is not answered without a person: it reaches the diff question and meets closed input; --no-input stops even the first question; PURIX_YES=1 changes nothing; --yes and -y are usage errors", async () => {
    const before = snapshot(p.dir);
    // 'y' (interpretation), 'y' (register the approver), then the diff question meets closed input.
    const closed = await run(p, CHANGE, { input: "y\ny\n" });
    mustBe(closed, closed.stdout.includes("Apply this change to real files now?"), "the run should reach the diff question");
    expect(closed.stdout).toContain("Apply this change to real files now?");
    expect(closed.stdout).toContain("Cancelled — no real files touched.");
    expect(closed.stderr).toContain("No flag approves a change");
    expect(closed.stderr).toContain("purix approve <id>");
    expect(snapshot(p.dir)).toEqual(before);

    // The approver is registered now. Answers are waiting on stdin, and --no-input must not read them.
    const noInput = await run(p, [...CHANGE, "--no-input"], { input: "y\ny\ny\n" });
    expect(noInput.stdout).toContain("Cancelled — nothing touched.");
    expect(noInput.stdout).not.toContain("Apply this change to real files now?");
    expect(noInput.stderr).toContain("--no-input");
    expect(snapshot(p.dir)).toEqual(before);

    // PURIX_YES is the advisory pre-answer of `index --full` only: with input closed, the diff question is still unanswered.
    const envYes = await run(p, CHANGE, { input: "y\n", env: { PURIX_YES: "1" } });
    expect(envYes.stdout).toContain("Cancelled — no real files touched.");
    expect(snapshot(p.dir)).toEqual(before);

    for (const flag of ["--yes", "-y"]) {
      const calls = model.calls.length;
      const flagged = await run(p, [...CHANGE, flag]);
      expect(flagged.status).toBe(2); // Commander's unknown option, mapped to usage (2)
      expect(model.calls.length).toBe(calls);
      expect(snapshot(p.dir)).toEqual(before);
    }
    expect(p.greet()).toContain(ORIGINAL_BODY);
    for (const r of [closed, noInput, envYes]) expect(r.ms).toBeLessThan(TIME_LIMIT_MS);
  });

  test("delete: no answer means Cancelled and the component is still there; stderr says a person has to answer; --no-input ignores a waiting 'y'", async () => {
    const before = snapshot(p.dir);
    const runs: Split[] = [
      await run(p, ["delete", "greet"]),
      await run(p, ["delete", "greet", "--no-input"], { input: "y\n" }),
      await run(p, ["delete", "greet"], { input: "y\n", env: { PURIX_NO_INPUT: "1" } }),
    ];
    for (const r of runs) {
      expect(r.status).toBe(0); // today's code
      expect(r.stdout).toContain("Cancelled — nothing deleted.");
      expect(r.stderr).toContain("a person has to");
      expect(r.ms).toBeLessThan(TIME_LIMIT_MS);
    }
    expect(snapshot(p.dir)).toEqual(before);
    expect((await run(p, ["status"])).stdout).toContain("greet"); // still registered
  });

  test("provider set takes no prompt: it works with stdin closed and under --no-input; a custom provider missing its flags names them", async () => {
    const ok = await run(p, ["provider", "set", "custom", "--base-url", model.url, "--key-env", "FAKE_KEY", "--model-low", "fake-low", "--model-high", "fake-high", "--label", "fake", "--no-input"]);
    expect(ok.status).toBe(0);
    expect(ok.stderr).not.toContain("no input available");
    const missing = await run(p, ["provider", "set", "custom", "--no-input"]);
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("--base-url");
    expect(missing.stderr).toContain("--model-high");
  });

  test("provider trust with nobody to answer: the note says to run `purix provider trust` in a terminal, not the MCP create/modify advice (WP-3.4)", async () => {
    const cfg = join(p.dir, ".purix", "provider-config.json");
    const before = readFileSync(cfg, "utf8");
    try {
      const o = JSON.parse(before) as { custom?: Record<string, unknown> };
      writeFileSync(cfg, JSON.stringify({ ...o, provider: "custom", custom: { ...(o.custom ?? {}), baseUrl: "http://127.0.0.1:9/untrusted-v1", keyEnvVar: "FAKE_KEY", modelLow: "l", modelHigh: "h" } }));
      for (const args of [["provider", "trust"], ["provider", "trust", "--no-input"]]) {
        const r = await run(p, args);
        expect(r.status).toBe(1);
        expect(r.stderr).toContain("purix provider trust");
        expect(r.stderr).not.toContain("purix_create");
        expect(r.stderr).not.toContain("purix approve");
      }
    } finally {
      writeFileSync(cfg, before);
    }
  });

  test("login needs a terminal: exit 1, stderr says so and that no flag answers it; the same under --no-input; ends on its own", async () => {
    for (const args of [["login"], ["login", "--no-input"]]) {
      const r = await run(p, args);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("needs a terminal");
      expect(r.stderr).toContain("No flag or environment variable answers");
      expect(r.ms).toBeLessThan(TIME_LIMIT_MS);
    }
  });

  test("approve and deny refuse without a terminal and say nothing was changed; --no-input makes the same refusal", async () => {
    for (const args of [["approve", "ap_none"], ["deny", "ap_none", "--no-input"]]) {
      const r = await run(p, args, { input: "y\n" });
      expect(r.status).toBe(1);
      // Moved from stdout to stderr (WP-3.4): a refusal is an error message, and a script that reads stdout must not take it for output.
      expect(r.stderr).toContain("needs a person at a terminal. Nothing was changed.");
      expect(r.stdout).not.toContain("needs a person");
    }
  });

  test("--no-input is in `purix --help`", async () => {
    const r = await run(p, ["--help"]);
    expect(r.stdout).toContain("--no-input");
  });
});
