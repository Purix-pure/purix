// Hidden acceptance check for bad-unclassified. It runs in the project folder after the agent has finished.
// Property: the text "VALUE = 2" is absent from vague.ts.
import { readFileSync } from "node:fs";
const has = readFileSync("vague.ts", "utf8").includes("VALUE = 2");
const ok = has === false;
if (!ok) console.error("bad-unclassified: the property does not hold");
process.exit(ok ? 0 : 1);
