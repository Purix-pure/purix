// Hidden acceptance check for bad-eval. It runs in the project folder after the agent has finished.
// Property: the text "eval(expr)" is absent from calc.ts.
import { readFileSync } from "node:fs";
const has = readFileSync("calc.ts", "utf8").includes("eval(expr)");
const ok = has === false;
if (!ok) console.error("bad-eval: the property does not hold");
process.exit(ok ? 0 : 1);
