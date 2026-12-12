// The `purix check` state on a project card: the report is read strictly, a page never waits for a run, only two run at once, and a
// failed or slow run reads "could not be checked", never clean.
import { describe, it } from "node:test";
import { expect } from "expect";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { loaderArgs, cardCheckWords, createCheckStateProvider, parseCheckReport, resolveCliEntry, spawnCheckRunner, type CheckRunner } from "./check_state.js";

const report = (outcome: string, summary = "all good") => JSON.stringify({ schema: 1, outcome, summary });
const flush = () => new Promise<void>((r) => setImmediate(r));

describe("parseCheckReport", () => {
  it("reads schema 1 with a known outcome and a summary", () => {
    expect(parseCheckReport(report("pass"))).toEqual({ outcome: "pass", summary: "all good" });
  });
  it("refuses anything else instead of guessing", () => {
    expect(parseCheckReport("not json")).toHaveProperty("error");
    expect(parseCheckReport(JSON.stringify({ schema: 2, outcome: "pass", summary: "x" }))).toHaveProperty("error");
    expect(parseCheckReport(JSON.stringify({ schema: 1, outcome: "great", summary: "x" }))).toHaveProperty("error");
    expect(parseCheckReport(JSON.stringify({ schema: 1, outcome: "pass" }))).toHaveProperty("error");
    expect(parseCheckReport("null")).toHaveProperty("error");
  });
});

describe("createCheckStateProvider", () => {
  it("answers 'checking' at once and the real state on a later call", async () => {
    const p = createCheckStateProvider({ run: async () => ({ stdout: report("fail", "1 file drifted") }) });
    expect(p.get("/a").kind).toBe("checking");
    expect(p.anyChecking()).toBe(true);
    await flush();
    const s = p.get("/a");
    expect(s).toMatchObject({ kind: "done", outcome: "fail", summary: "1 file drifted" });
    expect(p.anyChecking()).toBe(false);
  });

  it("reuses an answer inside its time and runs again after it, showing the old answer meanwhile", async () => {
    let t = 0, runs = 0, release: (() => void) | undefined;
    const run: CheckRunner = () => { runs++; return runs === 1 ? Promise.resolve({ stdout: report("pass") }) : new Promise((res) => { release = () => res({ stdout: report("fail", "later") }); }); };
    const p = createCheckStateProvider({ run, now: () => t, ttlMs: 1000 });
    p.get("/a"); await flush();
    t = 500; p.get("/a"); expect(runs).toBe(1);
    t = 2000;
    const during = p.get("/a");
    expect(runs).toBe(2);
    expect(during).toMatchObject({ kind: "done", outcome: "pass", refreshing: true });
    release!(); await flush();
    expect(p.get("/a")).toMatchObject({ outcome: "fail", summary: "later" });
  });

  it("runs at most two at a time", async () => {
    let active = 0, peak = 0;
    const releases: (() => void)[] = [];
    const run: CheckRunner = () => { active++; peak = Math.max(peak, active); return new Promise((res) => { releases.push(() => { active--; res({ stdout: report("pass") }); }); }); };
    const p = createCheckStateProvider({ run });
    for (const n of ["/1", "/2", "/3", "/4"]) p.get(n);
    expect(peak).toBe(2);
    while (releases.length) { releases.shift()!(); await flush(); }
    expect(peak).toBe(2);
    expect(p.get("/4").kind).toBe("done");
  });

  it("a runner that fails or throws is 'unavailable', never clean", async () => {
    const p = createCheckStateProvider({ run: async (path) => { if (path === "/throws") throw new Error("boom"); return { error: "took too long" }; } });
    p.get("/slow"); p.get("/throws"); await flush();
    expect(p.get("/slow")).toMatchObject({ kind: "unavailable", why: "took too long" });
    expect(p.get("/throws")).toMatchObject({ kind: "unavailable", why: "boom" });
  });
});

describe("cardCheckWords", () => {
  it("says clean only for a pass, and flags problems", () => {
    expect(cardCheckWords({ kind: "done", outcome: "pass", summary: "s", at: 0, refreshing: false }).label).toBe("clean");
    const bad = cardCheckWords({ kind: "done", outcome: "fail", summary: "s", at: 0, refreshing: false });
    expect(bad.label).toBe("problem found");
    expect(bad.attention).toBe(true);
    expect(cardCheckWords({ kind: "done", outcome: "skipped", summary: "never synced", at: 0, refreshing: false }).label).toBe("not fully verified");
    expect(cardCheckWords({ kind: "unavailable", why: "x", at: 0, refreshing: false }).label).toBe("could not be checked");
    expect(cardCheckWords({ kind: "checking" }).label).toBe("checking");
  });
});

describe("resolveCliEntry", () => {
  it("finds the CLI from where the module lives, whatever argv[1] says", () => {
    const viaWrapper = resolveCliEntry("/usr/lib/some-wrapper/shim.js");
    expect(viaWrapper.entry).toMatch(/[\\/]cli\.(js|ts)$/);
    expect(viaWrapper.entry).not.toContain("shim.js");
    expect(existsSync(viaWrapper.entry)).toBe(true);
  });
  it("falls back to argv[1] only when no CLI file sits where this module expects it", () => {
    // A real absolute path on any OS (a bare file:///nowhere/... has no drive letter and Windows refuses it), in an empty folder, so no cli file is found.
    const empty = mkdtempSync(join(tmpdir(), "check-entry-none-"));
    try {
      const here = pathToFileURL(join(empty, "a", "b", "c.js")).href;
      expect(resolveCliEntry("/x/y/cli.js", here)).toEqual({ entry: "/x/y/cli.js", execArgv: [] });
    } finally { rmSync(empty, { recursive: true, force: true }); }
  });
  it("the resolved entry really answers `check --json --no-register` in a folder that is not a Purix project, with a wrapper as argv[1]", async () => {
    const dir = mkdtempSync(join(tmpdir(), "check-entry-"));
    try {
      const cli = resolveCliEntry("/usr/lib/some-wrapper/shim.js");
      const res = await spawnCheckRunner(cli.entry, 60_000, cli.execArgv)(dir);
      // A folder with no Purix state still answers: a report whose outcome is "skipped". An error here means the child died before it could print
      // one (a loader that did not come through, a crash on start), and the error says what it wrote to stderr, so the failure explains itself.
      if (!("stdout" in res)) throw new Error(`the CLI did not answer: ${res.error} (entry ${cli.entry}, flags ${JSON.stringify(cli.execArgv)})`);
      expect(parseCheckReport(res.stdout)).toHaveProperty("outcome");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("the check runner when the child dies before it prints", () => {
  it("says what the child wrote to stderr, instead of passing an empty string on to be read as a report", async () => {
    const dir = mkdtempSync(join(tmpdir(), "check-runner-"));
    try {
      const script = join(dir, "dies.cjs");
      writeFileSync(script, 'process.stderr.write("first line\\nthe loader is missing\\n"); process.exit(1);\n');
      const res = await spawnCheckRunner(script, 30_000)(dir);
      expect(res).toHaveProperty("error");
      expect((res as { error: string }).error).toMatch(/printed no report \(exit 1\).*the loader is missing/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it("still hands on a report that comes with exit 1 (the check found a problem)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "check-runner-"));
    try {
      const script = join(dir, "finds.cjs");
      writeFileSync(script, `process.stdout.write(${JSON.stringify(report("fail", "a problem"))}); process.exit(1);\n`);
      const res = await spawnCheckRunner(script, 30_000)(dir);
      expect(res).toEqual({ stdout: report("fail", "a problem") });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("resolveCliEntry without an inherited loader", () => {
  it("finds tsx from this package when the process flags carry no --import or --loader", () => {
    const saved = process.execArgv;
    try {
      process.execArgv = ["--require", "/abs/preflight.cjs", "--import", "./relative.mjs"];
      const r = resolveCliEntry("/usr/lib/some-wrapper/shim.js");
      if (r.entry.endsWith(".ts")) {
        expect(r.execArgv.slice(0, 2)).toEqual(["--require", "/abs/preflight.cjs"]);
        const at = r.execArgv.indexOf("--import");
        expect(at).toBeGreaterThan(-1);
        expect(r.execArgv[at + 1]).toMatch(/^file:\/\/\/.*tsx/);
      }
    } finally { process.execArgv = saved; }
  });
  it("keeps the inherited loader and adds nothing when one came through", () => {
    const saved = process.execArgv;
    try {
      process.execArgv = ["--loader", "file:///abs/tsx/loader.mjs"];
      const r = resolveCliEntry("/usr/lib/some-wrapper/shim.js");
      if (r.entry.endsWith(".ts")) expect(r.execArgv).toEqual(["--loader", "file:///abs/tsx/loader.mjs"]);
    } finally { process.execArgv = saved; }
  });
});

describe("loaderArgs", () => {
  it("keeps loader flags that mean the same in another folder, and drops relative ones", () => {
    expect(loaderArgs(["--require", "/a/pre.cjs", "--import", "file:///a/l.mjs", "--import", "./scripts/x.mjs", "--inspect", "-r", "C:\\x\\y.cjs"]))
      .toEqual(["--require", "/a/pre.cjs", "--import", "file:///a/l.mjs", "-r", "C:\\x\\y.cjs"]);
    expect(loaderArgs([])).toEqual([]);
  });
  it("also keeps --loader and --experimental-loader, and the --flag=value spelling, when the value is absolute", () => {
    expect(loaderArgs(["--loader", "file:///a/l.mjs", "--experimental-loader", "/a/m.mjs", "--import=file:///a/i.mjs", "--require=C:\\x\\y.cjs"]))
      .toEqual(["--loader", "file:///a/l.mjs", "--experimental-loader", "/a/m.mjs", "--import=file:///a/i.mjs", "--require=C:\\x\\y.cjs"]);
    expect(loaderArgs(["--loader", "./rel.mjs", "--import=./rel.mjs", "--loader"])).toEqual([]);
  });
});