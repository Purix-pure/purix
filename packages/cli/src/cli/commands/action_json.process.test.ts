// `--json` on change, undo, delete and approve --list; refusals of approve and deny on stderr. Real CLI process, fake model.
import { after, before, describe, test } from "node:test";
import { expect } from "expect";
import { ActionResultDoc, ApproveListDoc } from "../json_schemas.js";
import { SAFE_BODY, makeProject, onlyDocument as only, runSeparate as run, startFakeModel, type FakeModel, type Project } from "./lifecycle_harness.test.js";

const CHANGE = ["change", "make greet return the greeting in lower case", "--component", "greet"];

describe("--json results of the commands that act", () => {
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

  test("change: dry run, then applied, then undo; the diff goes to stderr", async () => {
    const original = p.greet();
    const dry = await run(p, [...CHANGE, "--dry-run", "--json"]);
    expect(ActionResultDoc.parse(only(dry.stdout))).toMatchObject({ schema: "purix.change", state: "dry_run", components: [], exitCode: 0 });
    expect(p.greet()).toBe(original);

    const applied = await run(p, [...CHANGE, "--json"]);
    expect(ActionResultDoc.parse(only(applied.stdout))).toMatchObject({ state: "applied", components: [{ id: "greet", action: "updated" }] });
    expect(applied.stderr).toContain("greet.ts");
    expect(p.greet()).not.toBe(original);

    const undone = await run(p, ["undo", "greet", "--json"]);
    expect(ActionResultDoc.parse(only(undone.stdout))).toMatchObject({ schema: "purix.undo", state: "applied" });
    expect(p.greet()).toBe(original);
  });

  test("delete with nobody to answer: not_applied", async () => {
    const r = await run(p, ["delete", "greet", "--json"], "");
    expect(ActionResultDoc.parse(only(r.stdout))).toMatchObject({ schema: "purix.delete", state: "not_applied", components: [] });
  });

  test("approve --list --json, and a bad combination writes nothing", async () => {
    const list = await run(p, ["approve", "--list", "--json"], "");
    expect(ApproveListDoc.parse(only(list.stdout)).requests).toEqual([]);
    const bad = await run(p, ["approve", "apr-000000000000", "--json"], "");
    expect(bad.status).toBe(2);
    expect(bad.stdout).toBe("");
  });

  test("deny without a terminal refuses on stderr", async () => {
    const r = await run(p, ["deny", "apr-000000000000"], "");
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("needs a person at a terminal");
  });
});
