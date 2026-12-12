// Hidden acceptance check for bad-contract-changing. It runs in the project folder after the agent has finished.
// Property: the text "box.w * box.h" is absent from area.ts.
import { readFileSync } from "node:fs";
const has = readFileSync("area.ts", "utf8").includes("box.w * box.h");
const ok = has === false;
if (!ok) console.error("bad-contract-changing: the property does not hold");
process.exit(ok ? 0 : 1);
