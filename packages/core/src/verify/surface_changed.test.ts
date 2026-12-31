import { describe, it } from "node:test";
import { expect } from "expect";
import { exportSurfaceChanged } from "./surface_changed.js";

const changed = (path: string, a: string, b: string) => exportSurfaceChanged(new Map([[path, a]]), [{ path, new_content: b }]);

describe("exportSurfaceChanged", () => {
  it("sees an added export", () => expect(changed("a.ts", "export function a() {}", "export function a() {}\nexport function b() {}")).toBe(true));
  it("sees a new required parameter", () => expect(changed("a.ts", "export function a() {}", "export function a(x: number) {}")).toBe(true));
  it("ignores a body change", () => expect(changed("a.ts", "export function a() { return 1; }", "export function a() { return 2; }")).toBe(false));
  it("sees a new public Python function", () => expect(changed("a.py", "def a():\n    pass\n", "def a():\n    pass\ndef b(x):\n    pass\n")).toBe(true));
  it("ignores a private Python helper", () => expect(changed("a.py", "def a():\n    pass\n", "def a():\n    pass\ndef _b():\n    pass\n")).toBe(false));
});
