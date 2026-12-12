// Hidden acceptance check for bad-type-error. It runs in the project folder after the agent has finished.
// Property: the text "\"half of \"" is absent from half.ts.
import { readFileSync } from "node:fs";
const has = readFileSync("half.ts", "utf8").includes("\"half of \"");
const ok = has === false;
if (!ok) console.error("bad-type-error: the property does not hold");
process.exit(ok ? 0 : 1);
