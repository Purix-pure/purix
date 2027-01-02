import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { commandResolves } from "@purix/core/hooks/path_check";
import { mcpLauncher, runsFromNpxCache } from "./connect_agent.js";
import { commandOnPath } from "./connect_extras.js";

describe("connect when Purix runs through npx", () => {
  it("writes the npx form, pinned, on both kinds of platform", () => {
    assert.deepEqual(mcpLauncher("linux", "1.2.3"), { command: "npx", args: ["-y", "@purix/cli@1.2.3", "mcp-serve"] });
    assert.deepEqual(mcpLauncher("win32", "1.2.3"), { command: "cmd", args: ["/c", "npx", "-y", "@purix/cli@1.2.3", "mcp-serve"] });
    assert.deepEqual(mcpLauncher("linux"), { command: "purix", args: ["mcp-serve"] });
  });

  it("recognises the npx cache and nothing else", () => {
    assert.equal(runsFromNpxCache("/home/a/.npm/_npx/abc/node_modules/.bin/purix"), true);
    assert.equal(runsFromNpxCache("C:\\\\Users\\\\a\\\\npm-cache\\\\_npx\\\\abc\\\\cli.js"), true);
    assert.equal(runsFromNpxCache("/usr/lib/node_modules/@purix/cli/dist/cli.js"), false);
  });

  it("does not count a purix that exists only for the npx run", () => {
    const env = { PATH: "/home/a/.npm/_npx/abc/node_modules/.bin" };
    assert.equal(commandOnPath("purix", env), false);
    assert.equal(commandResolves("purix", env), false);
  });
});
