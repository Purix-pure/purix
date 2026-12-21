// C1: the receipt says which way the edit was made; a change recorded before the field existed says "not recorded".
import { describe, it } from "node:test";
import { expect } from "expect";
import { editPathWords } from "./pages";

describe("editPathWords", () => {
  it("names each path in plain words and never guesses for an old change", () => {
    expect(editPathWords({ editPath: "agent_edit" })).toContain("agent's own edit");
    expect(editPathWords({ editPath: "agent_edit" })).toContain("no model call");
    expect(editPathWords({ editPath: "purix_model" })).toContain("Purix's own model call");
    expect(editPathWords({ editPath: null })).toBe("not recorded");
    expect(editPathWords({})).toBe("not recorded");
    expect(editPathWords({ editPath: "something_new" })).toBe("not recorded");
  });
});
