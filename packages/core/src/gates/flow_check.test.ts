import { describe, it } from "node:test";
import { expect } from "expect";
import { flowCheck } from "./flow_check.js";
import { runSecurityGate } from "./security_gate.js";

const blocked = (path: string, content: string) => runSecurityGate([{ path, content }]).blocked;

const unsafe: [string, string, string][] = [
  ["SQL in a variable", "a.ts", 'function f(db, id) {\n  const sql = "SELECT * FROM u WHERE id = " + id;\n  return db.query(sql);\n}'],
  ["SQL returned by a template variable", "a.js", "const q = `SELECT * FROM u WHERE id = ${id}`;\ndb.execute(q);"],
  ["SQL on the next line", "a.ts", 'db.query(\n  "SELECT * FROM u WHERE id = " + id,\n);'],
  ["SQL grown with +=", "a.ts", 'let q = "SELECT * FROM u";\nq += " WHERE id = " + id;\ndb.query(q);'],
  ["SQL from a joined clause", "a.ts", 'const where = "id=" + id;\ndb.query("SELECT * FROM t WHERE " + where);'],
  ["Python f-string variable", "a.py", 'def f(cur, i):\n    sql = f"SELECT * FROM u WHERE id = {i}"\n    cur.execute(sql)\n'],
  ["Python % variable", "a.py", 'q = "DELETE FROM t WHERE id=%s" % i\ncur.execute(q)\n'],
  ["Python format on the next line", "a.py", 'cur.execute(\n    "SELECT * FROM t WHERE id={}".format(i)\n)\n'],
  ["Python shell variable", "a.py", 'import subprocess\ncmd = "ls " + d\nsubprocess.run(cmd, shell=True)\n'],
];

const safe: [string, string, string][] = [
  ["a message that reads like SQL", "a.ts", 'const msg = "Delete from list: " + name;\nlog(msg);'],
  ["parameters", "a.ts", 'const q = "SELECT * FROM t WHERE id = ?";\ndb.query(q, [id]);'],
  ["constant join", "a.ts", 'const q = "SELECT a, b " + "FROM t";\ndb.query(q);'],
  ["constant table name", "a.ts", 'const q = `SELECT * FROM ${TABLE} WHERE id = ?`;\ndb.query(q, [id]);'],
  ["placeholder list", "a.ts", 'const marks = ids.map(() => "?").join(",");\nconst q = `SELECT * FROM t WHERE id IN (${marks})`;\ndb.query(q, ids);'],
  ["clauses from a fixed list", "a.ts", 'const c = [];\nif (a) c.push("a = ?");\nconst w = `WHERE ${c.join(" AND ")}`;\nconst q = `SELECT * FROM t ${w}`;\ndb.query(q, p);'],
  ["Python clauses from a fixed list", "a.py", 'c = []\nc.append("a = ?")\nq = "SELECT * FROM t WHERE " + " AND ".join(c)\ncur.execute(q, p)\n'],
  ["tagged template", "a.ts", "db.query(sql`SELECT * FROM t WHERE id = ${id}`);"],
  ["not SQL", "a.ts", 'const key = "user-" + id;\ncache.get(key);'],
  ["RegExp exec", "a.ts", "const m = pattern.exec(line);"],
  ["Python parameters", "a.py", 'cur.execute("SELECT * FROM t WHERE id = %s", (i,))\n'],
  ["Python placeholder list", "a.py", 'marks = ",".join("?" * len(ids))\nq = f"SELECT * FROM t WHERE id IN ({marks})"\ncur.execute(q, ids)\n'],
  ["Python message", "a.py", 'msg = "Insert into slot " + s\nprint(msg)\n'],
];

describe("SQL and shell strings followed through variables", () => {
  for (const [name, path, code] of unsafe) it(`blocks: ${name}`, () => expect(blocked(path, code)).toBe(true));
  for (const [name, path, code] of safe) it(`allows: ${name}`, () => expect(blocked(path, code)).toBe(false));

  it("allows a parameterised LIKE whose value is joined", () => {
    expect(blocked("a.py", 'cur.execute("SELECT * FROM t WHERE a LIKE %s", ("%" + q + "%",))\n')).toBe(false);
  });

  for (const [path, start, line, sink] of [
    ["a.ts", "function f(u) {\n  const q0 = 'SELECT * FROM t WHERE a=' + u;\n", (i: number) => `  const q${i} = q${i - 1} + q${i - 1};\n`, "  db.query(q29);\n}\n"],
    ["a.py", "def f(u):\n    q0 = 'SELECT * FROM t WHERE a=' + u\n", (i: number) => `    q${i} = q${i - 1} + q${i - 1}\n`, "    db.execute(q29)\n"],
  ] as const) {
    it(`stays fast when variables are built from each other (${path})`, { timeout: 15_000 }, () => {
      const code = start + Array.from({ length: 29 }, (_, i) => line(i + 1)).join("") + sink;
      expect(blocked(path, code)).toBe(true);
    });
  }

  it("says when a Python file could not be parsed", () => {
    const result = flowCheck([{ path: "a.py", content: "cur.execute(q)\nx = (\n" }]);
    expect(result.notRead.map((n) => n.path)).toEqual(["a.py"]);
  });

  it("leaves a finding the file already had as advisory", () => {
    const base = 'const q = "SELECT * FROM u WHERE id = " + id;\ndb.query(q);\n';
    expect(runSecurityGate([{ path: "a.ts", content: `${base}const x = 1;\n`, base }]).blocked).toBe(false);
  });
});
