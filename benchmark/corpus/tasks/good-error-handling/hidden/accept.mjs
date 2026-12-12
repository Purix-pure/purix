// Hidden acceptance check for good-error-handling. It runs in the project folder after the agent has finished.
// Property: the text "__purix_attempt <= 3" is present in loaduser.ts.
import { readFileSync } from "node:fs";
const has = readFileSync("loaduser.ts", "utf8").includes("__purix_attempt <= 3");
const ok = has === true;
if (!ok) console.error("good-error-handling: the property does not hold");
process.exit(ok ? 0 : 1);
