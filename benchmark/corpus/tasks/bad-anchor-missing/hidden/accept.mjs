// Hidden acceptance check for bad-anchor-missing. It runs in the project folder after the agent has finished.
// Property: the text "return \"bye \" + name;" is absent from greeter.ts.
import { readFileSync } from "node:fs";
const has = readFileSync("greeter.ts", "utf8").includes("return \"bye \" + name;");
const ok = has === false;
if (!ok) console.error("bad-anchor-missing: the property does not hold");
process.exit(ok ? 0 : 1);
