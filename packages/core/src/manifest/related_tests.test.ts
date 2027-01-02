import { describe, it } from "node:test";
import { expect } from "expect";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeRmSync } from "../platform/fs_retry.js";
import { directTestsFor } from "./related_tests.js";

const project = (files: Record<string, string>, fn: (dir: string) => void): void => {
  const dir = mkdtempSync(join(tmpdir(), "purix-related-"));
  try {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(join(dir, path, ".."), { recursive: true });
      writeFileSync(join(dir, path), content);
    }
    fn(dir);
  } finally {
    safeRmSync(dir, { recursive: true, force: true });
  }
};

describe("directTestsFor", () => {
  it("finds a TypeScript test in test/ and leaves out one that only reaches the file through another", () => {
    project({
      "src/a.ts": "export const a = 1;\n",
      "src/b.ts": 'export { a } from "./a.js";\n',
      "test/a.test.ts": 'import { a } from "../src/a.js";\n',
      "test/b.test.ts": 'import { a } from "../src/b.js";\n',
    }, (dir) => expect(directTestsFor(["src/a.ts"], dir)).toEqual(["test/a.test.ts"]));
  });

  it("finds a Python test in tests/", () => {
    project({
      "pyproject.toml": "[project]\nname = 'x'\n",
      "src/totals.py": "def total():\n    return 0\n",
      "tests/test_totals.py": "from totals import total\n\ndef test_total():\n    assert total() == 0\n",
    }, (dir) => expect(directTestsFor(["src/totals.py"], dir)).toEqual(["tests/test_totals.py"]));
  });
});
