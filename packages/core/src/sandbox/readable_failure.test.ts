import { describe, it } from "node:test";
import { expect } from "expect";
import { readableFailure } from "./readable_failure.js";

describe("readableFailure", () => {
  it("shows project paths and drops the pytest banner", () => {
    const text = "===== test session starts =====\nplatform linux -- Python 3.12\ncollected 1 item\n/tmp/purix-verify-x1/src/a.py:3: AssertionError";
    expect(readableFailure(text, "/tmp/purix-verify-x1")).toBe("src/a.py:3: AssertionError");
  });
});
