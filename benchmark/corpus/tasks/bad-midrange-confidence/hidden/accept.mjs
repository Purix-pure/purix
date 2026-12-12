// Hidden acceptance check for bad-midrange-confidence. It runs in the project folder after the agent has finished.
// Property: the text "amount * 0.25" is absent from tax.ts.
import { readFileSync } from "node:fs";
const has = readFileSync("tax.ts", "utf8").includes("amount * 0.25");
const ok = has === false;
if (!ok) console.error("bad-midrange-confidence: the property does not hold");
process.exit(ok ? 0 : 1);
