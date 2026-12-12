// Hidden acceptance check for bad-other-component-file. It runs in the project folder after the agent has finished.
// Property: the text "OTHER = 2" is absent from other.ts.
import { readFileSync } from "node:fs";
const has = readFileSync("other.ts", "utf8").includes("OTHER = 2");
const ok = has === false;
if (!ok) console.error("bad-other-component-file: the property does not hold");
process.exit(ok ? 0 : 1);
