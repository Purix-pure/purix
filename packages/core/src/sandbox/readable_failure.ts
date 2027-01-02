// src/sandbox/readable_failure.ts
// A failure message is read by a person: the temporary verification folder means nothing to them, and pytest's start
// banner pushes the failing assertion out of sight.
import { realpathSync } from "node:fs";

const PYTEST_BANNER = /^(?:=+ test session starts =+|platform .*-- Python .*|cachedir: .*|rootdir: .*|configfile: .*|plugins: .*|collecting \.\.\..*|collected \d+ items?.*)\r?\n/gm;

export function readableFailure(reason: string, verificationDir: string): string {
  let real = verificationDir;
  try {
    real = realpathSync(verificationDir);
  } catch {
    // already removed: the name we were given is enough
  }
  let out = reason;
  // Longest first: on macOS the real path contains the given one.
  for (const dir of [...new Set([real, verificationDir])].sort((a, b) => b.length - a.length)) {
    for (const form of [dir, dir.replace(/\\/g, "/")]) out = out.replaceAll(`file://${form}/`, "").replaceAll(`${form}/`, "").replaceAll(`${form}\\`, "").replaceAll(form, ".");
  }
  return out.replace(PYTEST_BANNER, "").trim();
}
