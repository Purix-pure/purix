// S2.7: how Python manifests are read. Every case below was run against the code BEFORE the fix (probe on 2026-11-27): the first four
// failed (a `git+https://` line became a lookup of the PyPI name "git", a bare `https://...whl` line a lookup of "https", a trailing `\`
// from a --hash continuation hid the pinned version, and `zope.interface` and `zope_interface` were two different keys).
// Pure parsing, no network, Linux only.
import { describe, test } from "node:test";
import { expect } from "expect";
import { manifestDelta } from "./dep_delta.js";

const names = (text: string, file = "requirements.txt"): string[] => manifestDelta(file, undefined, text).pairs.map((p) => p.name);
const pair = (text: string, name: string, file = "requirements.txt") => manifestDelta(file, undefined, text).pairs.find((p) => p.name === name);

describe("requirements.txt", () => {
  test("a VCS, URL or path requirement is not a registry name: it makes no pair at all", () => {
    const text = [
      "git+https://github.com/x/y.git#egg=y",
      "https://example.com/pkg-1.0-py3-none-any.whl",
      "http://example.com/other.tar.gz",
      "git+ssh://git@github.com/x/z.git",
      "./local/pkg",
      "../up/pkg",
      "~/home/pkg",
      "C:\\wheels\\pkg-1.0.whl",
      "file:///tmp/pkg.whl",
      "-e git+https://github.com/x/e.git#egg=e",
      "-e .",
      "requests==2.0",
    ].join("\n");
    expect(names(text)).toEqual(["requests"]);
  });

  test("`name @ url` keeps its name but is not a registry spec", () => {
    const p = pair("my_pkg @ https://example.com/my_pkg.zip\n", "my-pkg");
    expect(p?.spec).toMatch(/^@ https:/);
  });

  test("a trailing backslash from a --hash continuation does not hide the pinned version", () => {
    const p = pair("requests==2.0 \\\n    --hash=sha256:abc \\\n    --hash=sha256:def\n", "requests");
    expect(p?.version).toBe("2.0");
    expect(p?.spec).toBe("==2.0");
  });

  test("names are normalised the PEP 503 way: case, and runs of - _ . become one -", () => {
    expect(names("zope.interface==5.0\nZope_Interface==5.0\nFlask__Cors>=3\nruamel.yaml.clib\n")).toEqual(["zope-interface", "flask-cors", "ruamel-yaml-clib"]);
  });

  test("extras, markers, comments, ranges and options are handled", () => {
    const text = [
      "# a comment",
      "requests[security,socks]>=2.0  # trailing",
      'Django==4.2.1 ; python_version >= "3.9"',
      "numpy",
      "pandas>=1,<2",
      "-r other.txt",
      "--index-url https://example.com/simple",
      "--hash=sha256:abc",
      "",
    ].join("\r\n");
    expect(names(text)).toEqual(["requests", "django", "numpy", "pandas"]);
    expect(pair(text, "django")?.version).toBe("4.2.1");
    expect(pair(text, "numpy")?.spec).toBe("(unpinned)");
    expect(pair(text, "pandas")?.spec).toBe(">=1,<2");
  });
});

describe("pyproject.toml", () => {
  test("PEP 621 and Poetry names are normalised the same way", () => {
    const pep = '[project]\nname = "x"\ndependencies = ["Zope.Interface>=5", "typing_extensions"]\n';
    expect(names(pep, "pyproject.toml")).toEqual(["zope-interface", "typing-extensions"]);
    const poetry = '[tool.poetry.dependencies]\npython = "^3.10"\nRuamel.Yaml = "^0.18"\n';
    expect(names(poetry, "pyproject.toml")).toEqual(["ruamel-yaml"]);
  });
});
