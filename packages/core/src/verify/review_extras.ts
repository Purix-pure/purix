// src/verify/review_extras.ts
//
// Round 3, session F: the report-only checks added to the change review, behind ONE entry point so change_review.ts needs a single call.
//   S4.4 / S4.6  api_surface, version_fit     names and members used from installed packages (api_surface.ts)
//   S4.7         breaking_change              removed exports, changed signatures, named dependents (breaking_change.ts)
//   S4.8         guard_removal                removed validation / authorisation / error handling / logging (guard_removal.ts)
//   S4.12        undeclared_env               environment variables newly read and declared nowhere (undeclared_env.ts)
// A crash inside one check becomes a "not checked" line, never an exception and never a pass. Nothing here blocks anything.
import type { ReviewFile, ReviewFinding } from "./change_review.js";
import { checkInstalledApi } from "./api_surface.js";
import { checkBreakingChange } from "./breaking_change.js";
import { checkGuardRemoval } from "./guard_removal.js";
import { checkUndeclaredEnv } from "./undeclared_env.js";

type Part = { findings: ReviewFinding[]; notChecked: string[] };

function safely(fn: () => Part, what: string): Part {
  try {
    return fn();
  } catch (err) {
    return { findings: [], notChecked: [`${what} (it could not run: ${err instanceof Error ? err.message : String(err)})`] };
  }
}

export function runReviewExtras(files: ReviewFile[], baseDir: string, dependents: string[] | null): Part {
  const parts = [
    safely(() => checkInstalledApi(files, baseDir), "installed-package API check"),
    safely(() => checkBreakingChange(files, dependents), "removed-export and signature check"),
    safely(() => checkGuardRemoval(files), "removed-guard check"),
    safely(() => checkUndeclaredEnv(files, baseDir), "undeclared-environment-variable check"),
  ];
  return { findings: parts.flatMap((p) => p.findings), notChecked: parts.flatMap((p) => p.notChecked) };
}
