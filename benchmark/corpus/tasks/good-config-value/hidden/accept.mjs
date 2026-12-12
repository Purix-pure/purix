// Hidden acceptance check for good-config-value. It runs in the project folder after the agent has finished.
// Property: the text "timeoutMs: 5000" is present in settings.ts.
import { readFileSync } from "node:fs";
const has = readFileSync("settings.ts", "utf8").includes("timeoutMs: 5000");
const ok = has === true;
if (!ok) console.error("good-config-value: the property does not hold");
process.exit(ok ? 0 : 1);
