// packages/core/src/tools/release_unpack.ts
//
// Round 5, S4.10: take ONE named member out of a downloaded archive, in memory. Nothing else in the archive is read into a file, so a
// path that tries to leave the folder (../x, an absolute path, a symlink) has nothing to write to: the only file written is the one
// destination the installer chose. The member itself must be a plain file (not a link, not a directory). Sizes are capped while
// decompressing, so a small download cannot expand into something that fills the disk.
import { crc32, gunzipSync, inflateRawSync } from "node:zlib";

export type Unpacked = { ok: true; data: Buffer } | { ok: false; message: string };
const fail = (message: string): Unpacked => ({ ok: false, message });

const norm = (n: string): string => n.replace(/\\/g, "/").replace(/^(\.\/)+/, "");
const cstr = (b: Buffer): string => { const i = b.indexOf(0); return b.subarray(0, i === -1 ? b.length : i).toString("utf8"); };

function tarNumber(field: Buffer): number {
  if ((field[0]! & 0x80) !== 0) {
    // base-256 (GNU) for sizes over 8 GiB; far above anything this accepts
    let n = 0;
    for (let i = 1; i < field.length; i++) n = n * 256 + field[i]!;
    return n;
  }
  const s = cstr(field).trim();
  return s === "" ? 0 : Number.parseInt(s, 8);
}

export function extractTarGzMember(archive: Buffer, member: string, maxBytes: number): Unpacked {
  let tar: Buffer;
  try {
    tar = gunzipSync(archive, { maxOutputLength: maxBytes + 64 * 1024 * 1024 });
  } catch (err) {
    return fail(`the gzip data cannot be read (${err instanceof Error ? err.message : String(err)})`);
  }
  let off = 0;
  let longName: string | null = null;
  let paxPath: string | null = null;
  while (off + 512 <= tar.length) {
    const h = tar.subarray(off, off + 512);
    if (h.every((x) => x === 0)) break;
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : h[i]!;
    if (sum !== tarNumber(h.subarray(148, 156))) return fail("a tar header fails its checksum: the file is damaged or is not a tar archive");
    const size = tarNumber(h.subarray(124, 136));
    const type = String.fromCharCode(h[156] === 0 ? 48 : h[156]!);
    const prefix = cstr(h.subarray(345, 500));
    let name = (prefix !== "" ? `${prefix}/` : "") + cstr(h.subarray(0, 100));
    const body = off + 512;
    const next = body + Math.ceil(size / 512) * 512;
    if (!Number.isFinite(size) || size < 0 || body + size > tar.length) return fail("the archive is cut short (a member runs past the end)");
    if (type === "L") { longName = cstr(tar.subarray(body, body + size)); off = next; continue; }
    if (type === "x") {
      const m = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(tar.subarray(body, body + size).toString("utf8"));
      paxPath = m ? m[1]! : null;
      off = next;
      continue;
    }
    if (type === "g") { off = next; continue; }
    if (paxPath !== null) name = paxPath;
    else if (longName !== null) name = longName;
    longName = null;
    paxPath = null;
    if (norm(name) === member) {
      if (type !== "0") return fail(`"${member}" is not a plain file in the archive (type "${type}": a link or a directory)`);
      if (size > maxBytes) return fail(`"${member}" is larger than the limit`);
      return { ok: true, data: Buffer.from(tar.subarray(body, body + size)) };
    }
    off = next;
  }
  return fail(`the archive has no member named "${member}"`);
}

export function extractZipMember(archive: Buffer, member: string, maxBytes: number): Unpacked {
  const lastStart = Math.max(0, archive.length - 22 - 65_535);
  let eocd = -1;
  for (let i = archive.length - 22; i >= lastStart; i--) {
    if (archive.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd === -1) return fail("no zip directory was found: the file is damaged or is not a zip archive");
  const total = archive.readUInt16LE(eocd + 10);
  let cd = archive.readUInt32LE(eocd + 16);
  if (total === 0xffff || cd === 0xffffffff) return fail("zip64 archives are not supported");
  for (let n = 0; n < total; n++) {
    if (cd + 46 > archive.length || archive.readUInt32LE(cd) !== 0x02014b50) return fail("the zip directory is damaged");
    const madeBy = archive.readUInt16LE(cd + 4);
    const flags = archive.readUInt16LE(cd + 8);
    const method = archive.readUInt16LE(cd + 10);
    const crc = archive.readUInt32LE(cd + 16);
    const csize = archive.readUInt32LE(cd + 20);
    const usize = archive.readUInt32LE(cd + 24);
    const nlen = archive.readUInt16LE(cd + 28);
    const xlen = archive.readUInt16LE(cd + 30);
    const clen = archive.readUInt16LE(cd + 32);
    const external = archive.readUInt32LE(cd + 38);
    const local = archive.readUInt32LE(cd + 42);
    const name = norm(archive.subarray(cd + 46, cd + 46 + nlen).toString("utf8"));
    cd += 46 + nlen + xlen + clen;
    if (name !== member) continue;
    if ((flags & 1) !== 0) return fail(`"${member}" is encrypted`);
    if (name.endsWith("/")) return fail(`"${member}" is a directory in the archive`);
    if ((madeBy >> 8) === 3 && ((external >>> 16) & 0xf000) === 0xa000) return fail(`"${member}" is a symbolic link in the archive, not a plain file`);
    if (usize > maxBytes) return fail(`"${member}" is larger than the limit`);
    if (local + 30 > archive.length || archive.readUInt32LE(local) !== 0x04034b50) return fail("a zip entry header is damaged");
    const start = local + 30 + archive.readUInt16LE(local + 26) + archive.readUInt16LE(local + 28);
    if (start + csize > archive.length) return fail("the archive is cut short (the member runs past the end)");
    const raw = archive.subarray(start, start + csize);
    let data: Buffer;
    try {
      data = method === 0 ? Buffer.from(raw) : method === 8 ? inflateRawSync(raw, { maxOutputLength: maxBytes }) : Buffer.alloc(0);
    } catch (err) {
      return fail(`the member cannot be decompressed (${err instanceof Error ? err.message : String(err)})`);
    }
    if (method !== 0 && method !== 8) return fail(`"${member}" uses compression method ${method}, which is not supported`);
    if (data.length !== usize || crc32(data) !== crc) return fail(`"${member}" does not match its recorded size and checksum`);
    return { ok: true, data };
  }
  return fail(`the archive has no member named "${member}"`);
}
