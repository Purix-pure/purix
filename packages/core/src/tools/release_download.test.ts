// Round 6, S6.11: the real `Downloader` for release-binary installs, against real local HTTP servers (no stubbed fetch).
// Pinned: it follows a redirect to another origin (a second local port stands in for the release CDN); it stops at the size the catalog
// lock pins, both by the announced length and by the bytes actually received; a hung server ends at the deadline; a cut connection, a 404
// and a closed port come back as plain failures; and a proxy variable that this Node would ignore is named in the message.
import "../test-support/isolated_home.js"; // S1.7: keep this first; it gives this file an empty home folder when run outside the repo runner
import { afterEach, describe, it } from "node:test";
import { expect } from "expect";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { networkDownloader, proxyAdvice } from "./release_download.js";
import { hashLockFiles } from "./catalog.js";
import { installTool, locateTool } from "./broker.js";
import { setDefaultDownloader } from "./release_install.js";
import { fixedGate, memoryAudit, tempProject } from "./test_helpers.js";
import type { CatalogEntry } from "./types.js";

const servers: Server[] = [];
afterEach(() => { for (const s of servers.splice(0)) s.close(); setDefaultDownloader(undefined); });
async function listen(handler: (url: string, res: ServerResponse) => void): Promise<string> {
  const s = createServer((req, res) => handler(req.url ?? "", res));
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}
const tmp = () => mkdtempSync(join(tmpdir(), "purix-dl-"));
const PROGRAM = Buffer.from("#!/bin/sh\necho purix-demo-tool 1.0\n");
const sha = (b: Buffer): string => createHash("sha256").update(b).digest("hex");

describe("networkDownloader", () => {
  it("downloads a file, following a redirect to another origin", async () => {
    const cdn = await listen((_u, res) => { res.writeHead(200, { "content-length": String(PROGRAM.length) }).end(PROGRAM); });
    const front = await listen((_u, res) => { res.writeHead(302, { location: `${cdn}/asset` }).end(); });
    const dir = tmp();
    try {
      const r = await networkDownloader.download(`${front}/rel`, join(dir, "f"), { maxBytes: PROGRAM.length, deadlineMs: 5000 });
      expect(r).toEqual({ ok: true, bytes: PROGRAM.length });
      expect(readFileSync(join(dir, "f")).equals(PROGRAM)).toBe(true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("refuses at once when the announced length is over the pinned size, and writes nothing", async () => {
    const base = await listen((_u, res) => { res.writeHead(200, { "content-length": "100000" }); res.write("x"); });
    const dir = tmp();
    try {
      const r = await networkDownloader.download(`${base}/big`, join(dir, "f"), { maxBytes: 1000, deadlineMs: 5000 });
      expect(r.ok).toBe(false);
      if (!r.ok) { expect(r.kind).toBe("too_large"); expect(r.message).toContain("1000"); }
      expect(existsSync(join(dir, "f")) ? statSync(join(dir, "f")).size : 0).toBe(0);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("stops at the pinned size when the server sends no length (chunked) and keeps sending", async () => {
    let wrote = 0;
    const base = await listen((_u, res) => {
      res.writeHead(200);
      const t = setInterval(() => { if (!res.write(Buffer.alloc(4096, 1))) return; wrote += 4096; if (wrote > 5_000_000) clearInterval(t); }, 1);
      res.on("close", () => clearInterval(t));
    });
    const dir = tmp();
    try {
      const r = await networkDownloader.download(`${base}/endless`, join(dir, "f"), { maxBytes: 10_000, deadlineMs: 5000 });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.kind).toBe("too_large");
      expect(statSync(join(dir, "f")).size).toBeLessThanOrEqual(10_000 + 65536);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("ends at the deadline when the server never answers", async () => {
    const base = await listen(() => { /* never answers */ });
    const dir = tmp();
    try {
      const t0 = Date.now();
      const r = await networkDownloader.download(`${base}/hang`, join(dir, "f"), { maxBytes: 1000, deadlineMs: 300 });
      expect(Date.now() - t0).toBeLessThan(3000);
      expect(r.ok).toBe(false);
      if (!r.ok) { expect(r.kind).toBe("network"); expect(r.message).toMatch(/deadline|timed out|too long/i); }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("ends at the deadline when the server sends part of the file and stalls", async () => {
    const base = await listen((_u, res) => { res.writeHead(200, { "content-length": "1000" }); res.write("abc"); });
    const dir = tmp();
    try {
      const r = await networkDownloader.download(`${base}/stall`, join(dir, "f"), { maxBytes: 1000, deadlineMs: 400 });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.kind).toBe("network");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("reports a cut connection, a 404 and a closed port as network failures", async () => {
    const cut = await listen((_u, res) => { res.writeHead(200, { "content-length": "1000" }); res.write("abc"); setTimeout(() => res.destroy(), 20); });
    const gone = await listen((_u, res) => { res.writeHead(404).end("no"); });
    const closed = await listen(() => {}); servers.pop()!.close();
    const dir = tmp();
    try {
      const a = await networkDownloader.download(`${cut}/x`, join(dir, "a"), { maxBytes: 1000, deadlineMs: 3000 });
      const b = await networkDownloader.download(`${gone}/x`, join(dir, "b"), { maxBytes: 1000, deadlineMs: 3000 });
      const c = await networkDownloader.download(`${closed}/x`, join(dir, "c"), { maxBytes: 1000, deadlineMs: 3000 });
      for (const r of [a, b, c]) { expect(r.ok).toBe(false); if (!r.ok) expect(r.kind).toBe("network"); }
      if (!b.ok) expect(b.message).toContain("404");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("refuses a redirect from the pinned address down to plain http on a public host", async () => {
    const base = await listen((_u, res) => { res.writeHead(302, { location: "http://example.com/x" }).end(); });
    const dir = tmp();
    try {
      const r = await networkDownloader.download(`${base}/x`, join(dir, "f"), { maxBytes: 1000, deadlineMs: 3000 });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.message).toMatch(/refused|unencrypted/i);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("proxyAdvice", () => {
  it("says nothing when no proxy variable is set", () => {
    expect(proxyAdvice({}, "22.23.5")).toBeUndefined();
  });
  it("says nothing when Node was told to use the proxy variables", () => {
    expect(proxyAdvice({ HTTPS_PROXY: "http://p:3128", NODE_USE_ENV_PROXY: "1" }, "22.23.5")).toBeUndefined();
  });
  it("names NODE_USE_ENV_PROXY when a proxy is set and this Node supports it but it is off", () => {
    expect(proxyAdvice({ https_proxy: "http://p:3128" }, "22.23.5")).toMatch(/NODE_USE_ENV_PROXY=1/);
    expect(proxyAdvice({ HTTPS_PROXY: "http://p:3128" }, "24.5.0")).toMatch(/NODE_USE_ENV_PROXY=1/);
  });
  it("says Node must be upgraded when it is too old to read the variables at all", () => {
    expect(proxyAdvice({ HTTPS_PROXY: "http://p:3128" }, "22.13.0")).toMatch(/22\.21/);
    expect(proxyAdvice({ HTTPS_PROXY: "http://p:3128" }, "24.0.0")).toMatch(/24\.5/);
  });
});

describe("the default door of installReleaseBinary", () => {
  it("installs through a redirect with no injected downloader, hash and size checked", async () => {
    const cdn = await listen((_u, res) => { res.writeHead(200, { "content-length": String(PROGRAM.length) }).end(PROGRAM); });
    const front = await listen((_u, res) => { res.writeHead(302, { location: `${cdn}/asset` }).end(); });
    const key = `linux-${process.arch === "arm64" ? "arm64" : "x64"}`;
    const files = { "release.lock.json": JSON.stringify({ schema: 1, assets: { [key]: { url: `${front}/demobin`, sha256: sha(PROGRAM), size: PROGRAM.length, archive: "raw" } } }, null, 2) + "\n" };
    const entry: CatalogEntry = {
      id: "demobin", displayName: "DemoBin", description: "demo", group: "maintenance", capabilities: ["code-scan"], languages: ["typescript"],
      platforms: ["linux", "darwin", "win32"], method: "release-binary", package: "demobin", version: "1.0.0", bin: "demobin", license: "MIT",
      releasedAt: "2024-01-01T00:00:00.000Z", priority: 10, files, lockSha256: hashLockFiles(files),
    };
    const t = tempProject();
    try {
      const d = { baseDir: t.dir, catalog: [entry], platform: "linux" as const, arch: process.arch === "arm64" ? "arm64" : "x64", audit: memoryAudit(), consent: fixedGate(true), now: () => new Date("2026-11-29T00:00:00Z") };
      const r = await installTool(d, "demobin");
      expect(r.ok).toBe(true);
      expect(locateTool(d, "demobin")?.source).toBe("purix");
    } finally { t.cleanup?.(); }
  });

  it("with nothing listening, refuses with download-failed and installs nothing", async () => {
    const closed = await listen(() => {}); servers.pop()!.close();
    const key = `linux-${process.arch === "arm64" ? "arm64" : "x64"}`;
    const files = { "release.lock.json": JSON.stringify({ schema: 1, assets: { [key]: { url: `${closed}/demobin`, sha256: sha(PROGRAM), size: PROGRAM.length, archive: "raw" } } }, null, 2) + "\n" };
    const entry: CatalogEntry = {
      id: "demobin", displayName: "DemoBin", description: "demo", group: "maintenance", capabilities: ["code-scan"], languages: ["typescript"],
      platforms: ["linux", "darwin", "win32"], method: "release-binary", package: "demobin", version: "1.0.0", bin: "demobin", license: "MIT",
      releasedAt: "2024-01-01T00:00:00.000Z", priority: 10, files, lockSha256: hashLockFiles(files),
    };
    const t = tempProject();
    try {
      const d = { baseDir: t.dir, catalog: [entry], platform: "linux" as const, arch: process.arch === "arm64" ? "arm64" : "x64", audit: memoryAudit(), consent: fixedGate(true), now: () => new Date("2026-11-29T00:00:00Z") };
      const r = await installTool(d, "demobin");
      expect(r.ok).toBe(false);
      if (!r.ok) expect(JSON.stringify(r)).toContain("download-failed");
      expect(locateTool(d, "demobin")).toBeFalsy();
    } finally { t.cleanup?.(); }
  });
});
