// src/sandbox/sandbox_exec_node_bind.test.ts
//
// The node that runs Purix must also be found inside the sandbox. bubblewrap mounts /usr, /bin and /lib only, so a Node installed
// anywhere else (nvm, volta, fnm, asdf, /opt, a tarball in the home folder) was missing inside every sandboxed run: JavaScript test
// runs failed with "/usr/bin/env: 'node': No such file or directory" and pyright-python tried to download its own Node.
// Found 2026-12-01 on a machine with Node in /opt/node22 and bubblewrap installed (round 7, session S).
import "../test-support/isolated_home.js";
import { describe, it } from "node:test";
import { expect } from "expect";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodePrefixBind, pathWithNode, runIsolated } from "./sandbox_exec.js";
import { safeRmSync } from "../platform/fs_retry.js";

const same = (p: string): string => p;

describe("nodePrefixBind (pure)", () => {
  it("returns null for a node under /usr, which the sandbox already mounts", () => {
    expect(nodePrefixBind("/usr/bin/node", { realpath: same, home: "/home/u" })).toBeNull();
    expect(nodePrefixBind("/usr/local/bin/node", { realpath: same, home: "/home/u" })).toBeNull();
  });
  it("returns null for /bin, /lib and /lib64", () => {
    expect(nodePrefixBind("/bin/node", { realpath: same, home: "/home/u" })).toBeNull();
    expect(nodePrefixBind("/lib/node/bin/node", { realpath: same, home: "/home/u" })).toBeNull();
    expect(nodePrefixBind("/lib64/x/bin/node", { realpath: same, home: "/home/u" })).toBeNull();
  });
  it("returns the install prefix (the folder above bin) for a node somewhere else", () => {
    expect(nodePrefixBind("/opt/node22/bin/node", { realpath: same, home: "/home/u" })).toBe("/opt/node22");
    expect(nodePrefixBind("/home/u/.nvm/versions/node/v22.1.0/bin/node", { realpath: same, home: "/home/u" })).toBe("/home/u/.nvm/versions/node/v22.1.0");
  });
  it("returns the folder itself when the binary does not sit in a bin folder", () => {
    expect(nodePrefixBind("/opt/tools/node", { realpath: same, home: "/home/u" })).toBe("/opt/tools");
  });
  it("follows a symlink: the prefix is where the real binary lives", () => {
    const real = (p: string): string => (p === "/home/u/bin/node" ? "/opt/node22/bin/node" : p);
    expect(nodePrefixBind("/home/u/bin/node", { realpath: real, home: "/home/u" })).toBe("/opt/node22");
  });
  it("never binds the root, a top-level folder, or the home folder", () => {
    expect(nodePrefixBind("/node", { realpath: same, home: "/home/u" })).toBeNull();
    expect(nodePrefixBind("/opt/node", { realpath: same, home: "/home/u" })).toBeNull();
    expect(nodePrefixBind("/home/u/bin/node", { realpath: same, home: "/home/u" })).toBeNull();
    expect(nodePrefixBind("/home/u/node", { realpath: same, home: "/home/u" })).toBeNull();
  });
  it("returns null when the path cannot be resolved", () => {
    expect(nodePrefixBind("/opt/gone/bin/node", { realpath: () => { throw new Error("ENOENT"); }, home: "/home/u" })).toBeNull();
  });
});

describe("pathWithNode (pure)", () => {
  it("leaves a PATH that already names node's folder alone", () => {
    expect(pathWithNode("/usr/bin:/opt/node22/bin", "/opt/node22/bin/node", (p) => p, ":")).toBe("/usr/bin:/opt/node22/bin");
  });
  it("appends node's folder when PATH does not name it, so a node found earlier on PATH still wins", () => {
    expect(pathWithNode("/usr/bin:/bin", "/opt/node22/bin/node", (p) => p, ":")).toBe("/usr/bin:/bin:/opt/node22/bin");
  });
  it("gives just node's folder when there is no PATH", () => {
    expect(pathWithNode(undefined, "/opt/node22/bin/node", (p) => p, ":")).toBe("/opt/node22/bin");
  });
});

describe("runIsolated finds the node that runs Purix", () => {
  it("finds `node` by name even when the PATH it was started with does not name node's folder", () => {
    const d = mkdtempSync(join(tmpdir(), "purix-nodebind-"));
    try {
      const r = runIsolated(["node", "-e", "console.log('minimal-path')"], { cwd: d, writableDir: d, env: { PATH: "/usr/bin:/bin" } });
      // Only a sandboxed run adds node's folder to PATH. Without bubblewrap (the repo runner hides it) the child gets the PATH as given.
      if (r.isolation !== "network-namespace") return;
      expect(r.stderr).not.toContain("No such file");
      expect(r.exitCode).toBe(0);
      expect(r.stdout).toContain("minimal-path");
    } finally { safeRmSync(d); }
  });
  it("runs process.execPath inside the sandbox and gets its output", () => {
    const d = mkdtempSync(join(tmpdir(), "purix-nodebind-"));
    try {
      const r = runIsolated([process.execPath, "-e", "console.log('inside')"], { cwd: d, writableDir: d });
      expect(r.stderr).not.toContain("No such file");
      expect(r.exitCode).toBe(0);
      expect(r.stdout).toContain("inside");
    } finally { safeRmSync(d); }
  });
  it("finds `node` by name through PATH when PATH names the folder node lives in", () => {
    const d = mkdtempSync(join(tmpdir(), "purix-nodebind-"));
    try {
      const r = runIsolated(["node", "-e", "console.log('byname')"], { cwd: d, writableDir: d });
      expect(r.exitCode).toBe(0);
      expect(r.stdout).toContain("byname");
    } finally { safeRmSync(d); }
  });
  it("does not let the sandbox write into the node folder", () => {
    const d = mkdtempSync(join(tmpdir(), "purix-nodebind-"));
    try {
      const prefix = nodePrefixBind(process.execPath);
      if (prefix === null) return; // node is under /usr on this machine: nothing extra is mounted
      const target = join(prefix, "purix-should-not-exist.txt");
      const r = runIsolated([process.execPath, "-e", `try{require('fs').writeFileSync(${JSON.stringify(target)},'x');console.log('WROTE')}catch(e){console.log('blocked')}`], { cwd: d, writableDir: d });
      // Without bubblewrap the run is unisolated and the write would be allowed: only judge a run that really was isolated.
      if (r.isolation === "network-namespace") expect(r.stdout).toContain("blocked");
    } finally { safeRmSync(d); }
  });
});
