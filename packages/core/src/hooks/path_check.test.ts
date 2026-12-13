import { describe, it, after } from "node:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { expect } from "expect";
import { commandResolves, PURIX_NOT_ON_PATH_WARNING } from "./path_check.js";

describe("commandResolves", () => {
  const dir = mkdtempSync(join(tmpdir(), "purix-pathcheck-"));
  const win = process.platform === "win32";
  const shim = join(dir, win ? "purix-shim.cmd" : "purix-shim");
  writeFileSync(shim, win ? "@echo off\r\n" : "#!/bin/sh\n");
  if (!win) chmodSync(shim, 0o755);
  const withPath = (...dirs: string[]): NodeJS.ProcessEnv => ({ PATH: dirs.join(delimiter), PATHEXT: ".COM;.EXE;.BAT;.CMD" });
  after(() => rmSync(dir, { recursive: true, force: true }));

  it("is false for a command that does not exist", () => {
    expect(commandResolves("purix-definitely-not-installed-xyz")).toBe(false);
  });
  it("is true for a command found in a PATH folder (on Windows: found through PATHEXT, as purix.cmd is)", () => {
    expect(commandResolves("purix-shim", withPath(dir))).toBe(true);
  });
  it("is false when the folder that holds it is not on PATH, and when PATH is empty or missing", () => {
    expect(commandResolves("purix-shim", withPath(tmpdir()))).toBe(false);
    expect(commandResolves("purix-shim", { PATH: "" })).toBe(false);
    expect(commandResolves("purix-shim", {})).toBe(false);
  });
  it("is false for a folder with the right name that is not a file", () => {
    mkdirSync(join(dir, win ? "purix-dir.cmd" : "purix-dir"));
    expect(commandResolves("purix-dir", withPath(dir))).toBe(false);
  });
  it("the warning says what is wrong and how to fix it", () => {
    expect(PURIX_NOT_ON_PATH_WARNING).toContain("blocked on every edit");
    expect(PURIX_NOT_ON_PATH_WARNING).toContain("npm link");
  });
});
