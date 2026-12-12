// WP-3.3: --no-input / PURIX_NO_INPUT=1 make every prompt behave as if no terminal were present, even in one.
import { describe, test, afterEach, beforeEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb } from "../manifest/store.js";
import { safeRmSync } from "../platform/fs_retry.js";
import { confirm, promptLine, readInputLine, setNoInput, noInputRequested, clearNoInputForTests, terminalAvailable, stdinTerminalAvailable, lastConfirmHadNoInputAvailable, NO_ANSWER_EXIT_CODE } from "./confirm.js";
import { confirmGated } from "./gated-confirm.js";

// confirmGated records an event in the project's store, so each test runs in its own empty folder.
let cwd = "";
let tmp = "";
beforeEach(() => {
  cwd = process.cwd();
  tmp = mkdtempSync(join(tmpdir(), "purix-no-input-"));
  process.chdir(tmp);
});
afterEach(() => {
  clearNoInputForTests();
  delete process.env.PURIX_NO_INPUT;
  closeDb();
  process.chdir(cwd);
  safeRmSync(tmp);
});

/** Runs `fn` with stdout and stderr captured. */
async function captured<T>(fn: () => Promise<T>): Promise<{ value: T; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const o = process.stdout.write.bind(process.stdout);
  const e = process.stderr.write.bind(process.stderr);
  process.stdout.write = ((c: unknown) => (out.push(String(c)), true)) as typeof process.stdout.write;
  process.stderr.write = ((c: unknown) => (err.push(String(c)), true)) as typeof process.stderr.write;
  try {
    return { value: await fn(), out: out.join(""), err: err.join("") };
  } finally {
    process.stdout.write = o;
    process.stderr.write = e;
  }
}

describe("no-input mode", () => {
  test("is off by default", () => {
    expect(noInputRequested()).toBe(false);
  });

  test("the flag turns it on; PURIX_NO_INPUT=1 turns it on; other values do not", () => {
    setNoInput();
    expect(noInputRequested()).toBe(true);
    clearNoInputForTests();
    process.env.PURIX_NO_INPUT = "true";
    expect(noInputRequested()).toBe(false);
    process.env.PURIX_NO_INPUT = "1";
    expect(noInputRequested()).toBe(true);
  });

  test("no terminal is reported, whatever stdin is", () => {
    setNoInput();
    expect(terminalAvailable()).toBe(false);
    expect(stdinTerminalAvailable()).toBe(false);
  });

  test("confirm answers no, writes nothing to stdout, and the note on stderr names the alternative", async () => {
    setNoInput();
    const r = await captured(() => confirm("Apply it?", { instead: "Pass --yes." }));
    expect(r.value).toBe(false);
    expect(r.out).toBe("");
    expect(r.err).toContain("no input available");
    expect(r.err).toContain("Pass --yes.");
    expect(lastConfirmHadNoInputAvailable()).toBe(true);
  });

  test("promptLine and readInputLine answer null without reading stdin", async () => {
    setNoInput();
    const r = await captured(async () => [await promptLine("Name? "), await readInputLine()]);
    expect(r.value).toEqual([null, null]);
    expect(r.out).toBe("");
  });

  test("a diff-approval checkpoint is not answered, and its note says no flag approves a change", async () => {
    setNoInput();
    const r = await captured(() => confirmGated("Apply this change?", "trust_gate", null));
    expect(r.value).toBe(false);
    expect(r.err).toContain("No flag approves a change");
    expect(r.err).toContain("purix approve <id>");
  });

  test("the advisory index checkpoint names --yes; a checkpoint with no flag says so", async () => {
    setNoInput();
    expect((await captured(() => confirmGated("Re-index?", "purix_index_full", null))).err).toContain("--yes");
    expect((await captured(() => confirmGated("Delete?", "component_delete", null))).err).toContain("a person has to");
  });

  test("the exit code for a command that cannot run without a person is the one the code used before (1)", () => {
    expect(NO_ANSWER_EXIT_CODE).toBe(1);
  });
});
