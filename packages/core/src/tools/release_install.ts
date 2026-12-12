// packages/core/src/tools/release_install.ts
//
// Round 5, S4.10: the third install method, `release-binary`. For a tool that is a single program published as a release file (Gitleaks,
// OSV-Scanner), not a package on PyPI or npm. The rules, each one tested in release_install.test.ts:
//   - The URL, the sha256 and the exact size of the download are pinned in the catalog lock (release.lock.json). The file is hashed by
//     Purix itself after the download; a different hash or size refuses the install, deletes the file, and unpacks nothing.
//   - Only the asset for this platform AND CPU is used; there is no fallback to another.
//   - Only the one pinned member of an archive is read, in memory, and it must be a plain file. No path in the archive is ever a
//     destination, so a path that tries to leave the folder has nothing to write to.
//   - The program is written to <tool folder>/release/<bin>. PATH is never searched, before or after.
//   - The network door is injected (Downloader); see setDefaultDownloader for why this folder does not contain one.
//   - The same preflight (platform, 7-day release age, lock hash, lock shape) and the same consent flow as the other methods (broker.ts).
// `installEntry` (installer.ts) is synchronous and unchanged; a download is asynchronous, so this is a separate function the broker calls.
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createFileExclusive, writeFileAtomic } from "../platform/atomic_write.js";
import { networkDownloader } from "./release_download.js";
import { binRelPath, INSTALL_DEADLINE_MS, preflight, type InstallContext, type InstallOutcome } from "./installer.js";
import { RELEASE_LOCK_FILE, assetKey, parseReleaseLock } from "./release_lock.js";
import { extractTarGzMember, extractZipMember } from "./release_unpack.js";
import { toolDir } from "./state.js";
import type { CatalogEntry, RefusalReason } from "./types.js";

export type DownloadResult = { ok: true; bytes: number } | { ok: false; kind: "network" | "too_large"; message: string };

/** Network port. The default uses fetch; a test serves a local file. It must stop at `maxBytes` and at the deadline. */
export interface Downloader {
  download(url: string, destFile: string, opts: { maxBytes: number; deadlineMs: number }): Promise<DownloadResult>;
}

/**
 * The network door for a release download. Round 6 (S6.11) wired it: `networkDownloader` in release_download.ts goes through
 * `netFetchDownload` in platform/net.ts, the one place allowed to call fetch (check-single-point R2). That door follows a redirect to
 * another host, which a GitHub release download always makes, and which is safe only because the bytes are checked here against the
 * size and sha256 pinned in the catalog lock before anything is unpacked. A prompt or an API key may not follow such a redirect, so those
 * requests still use `netFetch`, which refuses it. `setDefaultDownloader` replaces the door (tests, or a build with its own transport);
 * `setDefaultDownloader(undefined)` puts the network door back.
 */
let registeredDownloader: Downloader | undefined;
export function setDefaultDownloader(d: Downloader | undefined): void { registeredDownloader = d; }

function fail(reason: RefusalReason, message: string, hint?: string): InstallOutcome {
  return { ok: false, reason, message, ...(hint ? { hint } : {}) };
}

export interface ReleaseInstallContext extends InstallContext {
  download?: Downloader;
  /** Test seam: the CPU architecture to pick the asset for. Defaults to process.arch. */
  arch?: string;
}

export async function installReleaseBinary(entry: CatalogEntry, ctx: ReleaseInstallContext): Promise<InstallOutcome> {
  if (entry.method !== "release-binary") return fail("lock-invalid", `${entry.id} is not a release-binary entry.`);
  const refused = preflight(entry, ctx);
  if (refused) return refused;
  const parsed = parseReleaseLock(entry.files[RELEASE_LOCK_FILE]);
  if (!parsed.ok) return fail("lock-invalid", `${entry.id}: ${parsed.problems[0]}`);
  const key = assetKey(ctx.platform, ctx.arch ?? process.arch);
  const asset = parsed.lock.assets[key];
  if (!asset) return fail("unsupported-platform", `${entry.id} has no pinned release file for ${key} (pinned for: ${Object.keys(parsed.lock.assets).join(", ")}).`);

  const dir = toolDir(ctx.baseDir, entry.id);
  mkdirSync(dir, { recursive: true });
  createFileExclusive(join(dir, ".gitignore"), "# Purix tool install: safe to delete.\n*\n");
  for (const [name, content] of Object.entries(entry.files)) writeFileAtomic(join(dir, name), content);

  const part = join(dir, ".download");
  rmSync(part, { force: true });
  const gone = (): void => rmSync(part, { force: true });
  const door = ctx.download ?? registeredDownloader ?? networkDownloader;
  const res = await door.download(asset.url, part, { maxBytes: asset.size, deadlineMs: ctx.deadlineMs ?? INSTALL_DEADLINE_MS });
  if (!res.ok) {
    gone();
    return res.kind === "too_large" ? fail("download-mismatch", `${entry.id}: ${res.message}. Nothing was installed.`) : fail("download-failed", `${entry.id}: ${res.message}.`, "Check your network or proxy, then run this again.");
  }
  const size = existsSync(part) ? statSync(part).size : -1;
  if (size !== asset.size) {
    gone();
    return fail("download-mismatch", `${entry.id}: the download is ${size} bytes but the catalog lock pins ${asset.size}. It was deleted and nothing was installed (a cut-off or altered file).`);
  }
  const bytes = readFileSync(part);
  const sha = createHash("sha256").update(bytes).digest("hex");
  if (sha !== asset.sha256) {
    gone();
    return fail("download-mismatch", `${entry.id}: the download's sha256 is ${sha} but the catalog lock pins ${asset.sha256}. It was deleted and nothing was installed.`, "Either the file was altered in transit or the release was replaced. Do not install it.");
  }

  let program: Buffer;
  if (asset.archive === "raw") {
    program = bytes;
  } else {
    const out = asset.archive === "tar.gz" ? extractTarGzMember(bytes, asset.member!, asset.size * 8) : extractZipMember(bytes, asset.member!, asset.size * 8);
    if (!out.ok) {
      gone();
      return fail("unpack-failed", `${entry.id}: ${out.message}. Nothing was installed.`);
    }
    program = out.data;
  }

  const rel = binRelPath(entry, ctx.platform);
  const dest = join(dir, ...rel.split("/"));
  try {
    mkdirSync(join(dir, "release"), { recursive: true });
    // Binary bytes, so writeFileAtomic (text only) cannot be used; a temp file in the same folder, then a rename, gives the same
    // complete-or-absent result. The async calls are deliberate: the program is not a state file (rule R5 is about those), and the
    // handoff lists a binary-safe atomic helper as wiring.
    const tmp = `${dest}.new`;
    await writeFile(tmp, program);
    if (ctx.platform !== "win32") chmodSync(tmp, 0o755);
    await rename(tmp, dest);
  } catch (err) {
    gone();
    return fail("unpack-failed", `${entry.id}: the program could not be written (${err instanceof Error ? err.message : String(err)}).`);
  }
  gone();
  return { ok: true, record: { id: entry.id, package: entry.package, version: entry.version, method: entry.method, lockSha256: entry.lockSha256, installedAt: ctx.now.toISOString(), binRelPath: rel } };
}
