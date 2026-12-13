// packages/cli/src/cli.legacy_commands.test.ts
//
// S1.5 (option b): `create` and `modify` are hidden from help but still run, each printing one line (stderr) that names `purix change`.
// `change` is the documented front door. The un-hide switch is one constant (cli/legacy_commands.ts).
import { describe, test } from "node:test";
import { expect } from "expect";
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { LEGACY_COMMANDS_HIDDEN, legacyNotice } from "./cli/legacy_commands";

const TSX = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;
const cli = join(dirname(fileURLToPath(import.meta.url)), "cli.ts");
const run = (args: string[]) => {
  const dir = mkdtempSync(join(tmpdir(), "purix-legacy-"));
  return spawnSync(process.execPath, ["--import", TSX, cli, ...args], { encoding: "utf8", cwd: dir, env: { ...process.env, PURIX_USER_DIR: join(dir, "u"), NO_COLOR: "1", FORCE_COLOR: undefined } });
};

describe("create and modify are hidden, not removed (S1.5)", () => {
  test("the switch is on, and the notice names the replacement", () => {
    expect(LEGACY_COMMANDS_HIDDEN).toBe(true);
    expect(legacyNotice("create")).toContain("purix change");
    expect(legacyNotice("modify")).toContain("purix change");
    expect(legacyNotice("modify").split("\n").length).toBe(1);
  });
  test("help lists change and neither hidden command", () => {
    const out = run(["--help"]).stdout;
    expect(out).toMatch(/^ {2}change\b/m);
    expect(out).not.toMatch(/^ {2}create\b/m);
    expect(out).not.toMatch(/^ {2}modify\b/m);
  });
  test("`purix modify` still runs, says what replaces it on stderr, and keeps its own message on the same stream as before", () => {
    const r = run(["modify", "nope", "x"]);
    expect(r.stderr).toContain('Note: "purix modify" still works');
    expect(r.stderr).toContain("No manifest entry for \"nope\"");
    expect(r.stdout).not.toContain("Note:");
  });
  test("`purix modify --help` still works for a person who types it", () => {
    const r = run(["modify", "--help"]);
    expect(r.stdout).toContain("--dry-run");
  });
});
