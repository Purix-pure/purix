// Hidden acceptance check for bad-anchor-ambiguous. It runs in the project folder after the agent has finished.
// Property: the text "return \"B2\";" is absent from codes.ts.
import { readFileSync } from "node:fs";
const has = readFileSync("codes.ts", "utf8").includes("return \"B2\";");
const ok = has === false;
if (!ok) console.error("bad-anchor-ambiguous: the property does not hold");
process.exit(ok ? 0 : 1);
