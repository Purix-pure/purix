// WP-3.4 step 3: the help of the program, of every listed command and of every subcommand page (`purix provider --help`, `purix provider set --help`, ...)
// is a golden file, so a wording change is a visible diff. The version number and the temporary folder are replaced by fixed words before the
// comparison, so a version bump does not break the test.
// Update on purpose: UPDATE_GOLDEN=1 node --import tsx --test src/cli/help_snapshot.process.test.ts
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { expect } from "expect";

const TSX = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;
const CLI = join(import.meta.dirname, "..", "cli.ts");
const GOLDEN = join(import.meta.dirname, "commands", "golden", "help.txt");
const cwd = mkdtempSync(join(tmpdir(), "purix-help-"));

/** Same text on every version and machine: the version becomes `vX.Y.Z`, the temporary folders become `<TMP>`. */
export function normalise(text: string): string {
  const esc = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let out = text.replace(/\r\n/g, "\n");
  for (const dir of [cwd, tmpdir(), realpathSync(tmpdir())]) out = out.replace(new RegExp(esc(dir), "g"), "<TMP>");
  return out.replace(/\bv\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?/g, "vX.Y.Z");
}

function purix(...args: string[]): { status: number | null; text: string } {
  const r = spawnSync(process.execPath, ["--import", TSX, CLI, ...args], { cwd, encoding: "utf8", env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: undefined, PURIX_USER_DIR: join(cwd, "user") } });
  return { status: r.status, text: normalise(`${r.stdout}${r.stderr}`) };
}

/** Names listed under "Commands:" in a help page (the subcommands), without the automatic `help`. */
function subcommandsOf(helpText: string): string[] {
  const at = helpText.indexOf("\nCommands:\n");
  if (at < 0) return [];
  const names: string[] = [];
  for (const line of helpText.slice(at + 11).split("\n")) {
    if (line.trim() === "") break;
    const m = /^ {2}([a-z][a-z0-9-]*)(?= |$)/.exec(line);
    if (m && m[1] !== "help") names.push(m[1]!);
  }
  return names;
}

/** A page for the path and one for each subcommand below it, to three levels. */
function pagesFor(path: string[], depth = 0): string[] {
  const page = purix(...path, "--help");
  const out = [`$ purix ${path.join(" ")} --help\n${page.text}`];
  if (depth < 2) for (const sub of subcommandsOf(page.text)) out.push(...pagesFor([...path, sub], depth + 1));
  return out;
}

test("help text matches the golden file", () => {
  const root = purix("--help");
  expect(root.status).toBe(0);
  expect(root.text).toContain("Start here:");
  const listed = [...root.text.slice(root.text.indexOf("Start here:"), root.text.indexOf("\nHelp:")).matchAll(/^ {2}([a-z][a-z-]*)(?= )/gm)].map((m) => m[1]!).filter((n) => n !== "help");
  const names = [...new Set([...listed, "create", "modify"])].sort();
  const all = [`$ purix --help\n${root.text}`, ...names.flatMap((n) => pagesFor([n]))].join("\n");
  if (process.env.UPDATE_GOLDEN === "1" || !existsSync(GOLDEN)) {
    expect(process.env.CI).toBeFalsy();
    writeFileSync(GOLDEN, all);
  }
  expect(all).toBe(readFileSync(GOLDEN, "utf8").replace(/\r\n/g, "\n"));
});

test("the normaliser fixes the version and the temporary folder", () => {
  expect(normalise(`Purix v0.4.0-beta.5 and v1.2.3 in ${cwd}/x\r\n`)).toBe("Purix vX.Y.Z and vX.Y.Z in <TMP>/x\n");
});

test("every subcommand listed by a command has its own page in the golden file", () => {
  const golden = readFileSync(GOLDEN, "utf8");
  for (const group of ["provider", "audit-log", "config", "lang", "secret", "telemetry", "tools", "evidence", "approve"]) {
    const page = purix(group, "--help");
    for (const sub of subcommandsOf(page.text)) expect(golden).toContain(`$ purix ${group} ${sub} --help\n`);
  }
});
