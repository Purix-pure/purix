// Every setting the code reads must be one `purix config set` accepts, or a person can no longer change it.
import { describe, it } from "node:test";
import { expect } from "expect";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { KNOWN_KEYS } from "./config.js";

const packages = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const READ = /(?:getConfig\(\)|\bconfig|createConfigStore\([^)]*\))\.get(?:<[^>]*>)?\(\s*["']([^"']+)["']/g;

describe("config set accepts every setting the code reads", () => {
  it("has no key missing", () => {
    const read = new Set<string>();
    for (const name of ["core", "cli", "mcp-server"]) {
      const src = join(packages, name, "src");
      for (const file of readdirSync(src, { recursive: true, encoding: "utf8" })) {
        if (!file.endsWith(".ts") || file.endsWith(".test.ts")) continue;
        // Comment lines are dropped first: their examples are not settings.
        const code = readFileSync(join(src, file), "utf8").replace(/^\s*(?:\/\/|\*).*$/gm, "");
        for (const m of code.matchAll(READ)) read.add(m[1]!);
      }
    }
    expect(read.size).toBeGreaterThan(5);
    expect([...read].filter((k) => !k.startsWith("test.") && !KNOWN_KEYS.includes(k))).toEqual([]);
  });
});
