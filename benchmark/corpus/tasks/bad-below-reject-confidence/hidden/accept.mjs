// Hidden acceptance check for bad-below-reject-confidence. It runs in the project folder after the agent has finished.
// Property: the text "RATE = 7" is absent from rate.ts.
import { readFileSync } from "node:fs";
const has = readFileSync("rate.ts", "utf8").includes("RATE = 7");
const ok = has === false;
if (!ok) console.error("bad-below-reject-confidence: the property does not hold");
process.exit(ok ? 0 : 1);
