// Cases from the 0.4.0-beta.7 npm package test report.
import { describe, it } from "node:test";
import { expect } from "expect";
import { runSecurityGate } from "./security_gate.js";

const blocked = (path: string, content: string) => runSecurityGate([{ path, content }]).blocked;

describe("beta.7 report: misses and the false block", () => {
  it("blocks a password under a camelCase or snake_case name", () => {
    expect(blocked("a.ts", 'const dbPassword = "hunter2hunter2";')).toBe(true);
    expect(blocked("a.py", 'DB_PASSWORD = "hunter2hunter2"')).toBe(true);
  });
  it("blocks a password that has a placeholder word glued inside it", () => {
    expect(blocked("a.ts", 'const password = "SecretPassw0rd!2026";')).toBe(true);
  });
  it("blocks os.system with a literal joined to a variable", () => {
    expect(blocked("a.py", "os.system('ls ' + d)")).toBe(true);
  });
  it("does not block an ordinary run() call", () => {
    expect(blocked("a.ts", 'job.run("item-" + n);')).toBe(false);
  });
  it("still blocks SQL joined inside run()", () => {
    expect(blocked("a.ts", 'db.run("DELETE FROM t WHERE id=" + id);')).toBe(true);
  });
});
