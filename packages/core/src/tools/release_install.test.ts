// Round 5, S4.10: the release-binary install method, against a real local HTTP server and real archives.
// Pinned here: the sha256 and size in the catalog lock are checked by Purix itself; a wrong hash, a short or long download and a cut-off
// connection each refuse the install and leave no program behind; only the one pinned member is read and it must be a plain file; a path
// that tries to leave the folder has nothing to write to; no PATH search; the same consent flow as the other methods.
import "../test-support/isolated_home.js"; // S1.7: keep this first; it gives this file an empty home folder when run outside the repo runner
import { describe, it, afterEach } from "node:test";
import { expect } from "expect";
import { createServer, get as httpGet, type Server } from "node:http";
import { createWriteStream } from "node:fs";
import { setDefaultDownloader, type Downloader } from "./release_install.js";
import type { AddressInfo } from "node:net";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateRawSync, gzipSync } from "node:zlib";
import { hashLockFiles, validateEntry } from "./catalog.js";
import { installTool, locateTool } from "./broker.js";
import { fixedGate, memoryAudit, tempProject } from "./test_helpers.js";
import { extractTarGzMember, extractZipMember } from "./release_unpack.js";
import type { CatalogEntry, ReleaseAsset } from "./types.js";

const PROGRAM = Buffer.from("#!/bin/sh\necho purix-demo-tool 1.0\n");
const sha = (b: Buffer): string => createHash("sha256").update(b).digest("hex");

function tar(entries: { name: string; data?: Buffer; type?: string; link?: string }[]): Buffer {
  const blocks: Buffer[] = [];
  for (const e of entries) {
    const data = e.data ?? Buffer.alloc(0);
    const h = Buffer.alloc(512);
    h.write(e.name, 0, 100, "utf8");
    h.write("0000755\0", 100);
    h.write("0000000\0", 108);
    h.write("0000000\0", 116);
    h.write(data.length.toString(8).padStart(11, "0") + "\0", 124);
    h.write("00000000000\0", 136);
    h.write("        ", 148);
    h.write(e.type ?? "0", 156);
    if (e.link) h.write(e.link, 157, 100, "utf8");
    h.write("ustar\0", 257);
    h.write("00", 263);
    let sum = 0;
    for (const x of h) sum += x;
    h.write(sum.toString(8).padStart(6, "0") + "\0 ", 148);
    blocks.push(h, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return Buffer.concat(blocks);
}

function zip(entries: { name: string; data: Buffer; deflate?: boolean; symlink?: boolean }[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name);
    const comp = e.deflate ? deflateRawSync(e.data) : e.data;
    const crc = crc32(e.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0, 6); local.writeUInt16LE(e.deflate ? 8 : 0, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(e.data.length, 22); local.writeUInt16LE(name.length, 26);
    parts.push(local, name, comp);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE((3 << 8) | 20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(e.deflate ? 8 : 0, 10);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(e.data.length, 24); c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(((e.symlink ? 0o120777 : 0o100755) << 16) >>> 0, 38); c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

let server: Server | undefined;
afterEach(() => { server?.close(); server = undefined; });

/** Serves `routes` (path -> body). `mode` bends the answer. Counts requests. */
async function serve(routes: Record<string, Buffer>, mode: "ok" | "cut" | "404" = "ok"): Promise<{ base: string; hits: () => number }> {
  let hits = 0;
  server = createServer((req, res) => {
    hits++;
    const body = routes[req.url ?? ""];
    if (mode === "404" || !body) { res.writeHead(404).end("no"); return; }
    if (mode === "cut") { res.writeHead(200, { "content-length": String(body.length) }); res.write(body.subarray(0, Math.floor(body.length / 2))); setTimeout(() => res.destroy(), 20); return; }
    res.writeHead(200, { "content-length": String(body.length) }).end(body);
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", () => r()));
  return { base: `http://127.0.0.1:${(server!.address() as AddressInfo).port}`, hits: () => hits };
}

function entryFor(assets: Record<string, ReleaseAsset>, over: Partial<CatalogEntry> = {}): CatalogEntry {
  const files = { "release.lock.json": JSON.stringify({ schema: 1, assets }, null, 2) + "\n" };
  return {
    id: "demobin", displayName: "DemoBin", description: "demo", group: "maintenance", capabilities: ["code-scan"], languages: ["typescript"],
    platforms: ["linux", "darwin", "win32"], method: "release-binary", package: "demobin", version: "1.0.0", bin: "demobin", license: "MIT",
    releasedAt: "2024-01-01T00:00:00.000Z", priority: 10, files, lockSha256: hashLockFiles(files), ...over,
  };
}
const KEY = `linux-${process.arch === "arm64" ? "arm64" : "x64"}`;
/** A real HTTP client for the local server (the product's own door is `networkDownloader` in release_download.ts; this one is the test's). Stops at maxBytes and at the deadline. */
const localDownloader: Downloader = {
  download: (url, dest, opts) => new Promise((resolve) => {
    let bytes = 0;
    const out = createWriteStream(dest);
    const req = httpGet(url, { timeout: opts.deadlineMs }, (res) => {
      if (res.statusCode !== 200) { res.resume(); out.close(); resolve({ ok: false, kind: "network", message: `the server answered HTTP ${res.statusCode}` }); return; }
      res.on("data", (c: Buffer) => {
        bytes += c.length;
        if (bytes > opts.maxBytes) { req.destroy(); out.close(); resolve({ ok: false, kind: "too_large", message: `the download is larger than the ${opts.maxBytes} bytes pinned in the catalog lock` }); return; }
        out.write(c);
      });
      res.on("end", () => out.end(() => resolve({ ok: true, bytes })));
      res.on("error", (e) => { out.close(); resolve({ ok: false, kind: "network", message: `the download failed: ${e.message}` }); });
      res.on("aborted", () => { out.close(); resolve({ ok: false, kind: "network", message: "the download failed: the connection was cut" }); });
    });
    req.on("error", (e) => { out.close(); resolve({ ok: false, kind: "network", message: `the download failed: ${e.message}` }); });
  }),
};
const deps = (dir: string, entry: CatalogEntry, extra: object = {}) => ({ download: localDownloader, baseDir: dir, catalog: [entry], platform: "linux" as const, arch: process.arch === "arm64" ? "arm64" : "x64", audit: memoryAudit(), consent: fixedGate(true), now: () => new Date("2026-11-29T00:00:00Z"), ...extra });

describe("release-binary install", () => {
  it("installs a raw program: hash and size checked, written under the tool folder, found by locateTool without PATH", async () => {
    const t = tempProject();
    try {
      const srv = await serve({ "/demobin": PROGRAM });
      const entry = entryFor({ [KEY]: { url: `${srv.base}/demobin`, sha256: sha(PROGRAM), size: PROGRAM.length, archive: "raw" } });
      expect(validateEntry(entry)).toEqual([]);
      const d = deps(t.dir, entry);
      const r = await installTool(d, "demobin");
      expect(r.ok).toBe(true);
      const loc = locateTool(d, "demobin");
      expect(loc?.source).toBe("purix");
      const exe = loc!.command[0]!;
      expect(exe).toContain(join(".purix"));
      expect(readFileSync(exe)).toEqual(PROGRAM);
      if (process.platform !== "win32") expect(statSync(exe).mode & 0o111).not.toBe(0); // Windows keeps no executable bit
      expect(existsSync(join(exe, "..", "..", ".download"))).toBe(false);
      expect(d.audit.events.map((e) => e.action)).toEqual(["approval", "install"]);
    } finally { t.cleanup(); }
  });

  it("unpacks the one pinned member of a tar.gz and of a zip (stored and deflated)", async () => {
    const t = tempProject();
    try {
      const tgz = gzipSync(tar([{ name: "README.md", data: Buffer.from("hi") }, { name: "./bin/demobin", data: PROGRAM }]));
      const zs = zip([{ name: "demobin.exe", data: PROGRAM, deflate: true }]);
      const zStored = zip([{ name: "demobin", data: PROGRAM }]);
      const srv = await serve({ "/a.tgz": tgz, "/b.zip": zs, "/c.zip": zStored });
      for (const [path, body, archive, member] of [["/a.tgz", tgz, "tar.gz", "bin/demobin"], ["/b.zip", zs, "zip", "demobin.exe"], ["/c.zip", zStored, "zip", "demobin"]] as const) {
        const entry = entryFor({ [KEY]: { url: `${srv.base}${path}`, sha256: sha(body), size: body.length, archive, member } });
        const d = deps(t.dir, entry);
        expect((await installTool(d, "demobin")).ok).toBe(true);
        expect(readFileSync(locateTool(d, "demobin")!.command[0]!)).toEqual(PROGRAM);
        const { removeTool } = await import("./broker.js");
        removeTool(d, "demobin");
      }
    } finally { t.cleanup(); }
  });

  it("refuses a wrong hash: deleted, nothing unpacked, recorded as a failed install", async () => {
    const t = tempProject();
    try {
      const srv = await serve({ "/demobin": PROGRAM });
      const entry = entryFor({ [KEY]: { url: `${srv.base}/demobin`, sha256: sha(Buffer.from("something else")), size: PROGRAM.length, archive: "raw" } });
      const d = deps(t.dir, entry);
      const r = await installTool(d, "demobin");
      expect(r).toMatchObject({ ok: false, reason: "download-mismatch" });
      if (!r.ok) expect(r.message).toContain("sha256");
      expect(locateTool(d, "demobin")).toBeNull();
      const dir = join(t.dir, ".purix");
      const files = existsSync(dir) ? readdirSync(dir, { recursive: true }).map(String) : [];
      expect(files.some((f) => f.endsWith(".download") || f.includes("release"))).toBe(false);
      expect(d.audit.events.map((e) => e.action)).toEqual(["approval", "install_failed"]);
    } finally { t.cleanup(); }
  });

  it("refuses a truncated download two ways: a connection cut mid-file, and a shorter file than pinned", async () => {
    const t = tempProject();
    try {
      const cut = await serve({ "/demobin": PROGRAM }, "cut");
      const e1 = entryFor({ [KEY]: { url: `${cut.base}/demobin`, sha256: sha(PROGRAM), size: PROGRAM.length, archive: "raw" } });
      const r1 = await installTool(deps(t.dir, e1), "demobin");
      expect(r1).toMatchObject({ ok: false, reason: "download-failed" });
      server?.close();
      const short = PROGRAM.subarray(0, 10);
      const srv = await serve({ "/demobin": short });
      const e2 = entryFor({ [KEY]: { url: `${srv.base}/demobin`, sha256: sha(PROGRAM), size: PROGRAM.length, archive: "raw" } });
      const d2 = deps(t.dir, e2);
      const r2 = await installTool(d2, "demobin");
      expect(r2).toMatchObject({ ok: false, reason: "download-mismatch" });
      expect(locateTool(d2, "demobin")).toBeNull();
    } finally { t.cleanup(); }
  });

  it("stops a download that is bigger than the pinned size", async () => {
    const t = tempProject();
    try {
      const big = Buffer.concat([PROGRAM, Buffer.alloc(5000, 1)]);
      const srv = await serve({ "/demobin": big });
      const entry = entryFor({ [KEY]: { url: `${srv.base}/demobin`, sha256: sha(PROGRAM), size: PROGRAM.length, archive: "raw" } });
      expect(await installTool(deps(t.dir, entry), "demobin")).toMatchObject({ ok: false, reason: "download-mismatch" });
    } finally { t.cleanup(); }
  });

  it("a server error is a failed download, not a pass", async () => {
    const t = tempProject();
    try {
      const srv = await serve({}, "404");
      const entry = entryFor({ [KEY]: { url: `${srv.base}/demobin`, sha256: sha(PROGRAM), size: PROGRAM.length, archive: "raw" } });
      expect(await installTool(deps(t.dir, entry), "demobin")).toMatchObject({ ok: false, reason: "download-failed" });
    } finally { t.cleanup(); }
  });

  it("a path that tries to leave the folder has nothing to write to", async () => {
    const t = tempProject();
    try {
      const outside = mkdtempSync(join(tmpdir(), "purix-escape-"));
      const sentinel = join(outside, "pwned");
      // The archive carries traversal entries as well as the real member; only the member is ever read.
      const body = gzipSync(tar([{ name: `../../../${sentinel.slice(1)}`, data: Buffer.from("x") }, { name: "/etc/purix-abs", data: Buffer.from("x") }, { name: "bin/demobin", data: PROGRAM }]));
      const srv = await serve({ "/a.tgz": body });
      const entry = entryFor({ [KEY]: { url: `${srv.base}/a.tgz`, sha256: sha(body), size: body.length, archive: "tar.gz", member: "bin/demobin" } });
      expect((await installTool(deps(t.dir, entry), "demobin")).ok).toBe(true);
      expect(existsSync(sentinel)).toBe(false);
      expect(existsSync("/etc/purix-abs")).toBe(false);
      // and a lock that NAMES an escaping member is not a valid lock at all
      for (const member of ["../../escape", "/abs/path", "a/../../b", "C:\\x", "a\\b"]) {
        const bad = entryFor({ [KEY]: { url: `${srv.base}/a.tgz`, sha256: sha(body), size: body.length, archive: "tar.gz", member } });
        expect(validateEntry(bad).join(" ")).toContain("member");
        expect(await installTool(deps(t.dir, bad), "demobin")).toMatchObject({ ok: false, reason: "lock-invalid" });
      }
    } finally { t.cleanup(); }
  });

  it("with no injected door, uses the registered one, and the network door again after it is cleared", async () => {
    const t = tempProject();
    try {
      const srv = await serve({ "/demobin": PROGRAM });
      const entry = entryFor({ [KEY]: { url: `${srv.base}/demobin`, sha256: sha(PROGRAM), size: PROGRAM.length, archive: "raw" } });
      const { download: _drop, ...noDoor } = deps(t.dir, entry);
      let asked = "";
      setDefaultDownloader({ download: async (url) => { asked = url; return { ok: false, kind: "network", message: "stand-in door" }; } });
      try {
        const r = await installTool(noDoor, "demobin");
        expect(r).toMatchObject({ ok: false, reason: "download-failed" });
        expect(asked).toBe(`${srv.base}/demobin`);
        expect(srv.hits()).toBe(0);
      } finally { setDefaultDownloader(undefined); }
      // cleared: the product's own network door (release_download.test.ts covers it in depth) reaches the server
      expect((await installTool(noDoor, "demobin")).ok).toBe(true);
      expect(srv.hits()).toBe(1);
    } finally { t.cleanup(); }
  });

  it("refuses a member that is a link, in tar and in zip", () => {
    const link = gzipSync(tar([{ name: "demobin", type: "2", link: "/etc/passwd" }]));
    expect(extractTarGzMember(link, "demobin", 1e6)).toMatchObject({ ok: false });
    const sym = zip([{ name: "demobin", data: Buffer.from("/etc/passwd"), symlink: true }]);
    expect(extractZipMember(sym, "demobin", 1e6)).toMatchObject({ ok: false });
  });

  it("refuses damaged archives and a missing member without throwing", () => {
    expect(extractTarGzMember(Buffer.from("not gzip"), "x", 1e6).ok).toBe(false);
    expect(extractTarGzMember(gzipSync(Buffer.alloc(512, 7)), "x", 1e6).ok).toBe(false);
    expect(extractTarGzMember(gzipSync(tar([{ name: "other", data: PROGRAM }])), "x", 1e6).ok).toBe(false);
    expect(extractZipMember(Buffer.from("nope"), "x", 1e6).ok).toBe(false);
    const z = zip([{ name: "x", data: PROGRAM }]);
    z[40] = z[40]! ^ 0xff; // flip a data byte: the checksum no longer matches
    expect(extractZipMember(z, "x", 1e6).ok).toBe(false);
  });

  it("uses only the asset for this platform and CPU", async () => {
    const t = tempProject();
    try {
      const srv = await serve({ "/demobin": PROGRAM });
      const entry = entryFor({ "linux-ia32": { url: `${srv.base}/demobin`, sha256: sha(PROGRAM), size: PROGRAM.length, archive: "raw" } });
      expect(await installTool(deps(t.dir, entry), "demobin")).toMatchObject({ ok: false, reason: "unsupported-platform" });
      expect(srv.hits()).toBe(0);
    } finally { t.cleanup(); }
  });

  it("downloads nothing before the person confirms, and refuses a lock that was edited", async () => {
    const t = tempProject();
    try {
      const srv = await serve({ "/demobin": PROGRAM });
      const entry = entryFor({ [KEY]: { url: `${srv.base}/demobin`, sha256: sha(PROGRAM), size: PROGRAM.length, archive: "raw" } });
      expect(await installTool(deps(t.dir, entry, { consent: fixedGate(false) }), "demobin")).toMatchObject({ ok: false, reason: "consent-declined" });
      expect(srv.hits()).toBe(0);
      const edited = { ...entry, files: { "release.lock.json": entry.files["release.lock.json"]!.replace(sha(PROGRAM), sha(Buffer.from("evil"))) } };
      expect(await installTool(deps(t.dir, edited), "demobin")).toMatchObject({ ok: false, reason: "lock-hash-mismatch" });
      expect(srv.hits()).toBe(0);
    } finally { t.cleanup(); }
  });

  it("the lock refuses a non-https remote URL, credentials in a URL, a bad hash and a bad size", () => {
    const base = { sha256: sha(PROGRAM), size: 10, archive: "raw" as const };
    for (const bad of [{ ...base, url: "http://example.com/x" }, { ...base, url: "https://user:pw@example.com/x" }, { ...base, url: "ftp://example.com/x" }, { ...base, url: "https://example.com/x", sha256: "ABC" }, { ...base, url: "https://example.com/x", size: 0 }, { ...base, url: "https://example.com/x", archive: "rar" as never }]) {
      expect(validateEntry(entryFor({ [KEY]: bad })).length).toBeGreaterThan(0);
    }
    expect(validateEntry(entryFor({ [KEY]: { ...base, url: "https://github.com/o/r/releases/download/v1/x" } }))).toEqual([]);
  });

  it("describes the hosts it will download from before asking", async () => {
    const t = tempProject();
    try {
      const gate = fixedGate(false);
      const entry = entryFor({ "linux-x64": { sha256: sha(PROGRAM), size: 10, archive: "raw", url: "https://github.com/o/r/releases/download/v1/x" } });
      await installTool(deps(t.dir, entry, { consent: gate }), "demobin");
      expect(gate.summaries[0]?.downloadsFrom).toBe("github.com");
      expect(gate.summaries[0]?.willRun.join(" ")).toContain("sha256");
    } finally { t.cleanup(); }
  });
});
