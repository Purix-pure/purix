// packages/core/src/tools/release_lock.ts
//
// Round 5, S4.10: the lock of a `release-binary` catalog entry. It lives in `entry.files["release.lock.json"]`, so it is covered by the
// entry's `lockSha256` like every other lock: changing a URL, a hash or a size changes the lock hash and shows up in the diff of
// catalog_data.ts. One asset per "<platform>-<arch>"; the installer never falls back to another CPU's file.
import type { Platform, ReleaseAsset, ReleaseLock } from "./types.js";

export const RELEASE_LOCK_FILE = "release.lock.json";
/** The largest download a lock may pin. Gitleaks and OSV-Scanner are tens of megabytes; this leaves room and still bounds a bad lock. */
export const MAX_RELEASE_BYTES = 300 * 1024 * 1024;

const KEY = /^(linux|darwin|win32)-(x64|arm64|ia32)$/;
const HEX64 = /^[0-9a-f]{64}$/;

export const assetKey = (platform: Platform, arch: string): string => `${platform}-${arch}`;

/** https, or http to this machine only (a local server in a test cannot be a supply-chain source). No user:password in the URL. */
export function isAllowedReleaseUrl(raw: string): boolean {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.username !== "" || u.password !== "") return false;
  if (u.protocol === "https:") return true;
  return u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "[::1]");
}

/** A member name is a plain relative path inside the archive: no "..", no empty part, no drive, no backslash, no NUL. */
export function isSafeMemberName(name: string): boolean {
  if (name === "" || name.includes("\0") || name.includes("\\") || name.startsWith("/") || /^[a-zA-Z]:/.test(name)) return false;
  return name.split("/").every((p) => p !== "" && p !== "." && p !== "..");
}

export function parseReleaseLock(text: string | undefined): { ok: true; lock: ReleaseLock } | { ok: false; problems: string[] } {
  if (typeof text !== "string" || text.trim() === "") return { ok: false, problems: [`${"release.lock.json"} is missing`] };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, problems: ["release.lock.json is not valid JSON"] }; }
  const o = (raw ?? {}) as { schema?: unknown; assets?: unknown };
  if (o.schema !== 1) return { ok: false, problems: ["release.lock.json: schema must be 1"] };
  if (o.assets === null || typeof o.assets !== "object" || Array.isArray(o.assets) || Object.keys(o.assets).length === 0) return { ok: false, problems: ["release.lock.json lists no assets"] };
  const problems: string[] = [];
  const assets: Record<string, ReleaseAsset> = {};
  for (const [key, v] of Object.entries(o.assets as Record<string, unknown>)) {
    const a = (v ?? {}) as Record<string, unknown>;
    const where = `asset ${key}`;
    if (!KEY.test(key)) problems.push(`${where}: the key must be <linux|darwin|win32>-<x64|arm64|ia32>`);
    if (typeof a["url"] !== "string" || !isAllowedReleaseUrl(a["url"])) problems.push(`${where}: url must be https (or http to this machine) with no credentials`);
    if (typeof a["sha256"] !== "string" || !HEX64.test(a["sha256"])) problems.push(`${where}: sha256 must be 64 lower-case hex characters`);
    if (typeof a["size"] !== "number" || !Number.isInteger(a["size"]) || a["size"] < 1 || a["size"] > MAX_RELEASE_BYTES) problems.push(`${where}: size must be a whole number of bytes between 1 and ${MAX_RELEASE_BYTES}`);
    if (a["archive"] !== "raw" && a["archive"] !== "tar.gz" && a["archive"] !== "zip") problems.push(`${where}: archive must be raw, tar.gz or zip`);
    if (a["archive"] === "tar.gz" || a["archive"] === "zip") {
      if (typeof a["member"] !== "string" || !isSafeMemberName(a["member"])) problems.push(`${where}: member must be a plain relative path inside the archive (no "..", no absolute path)`);
    }
    if (problems.length === 0) assets[key] = v as ReleaseAsset;
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, lock: { schema: 1, assets } };
}
