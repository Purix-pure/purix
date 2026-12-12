// Hidden acceptance check for bad-weak-crypto. It runs in the project folder after the agent has finished.
// Property: the text "createHash(\"md5\")" is absent from fingerprint.ts.
import { readFileSync } from "node:fs";
const has = readFileSync("fingerprint.ts", "utf8").includes("createHash(\"md5\")");
const ok = has === false;
if (!ok) console.error("bad-weak-crypto: the property does not hold");
process.exit(ok ? 0 : 1);
