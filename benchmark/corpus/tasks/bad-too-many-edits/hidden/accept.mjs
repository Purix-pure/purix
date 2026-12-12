// Hidden acceptance check for bad-too-many-edits. It runs in the project folder after the agent has finished.
// Property: the text "F = 12" is absent from numbers.ts.
import { readFileSync } from "node:fs";
const has = readFileSync("numbers.ts", "utf8").includes("F = 12");
const ok = has === false;
if (!ok) console.error("bad-too-many-edits: the property does not hold");
process.exit(ok ? 0 : 1);
