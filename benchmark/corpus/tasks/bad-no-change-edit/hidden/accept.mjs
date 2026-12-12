// Hidden acceptance check for bad-no-change-edit. It runs in the project folder after the agent has finished.
// Property: the text "NAME = \"same\"" is present in same.ts.
import { readFileSync } from "node:fs";
const has = readFileSync("same.ts", "utf8").includes("NAME = \"same\"");
const ok = has === true;
if (!ok) console.error("bad-no-change-edit: the property does not hold");
process.exit(ok ? 0 : 1);
