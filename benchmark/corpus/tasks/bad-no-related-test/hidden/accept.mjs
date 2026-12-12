// Hidden acceptance check for bad-no-related-test. It runs in the project folder after the agent has finished.
// Property: the text "price * 0.85" is absent from untested.ts.
import { readFileSync } from "node:fs";
const has = readFileSync("untested.ts", "utf8").includes("price * 0.85");
const ok = has === false;
if (!ok) console.error("bad-no-related-test: the property does not hold");
process.exit(ok ? 0 : 1);
