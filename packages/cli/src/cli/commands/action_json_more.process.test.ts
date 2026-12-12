// `--json` on `modify`, `create` and `change --steps` (WP-3.1 step 5, the three the first process test does not reach).
// Real CLI process, fake model, real tsc. The runner and the one-document check are the ones the other `--json` process test uses
// (lifecycle_harness.test.ts), not copies. Linux only; needs `git` on PATH.
// This is not a run against a real model.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { expect } from "expect";
import { ChangeResultDoc, CreateResultDoc, ModifyResultDoc } from "../json_schemas.js";
import { SAFE_BODY, makeProject, onlyDocument as only, runSeparate as run, startFakeModel, type FakeModel, type Project } from "./lifecycle_harness.test.js";

describe("--json: modify and change --steps", () => {
  let model: FakeModel;
  let p: Project;
  before(async () => {
    model = await startFakeModel(SAFE_BODY);
    p = await makeProject(model);
  });
  after(async () => {
    p.cleanup();
    await model.close();
  });

  const MODIFY = ["modify", "greet", "make greet return the greeting in lower case"];
  const steps = (file = "steps.json") => {
    writeFileSync(join(p.dir, file), JSON.stringify([{ id: "s1", operation: "modify", target: "greet", instruction: "Make the greeting shorter" }]));
    return file;
  };

  test("modify --dry-run --json: one dry_run document, the file is untouched, the diff is on stderr", async () => {
    const original = p.greet();
    const r = await run(p, [...MODIFY, "--dry-run", "--json"]);
    expect(ModifyResultDoc.parse(only(r.stdout))).toMatchObject({ schema: "purix.modify", state: "dry_run", dryRun: true, components: [], exitCode: 0 });
    expect(r.stderr).toContain("greet.ts");
    expect(p.greet()).toBe(original);
  });

  test("modify --json: applied, the component is named with its new version, and the exit code is 0", async () => {
    const original = p.greet();
    const r = await run(p, [...MODIFY, "--json"]);
    const doc = ModifyResultDoc.parse(only(r.stdout));
    expect(doc).toMatchObject({ schema: "purix.modify", state: "applied", dryRun: false, exitCode: 0 });
    expect(doc.components).toHaveLength(1);
    expect(doc.components[0]).toMatchObject({ id: "greet", action: "updated" });
    expect(doc.components[0]!.version).toBeGreaterThan(1);
    expect(p.greet()).not.toBe(original);
    expect(r.status).toBe(0);
    await run(p, ["undo", "greet"]);
    expect(p.greet()).toBe(original);
  });

  test("modify --json on a component that does not exist: one failed document, exit code 1, nothing changed", async () => {
    const original = p.greet();
    const r = await run(p, ["modify", "no-such-component", "do something", "--json"]);
    const doc = ModifyResultDoc.parse(only(r.stdout));
    expect(doc).toMatchObject({ state: "failed", components: [] });
    expect(doc.exitCode).not.toBe(0);
    expect(r.status).toBe(doc.exitCode);
    expect(p.greet()).toBe(original);
  });

  test("change --steps --dry-run --json: one dry_run document and nothing written", async () => {
    const original = p.greet();
    const r = await run(p, ["change", "--steps", steps(), "--dry-run", "--json"]);
    expect(ChangeResultDoc.parse(only(r.stdout))).toMatchObject({ schema: "purix.change", state: "dry_run", dryRun: true, components: [], exitCode: 0 });
    expect(r.stderr).toContain("Change set: 1 step");
    expect(p.greet()).toBe(original);
  });

  test("change --steps --json: applied, the document names the component, undo of the set restores the file", async () => {
    const original = p.greet();
    const r = await run(p, ["change", "--steps", steps(), "--json"]);
    const doc = ChangeResultDoc.parse(only(r.stdout));
    expect(doc).toMatchObject({ state: "applied", exitCode: 0 });
    expect(doc.components.map((c) => c.id)).toEqual(["greet"]);
    const id = /Change set (cs_[A-Za-z0-9-]+)/.exec(r.stderr)?.[1];
    expect(id).toBeDefined();
    expect(p.greet()).not.toBe(original);
    await run(p, ["undo", id!]);
    expect(p.greet()).toBe(original);
  });

  test("change --steps --json with a file that does not exist: a failed document, exit 1, no model call", async () => {
    const calls = model.calls.length;
    const r = await run(p, ["change", "--steps", "nope.json", "--json"]);
    expect(ChangeResultDoc.parse(only(r.stdout))).toMatchObject({ state: "failed", components: [], exitCode: 1 });
    expect(r.stderr).toContain('The steps file "nope.json" does not exist');
    expect(model.calls.length).toBe(calls);
  });
});

describe("--json: create", () => {
  // `purix create` starts with a preflight that wants Purix's own TypeScript toolchain (`purix tools install typescript`, which needs the
  // network). This harness does not have it, so the success path of `create --json` cannot be driven here and is NOT covered. What can be
  // pinned is the stop: it must still be one document, and nothing may be written or sent to the model.
  let model: FakeModel;
  let p: Project;
  before(async () => {
    model = await startFakeModel(SAFE_BODY);
    p = await makeProject(model);
  });
  after(async () => {
    p.cleanup();
    await model.close();
  });

  test("create --json that stops in the preflight: one failed document, exit 1, nothing written, no model call", async () => {
    const calls = model.calls.length;
    const r = await run(p, ["create", "widget", "--json"]);
    expect(CreateResultDoc.parse(only(r.stdout))).toMatchObject({ schema: "purix.create", state: "failed", dryRun: false, components: [], exitCode: 1 });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("Nothing was sent to the model and nothing was written.");
    expect(() => readFileSync(join(p.dir, "widget.ts"))).toThrow();
    expect(model.calls.length).toBe(calls);
  });

  test("create --dry-run --json stops the same way and says it was a dry run", async () => {
    const r = await run(p, ["create", "widget", "--dry-run", "--json"]);
    expect(CreateResultDoc.parse(only(r.stdout))).toMatchObject({ state: "failed", dryRun: true, components: [], exitCode: 1 });
  });
});
