import { test } from "node:test";
import assert from "node:assert/strict";
import { subtract } from "./broken_test_fixture.js";

// This file fails on purpose. The conformance harness never runs it where it is committed: it copies the fixtures to
// <workRoot>/.purix/tmp/conformance/<lang>/ first (prepareRuntimeWorkspace in ../../run.ts) and runs the copy, expecting the failure.
// A bare `node --test` from the repository root, though, finds the committed file (src/ and the dist/ copy that
// scripts/copy-fixtures.mjs makes) and would report it as a real failure. So the test skips itself only when it runs from a
// path inside language/conformance/fixtures/, and never in the harness's copy. process.argv[1] is the test file's own path.
const committedCopy = /[\\/]language[\\/]conformance[\\/]fixtures[\\/]/.test(process.argv[1] ?? "");

test("subtract — intentionally wrong expectation", { skip: committedCopy ? "deliberately failing conformance fixture; only the conformance harness's copy runs" : false }, () => {
  // Deliberately wrong: 5 - 3 is 2, not 10. This must fail.
  assert.strictEqual(subtract(5, 3), 10);
});
