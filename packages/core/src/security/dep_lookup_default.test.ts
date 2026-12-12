// S2.4: the package-existence default, behind ONE constant (PACKAGE_EXISTENCE_ON_BY_DEFAULT in dep_lookup_setting.ts), shipped false because
// decision D7 is not ratified. These tests pass the flag in, so both settings are exercised without editing the constant. Pure, no network.
import { describe, test, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeRmSync } from "../platform/fs_retry.js";
import { PACKAGE_EXISTENCE_ON_BY_DEFAULT, existenceOnByDefault, setLookupSetting } from "./dep_lookup_setting.js";
import { lookupModeFrom } from "./dep_lookup.js";

describe("the shipped default", () => {
  test("is OFF until decision D7 is ratified; flipping it is one deliberate edit and this test is the guard that says so", () => {
    expect(PACKAGE_EXISTENCE_ON_BY_DEFAULT).toBe(false);
  });
});

describe("existenceOnByDefault", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "purix-lookup-default-")); });
  afterEach(() => safeRmSync(dir, { recursive: true, force: true }));

  test("flag off: never, whatever is stored", () => {
    expect(existenceOnByDefault({}, dir, false)).toBe(false);
    setLookupSetting("off", dir);
    expect(existenceOnByDefault({}, dir, false)).toBe(false);
  });

  test("flag on: only when nothing has been decided and it is not CI", () => {
    expect(existenceOnByDefault({}, dir, true)).toBe(true);
    expect(existenceOnByDefault({ CI: "true" }, dir, true)).toBe(false);
    expect(existenceOnByDefault({ CI: "0" }, dir, true)).toBe(true);
  });

  test("flag on: an explicit answer decides, so a person who said no is never switched on, and one who said yes is not 'default'", () => {
    setLookupSetting("off", dir);
    expect(existenceOnByDefault({}, dir, true)).toBe(false);
    setLookupSetting("on", dir);
    expect(existenceOnByDefault({}, dir, true)).toBe(false);
  });
});

describe("lookupModeFrom with the default", () => {
  test("flag off or omitted: nothing decided still means nothing is looked up (today's behaviour)", () => {
    expect(lookupModeFrom(undefined, false)).toEqual({ osv: false, registry: false });
    expect(lookupModeFrom("", false, false)).toEqual({ osv: false, registry: false });
  });

  test("flag on: nothing decided turns on the EXISTENCE check only; advisories (OSV) stay off", () => {
    expect(lookupModeFrom(undefined, false, true)).toEqual({ osv: false, registry: true });
  });

  test("the variable always wins, including a value that turns everything off", () => {
    expect(lookupModeFrom("off", false, true)).toEqual({ osv: false, registry: false });
    expect(lookupModeFrom("osv", false, true)).toEqual({ osv: true, registry: false });
    expect(lookupModeFrom("all", false, true)).toEqual({ osv: true, registry: true });
  });

  test("a stored 'on' still means both, a stored 'off' is not turned on by the default (the caller passes defaultOn=false then)", () => {
    expect(lookupModeFrom(undefined, true, true)).toEqual({ osv: true, registry: true });
    expect(lookupModeFrom(undefined, false, false)).toEqual({ osv: false, registry: false });
  });
});
