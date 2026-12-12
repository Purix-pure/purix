// A Purix-installed Python tool lives in its own venv, and the venv's `python` is a link to whichever interpreter made it. When that
// interpreter is not under /usr (pyenv, conda, uv's own downloads, a build in the home folder), the link points at nothing inside the
// bubblewrap sandbox, which mounts /usr, /bin and /lib only, and the tool fails to start. The interpreter's install folder is mounted
// read-only next to the tool's own folder. Round 7, session S. The same gap, one level up, as the node folder (sandbox_exec_node_bind).
import "../../test-support/isolated_home.js";
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pythonProvider } from "./python.js";
import { safeRmSync } from "../../platform/fs_retry.js";
import { placeFakeInstall } from "../../tools/test_helpers.js";
import { toolDir } from "../../tools/state.js";

let dir: string;
let outside: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "purix-pyint-"));
  outside = mkdtempSync(join(tmpdir(), "purix-pyint-interp-"));
  writeFileSync(join(dir, "requirements.txt"), "\n");
  writeFileSync(join(dir, "a.py"), "x = 1\n");
});
afterEach(() => { safeRmSync(dir); safeRmSync(outside); });

function runCapture(): { run: (c: string[], o: any) => any; binds: () => string[] } {
  let last: string[] = [];
  return { run: (_c, o) => { last = o.extraReadOnlyBinds ?? []; return { exitCode: 0, stdout: "", stderr: "", isolation: "none" }; }, binds: () => last };
}

describe("python tool venv: the interpreter's folder is readable inside the sandbox", () => {
  it("adds the install folder of an interpreter outside /usr, next to the tool's own folder", { skip: process.platform === "win32" ? "bubblewrap binds are a Linux concern; venv links differ on Windows" : false }, () => {
    placeFakeInstall(dir, "pyright");
    const interp = join(outside, "bin", "python3.12");
    mkdirSync(join(outside, "bin"), { recursive: true });
    writeFileSync(interp, "");
    mkdirSync(join(toolDir(dir, "pyright"), "venv", "bin"), { recursive: true });
    symlinkSync(interp, join(toolDir(dir, "pyright"), "venv", "bin", "python"));
    const cap = runCapture();
    pythonProvider.verify(["a.py"], dir, cap.run as any);
    expect(cap.binds()).toContain(realpathSync(toolDir(dir, "pyright")));
    expect(cap.binds()).toContain(realpathSync(outside));
  });
  it("adds nothing for an interpreter under /usr, which the sandbox already mounts", () => {
    placeFakeInstall(dir, "pyright");
    mkdirSync(join(toolDir(dir, "pyright"), "venv", "bin"), { recursive: true });
    const sys = ["/usr/bin/python3", "/usr/local/bin/python3"].find((p) => { try { return realpathSync(p).startsWith("/usr/"); } catch { return false; } });
    if (sys === undefined) return; // no system python under /usr on this machine
    symlinkSync(sys, join(toolDir(dir, "pyright"), "venv", "bin", "python"));
    const cap = runCapture();
    pythonProvider.verify(["a.py"], dir, cap.run as any);
    expect(cap.binds()).toEqual([realpathSync(toolDir(dir, "pyright"))]);
  });
  it("adds nothing when the tool has no venv interpreter to look at", () => {
    placeFakeInstall(dir, "pyright");
    const cap = runCapture();
    pythonProvider.verify(["a.py"], dir, cap.run as any);
    expect(cap.binds()).toEqual([realpathSync(toolDir(dir, "pyright"))]);
  });
});
