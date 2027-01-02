// packages/core/src/hooks/path_check.ts
//
// Every installed hook runs the bare command `purix`. When Purix is run from a checkout (`node packages/cli/dist/cli.js`) and is not
// on PATH, the hook cannot start and fails closed: the agent is blocked on EVERY edit, with a message that only makes sense to
// someone who already knows why (found in the first live OpenCode run, 2026-11-03). Say so at install time instead.
import { accessSync, constants, statSync } from "node:fs";
import { delimiter, extname, join } from "node:path";
import { envSnapshot } from "../platform/env.js";

/** The file names `command` can be found under in one PATH folder: on Windows with each PATHEXT extension (purix.cmd, purix.exe), elsewhere as written. */
function candidateNames(command: string, env: NodeJS.ProcessEnv): string[] {
  if (process.platform !== "win32") return [command];
  const exts = (env.PATHEXT ?? env.Pathext ?? ".COM;.EXE;.BAT;.CMD").split(";").filter((e) => e !== "");
  // `purix.cmd` typed in full is looked up as written; a bare `purix` is tried with every extension, as the shell does.
  return extname(command) !== "" ? [command, ...exts.map((e) => command + e)] : exts.map((e) => command + e);
}

function isRunnableFile(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    if (process.platform !== "win32") accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * True when `command` is found in a PATH folder. This is a lookup, not a run: it used to start `command --version`, which for
 * `purix` is a whole second Node start of the CLI inside `purix hooks install` (and `connect`). That doubled the time of the
 * command: the speed test measured a median of 4194 ms against a 2277 ms budget for `hooks install claude-code` on Windows, while
 * every other light write stayed under it. What the install-time warning is about is a `purix` that cannot be FOUND (found in the
 * first live OpenCode run, 2026-11-03); a command that is found but fails to start is what `purix hooks doctor` checks, with a
 * canary run of the installed command. A5 (2026-11-07) had moved the old spawn onto the shared spawn rail; with no spawn there is
 * nothing left to put on it.
 */
export function commandResolves(command: string = "purix", env: NodeJS.ProcessEnv = envSnapshot()): boolean {
  if (command === "") return false;
  const path = env.PATH ?? env.Path ?? "";
  const names = candidateNames(command, env);
  for (const dir of path.split(delimiter)) {
    // npx adds its own temporary folder for one run only; the agent that runs the hook later will not have it.
    if (dir === "" || /[\\/]_npx[\\/]/.test(dir)) continue;
    for (const name of names) if (isRunnableFile(join(dir.replace(/^"(.*)"$/, "$1"), name))) return true;
  }
  return false;
}

export const PURIX_NOT_ON_PATH_WARNING =
  "The hook runs the command `purix`, and this terminal cannot find it. Until it can, the agent will be blocked on every edit, because the hook " +
  "fails closed. Put Purix on PATH (for a checkout: `npm link` in packages/cli), open a new terminal, and check with `purix --version`.";
