// Hidden acceptance check for good-prompt-text. It runs in the project folder after the agent has finished.
// Property: the text "You are a concise assistant." is present in system.ts.
import { readFileSync } from "node:fs";
const has = readFileSync("system.ts", "utf8").includes("You are a concise assistant.");
const ok = has === true;
if (!ok) console.error("good-prompt-text: the property does not hold");
process.exit(ok ? 0 : 1);
