// WP-3.1 (proposed, applies after the session that owns security.ts has merged): `purix secret status --json`.
import { after, before, it } from "node:test";
import { expect } from "expect";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeRmSync } from "@purix/core/platform/fs_retry";
import { SecretStatusDoc } from "./cli/json_schemas.js";

const tsx = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;
let base = "", home = "", dir = "";
const run = (args: string[], input?: string) => {
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home, PURIX_USER_DIR: join(home, "pu"), NO_COLOR: "1", FORCE_COLOR: undefined };
  for (const k of ["OPENAI_API_KEY", "PURIX_LLM_PROVIDER"]) delete env[k];
  return spawnSync(process.execPath, ["--import", tsx, join(import.meta.dirname, "cli.ts"), ...args], { cwd: dir, env, encoding: "utf8", input, timeout: 120_000 });
};
before(() => { base = mkdtempSync(join(tmpdir(), "purix-secret-json-")); home = join(base, "h"); dir = join(base, "d"); mkdirSync(home); mkdirSync(dir); });
after(() => safeRmSync(base));

it("empty store, then one entry: one document, same exit code as the text form, and the key value is never in it", () => {
  const empty = run(["secret", "status", "--json"]);
  expect(empty.status).toBe(run(["secret", "status"]).status);
  const d0 = SecretStatusDoc.parse(JSON.parse(empty.stdout));
  expect(`${JSON.stringify(JSON.parse(empty.stdout), null, 2)}\n`).toBe(empty.stdout);
  expect(d0.entries).toEqual([]);
  const key = "sk-e2e-json-key-1234567890";
  expect(run(["secret", "set", "OPENAI_API_KEY"], `${key}\n`).status).toBe(0);
  const r = run(["secret", "status", "--json"]);
  const d = SecretStatusDoc.parse(JSON.parse(r.stdout));
  expect(r.stdout).not.toContain(key);
  expect(d.entries).toEqual([expect.objectContaining({ name: "OPENAI_API_KEY", ageDays: 0, rotationCount: 0, length: key.length, neverRead: false })]);
  expect(run(["secret", "status"]).stdout).toContain(`OPENAI_API_KEY  set today`);
});
