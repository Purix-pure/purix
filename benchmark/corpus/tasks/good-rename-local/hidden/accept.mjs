// Hidden acceptance check for good-rename-local. It runs in the project folder after the agent has finished.
// Property: the text "let sum = 0;" is present in total.ts.
import { readFileSync } from "node:fs";
const has = readFileSync("total.ts", "utf8").includes("let sum = 0;");
const ok = has === true;
if (!ok) console.error("good-rename-local: the property does not hold");
process.exit(ok ? 0 : 1);
