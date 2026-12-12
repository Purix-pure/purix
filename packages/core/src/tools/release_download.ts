// packages/core/src/tools/release_download.ts
//
// Round 6, S6.11: the real network door for `release-binary` installs (the `Downloader` that round 5's installer left to be injected).
// It goes through `netFetchDownload` in platform/net.ts, the one place in core allowed to call fetch, so the destination of every hop is
// visible to the egress observers.
//
// What it guarantees, each tested in release_download.test.ts against real local servers:
//   - the download stops at the size pinned in the catalog lock: at once when the server announces a bigger file, and during the transfer
//     when it announces nothing or lies; the partial file is left for the installer to delete, which it does on every failure;
//   - one deadline covers the whole download, the wait for the answer and a stall in the middle of the body;
//   - a redirect to another host is followed (GitHub release files live on a CDN); a step down to plain http is not;
//   - a failure is returned as a plain message, never thrown.
// It does NOT decide whether the file is the right one. That is the installer's job, by size and sha256 after the download.
import { open } from "node:fs/promises";
import { EgressRefusedError, netFetchDownload } from "../platform/net.js";
import { dataDrivenEnv } from "../platform/env.js";
import type { Downloader, DownloadResult } from "./release_install.js";

/**
 * Node's built-in fetch reads HTTPS_PROXY only when NODE_USE_ENV_PROXY=1 is set, and only on Node 22.21.0 and later or 24.5.0 and later
 * (Node documentation, "Built-in Proxy Support"). Purix supports Node 22.13 and later, so a developer behind a proxy can have the variable
 * set and still be ignored. Turning proxying on for the whole process from here would also reroute model calls, so this only says what
 * to do. Returns undefined when nothing needs saying.
 */
export function proxyAdvice(env: Record<string, string | undefined>, nodeVersion: string): string | undefined {
  const proxy = env["HTTPS_PROXY"] || env["https_proxy"];
  if (!proxy) return undefined;
  if (env["NODE_USE_ENV_PROXY"] === "1" || env["NODE_USE_ENV_PROXY"] === "true") return undefined;
  const [major = 0, minor = 0] = nodeVersion.replace(/^v/, "").split(".").map((n) => Number(n));
  const supported = major >= 25 || (major === 24 && minor >= 5) || (major === 22 && minor >= 21);
  if (supported) return "A proxy is set (HTTPS_PROXY), but Node ignores it unless NODE_USE_ENV_PROXY=1 is also set. Set it and run this again.";
  return `A proxy is set (HTTPS_PROXY), but this Node (${nodeVersion.replace(/^v/, "")}) cannot read it. Node reads proxy variables from 22.21 or 24.5 on. Upgrade Node, then set NODE_USE_ENV_PROXY=1.`;
}

function currentProxyAdvice(): string | undefined {
  return proxyAdvice({
    HTTPS_PROXY: dataDrivenEnv("HTTPS_PROXY"), https_proxy: dataDrivenEnv("https_proxy"), NODE_USE_ENV_PROXY: dataDrivenEnv("NODE_USE_ENV_PROXY"),
  }, process.version);
}

const failed = (message: string, kind: "network" | "too_large" = "network"): DownloadResult => ({ ok: false, kind, message });
const tooLarge = (max: number): DownloadResult => failed(`the download is larger than the ${max} bytes pinned in the catalog lock`, "too_large");

export const networkDownloader: Downloader = {
  async download(url, destFile, opts): Promise<DownloadResult> {
    const signal = AbortSignal.timeout(opts.deadlineMs);
    const seconds = Math.max(1, Math.round(opts.deadlineMs / 1000));
    const timedOut = (): DownloadResult => failed(`the download did not finish within ${seconds} s (the deadline)`);
    let file: Awaited<ReturnType<typeof open>> | undefined;
    try {
      const res = await netFetchDownload(url, { headers: { accept: "application/octet-stream" }, signal });
      if (res.status !== 200) {
        await res.body?.cancel().catch(() => undefined);
        return failed(`the server answered HTTP ${res.status}${res.status >= 300 && res.status < 400 ? " with a redirect it could not follow" : ""}`);
      }
      const announced = Number(res.headers.get("content-length"));
      if (Number.isFinite(announced) && announced > opts.maxBytes) {
        await res.body?.cancel().catch(() => undefined);
        return tooLarge(opts.maxBytes);
      }
      if (!res.body) return failed("the server sent no content");
      file = await open(destFile, "w");
      const reader = res.body.getReader();
      let bytes = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.length;
        if (bytes > opts.maxBytes) {
          await reader.cancel().catch(() => undefined);
          return tooLarge(opts.maxBytes);
        }
        await file.write(value);
      }
      if (Number.isFinite(announced) && announced > 0 && bytes < announced) return failed(`the download failed: the connection was cut after ${bytes} of ${announced} bytes`);
      return { ok: true, bytes };
    } catch (err) {
      if (signal.aborted) return timedOut();
      const proxy = currentProxyAdvice();
      if (err instanceof EgressRefusedError) return failed(`the download was refused: ${err.reason}`);
      const cause = (err as { cause?: { message?: string; code?: string } }).cause;
      const detail = cause?.message ?? cause?.code ?? (err instanceof Error ? err.message : String(err));
      return failed(`the download failed: ${detail}${proxy ? `. ${proxy}` : ""}`);
    } finally {
      await file?.close().catch(() => undefined);
    }
  },
};
