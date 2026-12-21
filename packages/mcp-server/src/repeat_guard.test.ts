// packages/mcp-server/src/repeat_guard.test.ts
//
// The repeat guard on its own, with a fake clock: what it remembers, for how long, and when it says stop.
// Tested on Linux against simulated calls. It has not been run inside a real agent.
import { describe, test, afterEach } from "node:test";
import { expect } from "expect";
import { createRepeatGuard, hashFiles, maxIdenticalCalls, repeatKey } from "./repeat_guard";

const MIN = 60 * 1000;

function clock() {
  let t = 1_000_000;
  return { now: () => t, advance: (ms: number) => { t += ms; } };
}

describe("repeatKey and hashFiles", () => {
  test("the same words on the same files give the same key; a changed byte or other words give another", () => {
    const f = [{ path: "a.ts", content: "one" }];
    const h = hashFiles(f);
    expect(repeatKey("preview", "c", "Raise the  limit", h)).toBe(repeatKey("preview", "c", "raise the limit", h));
    expect(repeatKey("preview", "c", "raise the limit", h)).not.toBe(repeatKey("preview", "c", "raise the limit", hashFiles([{ path: "a.ts", content: "two" }])));
    expect(repeatKey("preview", "c", "raise the limit", h)).not.toBe(repeatKey("preview", "c", "lower the limit", h));
    expect(repeatKey("preview", "c", "raise the limit", h)).not.toBe(repeatKey("apply", "c", "raise the limit", h));
  });
  test("the file order does not matter, a different set of files does", () => {
    const a = { path: "a.ts", content: "1" };
    const b = { path: "b.ts", content: "2" };
    expect(hashFiles([a, b])).toBe(hashFiles([b, a]));
    expect(hashFiles([a, b])).not.toBe(hashFiles([a]));
  });
});

describe("createRepeatGuard", () => {
  const saved = process.env.PURIX_MCP_MAX_IDENTICAL_CALLS;
  afterEach(() => {
    if (saved === undefined) delete process.env.PURIX_MCP_MAX_IDENTICAL_CALLS;
    else process.env.PURIX_MCP_MAX_IDENTICAL_CALLS = saved;
  });

  test("a request never seen before runs", () => {
    const g = createRepeatGuard(clock().now);
    expect(g.check("k", "preview", "purix_change").kind).toBe("run");
  });

  test("a finished preview is served once with the diff, then the same request is stopped without it", () => {
    const g = createRepeatGuard(clock().now);
    expect(g.check("k", "preview", "purix_change").kind).toBe("run");
    g.rememberPreview("k", "Dry run — DIFF-BODY");
    const second = g.check("k", "preview", "purix_change");
    expect(second.kind).toBe("answer");
    if (second.kind !== "answer") return;
    expect(second.status).toBe("dry_run");
    expect(second.text).toContain("DIFF-BODY");
    expect(second.text).toContain("Do not call it again");
    expect(second.text).toContain("WITHOUT dryRun");
    const third = g.check("k", "preview", "purix_change");
    expect(third.kind).toBe("answer");
    if (third.kind !== "answer") return;
    expect(third.status).toBe("refused");
    expect(third.text).toContain("Stopped");
    expect(third.text).not.toContain("DIFF-BODY");
  });

  test("with no stored preview (the earlier call failed) a repeat runs again, up to the limit, then stops", () => {
    const g = createRepeatGuard(clock().now);
    expect(maxIdenticalCalls()).toBe(3);
    for (let i = 0; i < 3; i++) expect(g.check("k", "apply", "purix_change").kind).toBe("run");
    const fourth = g.check("k", "apply", "purix_change");
    expect(fourth.kind).toBe("answer");
    if (fourth.kind !== "answer") return;
    expect(fourth.status).toBe("refused");
    expect(fourth.text).toContain("tried 3 times");
    expect(fourth.text).toContain("PURIX_MCP_MAX_IDENTICAL_CALLS");
  });

  test("the limit can be raised by the operator, and a bad value falls back to the default", () => {
    process.env.PURIX_MCP_MAX_IDENTICAL_CALLS = "5";
    const g = createRepeatGuard(clock().now);
    for (let i = 0; i < 5; i++) expect(g.check("k", "apply", "t").kind).toBe("run");
    expect(g.check("k", "apply", "t").kind).toBe("answer");
    for (const bad of ["0", "-2", "abc", ""]) {
      process.env.PURIX_MCP_MAX_IDENTICAL_CALLS = bad;
      expect(maxIdenticalCalls()).toBe(3);
    }
  });

  test("two different requests do not share a count", () => {
    const g = createRepeatGuard(clock().now);
    for (let i = 0; i < 3; i++) g.check("a", "apply", "t");
    expect(g.check("a", "apply", "t").kind).toBe("answer");
    expect(g.check("b", "apply", "t").kind).toBe("run");
  });

  test("a decline is remembered for ten minutes and answers without running; the other mode is untouched", () => {
    const c = clock();
    const g = createRepeatGuard(c.now);
    expect(g.check("k", "apply", "purix_change").kind).toBe("run");
    g.rememberDecline("k");
    c.advance(2 * MIN);
    const again = g.check("k", "apply", "purix_change");
    expect(again.kind).toBe("answer");
    if (again.kind !== "answer") return;
    expect(again.status).toBe("refused");
    expect(again.text).toContain("declined this exact request 2 minutes ago");
    expect(again.text).toContain("Do not call purix_change");
    // A preview of the same words is a different request (repeatKey puts the mode in the key), so a decline of the real thing does not block it.
    expect(g.check(repeatKey("preview", "c", "x", "h"), "preview", "purix_change").kind).toBe("run");
    c.advance(9 * MIN);
    expect(g.check("k", "apply", "purix_change").kind).toBe("run");
  });

  test("counts and previews are forgotten after 30 minutes", () => {
    const c = clock();
    const g = createRepeatGuard(c.now);
    g.check("k", "preview", "t");
    g.rememberPreview("k", "OLD");
    g.check("k", "preview", "t");
    c.advance(31 * MIN);
    expect(g.check("k", "preview", "t").kind).toBe("run");
    // Back to one attempt, so three more are allowed again.
    expect(g.check("k", "preview", "t").kind).toBe("run");
  });

  test("what it keeps is bounded", () => {
    const g = createRepeatGuard(clock().now);
    for (let i = 0; i < 1000; i++) {
      g.check(`k${i}`, "preview", "t");
      g.rememberPreview(`k${i}`, "x");
      g.rememberDecline(`k${i}`);
    }
    // The oldest are gone, the newest are still there.
    expect(g.check("k0", "preview", "t").kind).toBe("run");
    expect(g.check("k999", "preview", "t").kind).toBe("answer");
  });
});
