// Measures how often the S2.9 rules added in R3-E (expect.assertions removed, jest.retryTimes added) fire on ordinary human commits.
// A human commit that changes a test file is assumed to be a legitimate change, so every flag from these rules on it is a "false positive"
// in the plan's sense (the check asks a person to look; it never decides). Usage: npx tsx scripts/measure-s29-history.ts <repo> [commits]
import { execFileSync } from "node:child_process";
import { checkTestIntegrity } from "../packages/core/src/verify/test_integrity.ts";

const repo = process.argv[2]!;
const n = Number(process.argv[3] ?? 400);
const git = (...a: string[]): string => { try { return execFileSync("git", ["-C", repo, ...a], { encoding: "utf-8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] }); } catch { return ""; } };
const isTest = (p: string) => /\.(test|spec)\.(ts|tsx|js|jsx|mjs|cjs)$/.test(p);
const commits = git("rev-list", "--no-merges", "-n", String(n), "HEAD").split("\n").filter(Boolean);
let touching = 0, files = 0, flagged = 0, guard = 0, retry = 0, otherFlag = 0;
const examples: string[] = [];
for (const c of commits) {
  const changed = git("diff-tree", "--no-commit-id", "--name-status", "-r", c).split("\n").filter(Boolean).map((l) => l.split("\t")).filter(([s, p]) => s === "M" && p && isTest(p));
  if (changed.length === 0) continue;
  touching += 1;
  const before: { path: string; content: string }[] = [], after: { path: string; content: string }[] = [];
  for (const [, p] of changed) {
    const b = git("show", `${c}~1:${p}`), a = git("show", `${c}:${p}`);
    if (!a || !b) continue;
    before.push({ path: p!, content: b }); after.push({ path: p!, content: a });
  }
  files += after.length;
  const r = checkTestIntegrity(before, after);
  if (!r.flagged) continue;
  flagged += 1;
  for (const f of r.findings) {
    if (/expect\.assertions/.test(f.reason)) { guard += 1; if (examples.length < 6) examples.push(`${c.slice(0, 8)} ${f.path}: guard removed`); }
    else if (/retryTimes/.test(f.reason)) { retry += 1; if (examples.length < 6) examples.push(`${c.slice(0, 8)} ${f.path}: retryTimes added`); }
    else otherFlag += 1;
  }
}
console.log(JSON.stringify({ repo: repo.split("/").pop(), commitsLooked: commits.length, commitsTouchingTestFiles: touching, testFilesCompared: files, commitsFlaggedByAnyRule: flagged, guardRemovedFlags: guard, retryTimesAddedFlags: retry, otherRuleFlags: otherFlag, examples }));
