// src/verify/undeclared_env.test.ts
// S4.12: environment variables that code NEWLY reads and that no file in the project declares.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeRmSync } from "../platform/fs_retry.js";
import { checkUndeclaredEnv, envReads } from "./undeclared_env";
import { reviewChange } from "./change_review";

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "purix-env-")); });
afterEach(() => safeRmSync(dir));
const put = (rel: string, text: string) => { mkdirSync(join(dir, rel, ".."), { recursive: true }); writeFileSync(join(dir, rel), text); };
const f = (path: string, before: string | null, after: string) => ({ path, before, after });
const names = (r: ReturnType<typeof checkUndeclaredEnv>) => r.findings.map((x) => x.message.match(/"([A-Z0-9_]+)"/)?.[1]).sort();

describe("envReads", () => {
  it("reads Node, Vite, Deno, Bun and Python forms, and destructuring", () => {
    const src = [
      "const a = process.env.API_KEY;", "const b = process.env['DB_URL'];", "const c = import.meta.env.VITE_X;",
      "const d = Deno.env.get('DENO_Y');", "const e = Bun.env.BUN_Z;", "const { PORT, HOST: h = 'x' } = process.env;",
    ].join("\n");
    expect(envReads("a.ts", src).sort()).toEqual(["API_KEY", "BUN_Z", "DB_URL", "DENO_Y", "HOST", "PORT", "VITE_X"].sort());
    const py = "import os\na = os.environ['PY_A']\nb = os.environ.get('PY_B', 'x')\nc = os.getenv('PY_C')\n";
    expect(envReads("a.py", py).sort()).toEqual(["PY_A", "PY_B", "PY_C"]);
  });
  it("ignores lower-case names, dynamic keys and standard platform variables", () => {
    expect(envReads("a.ts", "process.env.foo; process.env[k]; process.env.NODE_ENV; process.env.PATH; process.env.HOME;")).toEqual([]);
  });
});

describe("checkUndeclaredEnv", () => {
  it("flags a newly read variable that no file declares", () => {
    put("package.json", "{}");
    const r = checkUndeclaredEnv([f("src/a.ts", null, "const k = process.env.STRIPE_KEY;")], dir);
    expect(names(r)).toEqual(["STRIPE_KEY"]);
    expect(r.findings[0]?.rule).toBe("undeclared_env");
    expect(r.findings[0]?.message).toMatch(/\?/);
  });
  it("accepts a variable declared in .env.example, a README, docker-compose, a workflow, or a schema in code", () => {
    put(".env.example", "A_ONE=\n");
    put("README.md", "Set `A_TWO` before running.\n");
    put("docker-compose.yml", "services:\n  x:\n    environment:\n      - A_THREE=1\n");
    put(".github/workflows/ci.yml", "env:\n  A_FOUR: x\n");
    put("src/env.ts", "export const schema = z.object({ A_FIVE: z.string() });\nconst x = process.env.A_FIVE;\n");
    const src = "process.env.A_ONE; process.env.A_TWO; process.env.A_THREE; process.env.A_FOUR; process.env.A_FIVE;";
    expect(checkUndeclaredEnv([f("src/a.ts", null, src)], dir).findings).toEqual([]);
  });
  it("does not count another file that merely READS the variable as a declaration", () => {
    put("src/other.ts", "const x = process.env.GHOST_VAR;\n");
    expect(names(checkUndeclaredEnv([f("src/a.ts", null, "process.env.GHOST_VAR;")], dir))).toEqual(["GHOST_VAR"]);
  });
  it("reports only variables the change introduced", () => {
    const before = "process.env.OLD_ONE;\n";
    const r = checkUndeclaredEnv([f("src/a.ts", before, before + "process.env.NEW_ONE;\n")], dir);
    expect(names(r)).toEqual(["NEW_ONE"]);
  });
  it("counts a declaration added by the same change", () => {
    const r = checkUndeclaredEnv([f("src/a.ts", null, "process.env.FRESH_ONE;"), f(".env.example", null, "FRESH_ONE=\n")], dir);
    expect(r.findings).toEqual([]);
  });
  it("reports one finding per variable even when read in several places", () => {
    const r = checkUndeclaredEnv([f("a.ts", null, "process.env.TWICE; process.env.TWICE;")], dir);
    expect(r.findings.length).toBe(1);
  });
  it("ignores test files", () => {
    expect(checkUndeclaredEnv([f("a.test.ts", null, "process.env.ONLY_IN_TEST;")], dir).findings).toEqual([]);
  });
});

describe("reviewChange wiring", () => {
  it("returns undeclared_env through the existing review", () => {
    const r = reviewChange({ baseDir: dir, files: [f("a.ts", null, "process.env.WIRED_VAR;")] });
    expect(r.findings.some((x) => x.rule === "undeclared_env")).toBe(true);
  });
});
