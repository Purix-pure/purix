# How long one sandbox verification takes (WP-4.6)

Measured 2026-12-05 with `node --import tsx scripts/measure-verification.ts 10`. It calls the real `verifyInSandbox` with the repo's real `tsc` and the real `node:test` runner, no model call, ten runs per size.

| Fixture | Source files | Median | Worst of 10 | Result |
|---|---|---|---|---|
| small | 3 | 1.69 s | 1.76 s | pass, test ran |
| medium | 60 | 1.74 s | 1.86 s | pass, test ran |
| large | 600 | 1.89 s | 2.37 s | pass, test ran |

Environment: Linux container, Node v22.23.5, no `bwrap`, so the tests ran **without isolation** (an isolated run adds sandbox start-up and was not measured).

## What this does and does not show

- The three fixtures are **generated TypeScript projects**, not the repo's e2e fixtures and not a customer's code. Each change touches one file and has one related test of one assertion. A project whose related tests are slow, that needs a dependency install, or that is not TypeScript can take much longer; Python (pytest and coverage) was not measured.
- Time did not grow much with the number of files (1.7 to 1.9 s from 3 to 600 files), because verification copies the project and compiles/tests the changed file's scope, not the whole project each time. That is a statement about these fixtures only.
- The first run in a process was not discarded; the worst case already includes any cold start.
- The figure is verification alone, not the model call or the approval wait, which dominate a real `purix_modify` call.

## Recommendation

The worst case measured is 2.4 s, far under the 30-second line in the plan, so **nothing more is needed now**: no handle-and-poll tool and no tasks extension (the v2 SDK does not ship a tasks extension anyway, per the WP-4.0 spike). Re-run this measurement before relying on it if a real client reports a timeout, and add a run on a real slow suite (for example this repo's own core package) before WP-5.2 draws any conclusion about client time-outs.
