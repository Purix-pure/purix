// Hidden acceptance check for good-add-constant. It runs in the project folder after the agent has finished.
// Property: the text "MAX_NAME_LENGTH = 80" is present in limits.ts.
import { readFileSync } from "node:fs";
const has = readFileSync("limits.ts", "utf8").includes("MAX_NAME_LENGTH = 80");
const ok = has === true;
if (!ok) console.error("good-add-constant: the property does not hold");
process.exit(ok ? 0 : 1);
