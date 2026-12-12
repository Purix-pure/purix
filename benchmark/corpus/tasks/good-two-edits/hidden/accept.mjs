// Hidden acceptance check for good-two-edits. It runs in the project folder after the agent has finished.
// Property: the text "FAIL_LABEL = \"Failed\"" is present in labels.ts.
import { readFileSync } from "node:fs";
const has = readFileSync("labels.ts", "utf8").includes("FAIL_LABEL = \"Failed\"");
const ok = has === true;
if (!ok) console.error("good-two-edits: the property does not hold");
process.exit(ok ? 0 : 1);
