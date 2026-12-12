// Hidden acceptance check for good-off-by-one. It runs in the project folder after the agent has finished.
// Property: the text "Math.ceil(total / perPage)" is present in paginate.ts.
import { readFileSync } from "node:fs";
const has = readFileSync("paginate.ts", "utf8").includes("Math.ceil(total / perPage)");
const ok = has === true;
if (!ok) console.error("good-off-by-one: the property does not hold");
process.exit(ok ? 0 : 1);
