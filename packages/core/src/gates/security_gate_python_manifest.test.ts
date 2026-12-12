// S2.7: the look-alike check for Python manifests (requirements.txt, pyproject.toml). REPORT-ONLY: every finding is Medium, and the policy
// blocks only Critical and High, so this check cannot stop a change. It stays report-only until its false-positive rate has been measured
// on real names (scripts/typosquat-names-pypi.ts measure) and someone decides to raise it; the measured numbers are in the handoff.
// Pure text in, findings out. No network, no registry call, Linux only.
import { describe, test } from "node:test";
import { expect } from "expect";
import { runSecurityGate } from "./security_gate.js";
import { POPULAR_PYPI_NAMES } from "./popular_pypi_names.js";

const find = (path: string, content: string) => runSecurityGate([{ path, content }]).findings.filter((f) => f.category === "Typosquatting Risk");

describe("Python look-alike check", () => {
  test("a one-edit look-alike of a popular package is reported, Medium, saying it is report-only and not a registry lookup", () => {
    for (const bad of ["reqeusts", "requestss", "numpyy", "pandsa", "pyyaaml", "djanggo", "urllib33"]) {
      const f = find("requirements.txt", `${bad}==1.0.0\n`);
      expect(f.length).toBe(1);
      expect(f[0]!.severity).toBe("Medium");
      expect(f[0]!.message).toContain(`"${bad}"`);
      expect(f[0]!.message).toMatch(/report only|not a registry lookup/i);
    }
  });

  test("the popular package itself, in any spelling, is not reported", () => {
    const text = ["requests==2.0", "Requests", "NumPy>=1", "PyYAML", "typing_extensions", "Django==4.2", "python.dateutil"].join("\n");
    expect(find("requirements.txt", text)).toEqual([]);
  });

  test("a name on the popular list is never reported even when it is one edit from another popular name", () => {
    expect(POPULAR_PYPI_NAMES.has("requests")).toBe(true);
    expect(POPULAR_PYPI_NAMES.size).toBeGreaterThan(4000);
    // `request` is a real package one edit from `requests`.
    expect(POPULAR_PYPI_NAMES.has("request") ? find("requirements.txt", "request==1.0\n") : []).toEqual([]);
  });

  test("names are compared in PEP 503 form, so a different spelling of a look-alike is still caught", () => {
    expect(find("requirements.txt", "Reqeusts==1\n").length).toBe(1);
    expect(find("requirements.txt", "py_yml==1\n").length).toBe(0); // 2 edits and short: not reported
  });

  test("pyproject.toml: PEP 621 and Poetry dependencies are checked", () => {
    expect(find("pyproject.toml", '[project]\nname = "x"\ndependencies = ["reqeusts>=2", "numpy"]\n').length).toBe(1);
    expect(find("pyproject.toml", '[tool.poetry.dependencies]\npython = "^3.10"\npandsa = "^2"\n').length).toBe(1);
  });

  test("a URL, VCS or path requirement is not compared, and `name @ url` is not compared either", () => {
    const text = ["git+https://github.com/x/reqeusts.git#egg=reqeusts", "https://example.com/numpyy-1.0.whl", "reqeusts @ https://example.com/r.zip"].join("\n");
    expect(find("requirements.txt", text)).toEqual([]);
  });

  test("a file with ten thousand dependencies is checked and still answers", () => {
    const text = Array.from({ length: 10_000 }, (_, i) => `somepackage${i}==1.0.0`).join("\n");
    const t = Date.now();
    find("requirements.txt", text);
    expect(Date.now() - t).toBeLessThan(10_000);
  });

  test("other file names are not read as Python manifests, and the npm check is unchanged", () => {
    expect(find("notes.txt", "reqeusts==1\n")).toEqual([]);
    expect(find("package.json", JSON.stringify({ dependencies: { loadash: "1.0.0" } })).length).toBeGreaterThan(0);
  });

  test("it never blocks: nothing it reports is Critical or High", () => {
    const f = find("requirements.txt", "reqeusts\nnumpyy\npandsa\n");
    expect(f.length).toBe(3);
    expect(f.every((x) => x.severity === "Medium")).toBe(true);
  });
});
