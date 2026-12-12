// Round 6, S6.11: the egress door for tool downloads (`netFetchDownload`, purpose "tool-download").
// A GitHub release always answers with a redirect to another host, so this door follows redirects across hosts. That is safe only because
// the caller checks the bytes against a pinned sha256, and because this door sends no caller headers to a second host. What stays refused:
// a step down from https to http, a scheme change, a redirect to an address with credentials, and a redirect loop.
import { afterEach, describe, it } from "node:test";
import { expect } from "expect";
import { EgressRefusedError, checkEgress, netFetch, netFetchDownload, onEgress, type EgressEvent } from "./net";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

interface Call { url: string; headers: Record<string, string>; redirect: string | undefined }
/** A stub fetch that answers from a table of url -> response factory, recording each call. */
function stub(table: Record<string, () => Response>): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, headers: Object.fromEntries(new Headers(init?.headers).entries()), redirect: init?.redirect });
    const make = table[url];
    if (!make) return new Response("no", { status: 404 });
    return make();
  }) as typeof fetch;
  return calls;
}
const redirect = (to: string, status = 302) => () => new Response(null, { status, headers: { location: to } });
const ok = (body = "bytes") => () => new Response(body, { status: 200 });

describe("purpose tool-download", () => {
  it("is a known purpose and accepts https, and refuses plain http to a public host", () => {
    expect(checkEgress("tool-download", "https://github.com/a/b/releases/download/v1/x.tar.gz").host).toBe("github.com");
    expect(() => checkEgress("tool-download", "http://github.com/x")).toThrow(/unencrypted/);
  });
  it("is refused by netFetch for the other doors' redirect rule: netFetch still never follows another host", async () => {
    stub({ "https://a.example/x": redirect("https://b.example/y"), "https://b.example/y": ok() });
    await expect(netFetch("tool-download", "https://a.example/x")).rejects.toThrow(/redirect to b\.example/);
  });
});

describe("netFetchDownload", () => {
  it("follows a redirect to another host (the GitHub release shape) and reports every host to observers", async () => {
    const calls = stub({
      "https://github.com/o/r/releases/download/v1/t.tgz": redirect("https://release-assets.githubusercontent.com/abc?sig=1"),
      "https://release-assets.githubusercontent.com/abc?sig=1": ok("payload"),
    });
    const seen: EgressEvent[] = [];
    const off = onEgress((e) => seen.push(e));
    try {
      const res = await netFetchDownload("https://github.com/o/r/releases/download/v1/t.tgz", { headers: { accept: "application/octet-stream" } });
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("payload");
    } finally { off(); }
    expect(calls.map((c) => new URL(c.url).host)).toEqual(["github.com", "release-assets.githubusercontent.com"]);
    expect(calls.every((c) => c.redirect === "manual")).toBe(true);
    expect(seen.map((e) => `${e.purpose}:${e.host}`)).toEqual(["tool-download:github.com", "tool-download:release-assets.githubusercontent.com"]);
  });

  it("sends the caller's headers to the first host only, never to the host it was redirected to", async () => {
    const calls = stub({ "https://a.example/x": redirect("https://b.example/y"), "https://b.example/y": ok() });
    await netFetchDownload("https://a.example/x", { headers: { accept: "application/octet-stream", authorization: "Bearer secret" } });
    expect(calls[0]!.headers["authorization"]).toBe("Bearer secret");
    expect(calls[1]!.headers["authorization"]).toBeUndefined();
    expect(calls[1]!.headers["accept"]).toBeUndefined();
  });

  it("keeps the caller's headers on a same-host redirect", async () => {
    const calls = stub({ "https://a.example/x": redirect("https://a.example/z"), "https://a.example/z": ok() });
    await netFetchDownload("https://a.example/x", { headers: { accept: "application/octet-stream" } });
    expect(calls[1]!.headers["accept"]).toBe("application/octet-stream");
  });

  it("refuses a redirect from https down to plain http, even to a local address", async () => {
    stub({ "https://a.example/x": redirect("http://127.0.0.1:9/y") });
    await expect(netFetchDownload("https://a.example/x")).rejects.toThrow(/https/);
    stub({ "https://a.example/x": redirect("http://b.example/y") });
    await expect(netFetchDownload("https://a.example/x")).rejects.toThrow(EgressRefusedError);
  });

  it("refuses a redirect to another scheme, to an address with credentials, and to an unparsable address", async () => {
    for (const bad of ["file:///etc/passwd", "ftp://b.example/x", "https://user:pw@b.example/x", "https://"]) {
      stub({ "https://a.example/x": redirect(bad) });
      await expect(netFetchDownload("https://a.example/x")).rejects.toThrow(EgressRefusedError);
    }
  });

  it("stops a redirect loop after 5 hops", async () => {
    const calls = stub({ "https://a.example/x": redirect("https://b.example/x"), "https://b.example/x": redirect("https://a.example/x") });
    await expect(netFetchDownload("https://a.example/x")).rejects.toThrow(/too many redirects/);
    expect(calls.length).toBe(6);
  });

  it("returns a 404 and a redirect with no location untouched, so the caller can name the status", async () => {
    stub({ "https://a.example/x": () => new Response("gone", { status: 404 }), "https://a.example/y": () => new Response(null, { status: 302 }) });
    expect((await netFetchDownload("https://a.example/x")).status).toBe(404);
    expect((await netFetchDownload("https://a.example/y")).status).toBe(302);
  });

  it("allows http between local addresses only when the request started on a local http address (what a test server needs)", async () => {
    stub({ "http://127.0.0.1:1/x": redirect("http://127.0.0.1:2/y"), "http://127.0.0.1:2/y": ok("local") });
    expect(await (await netFetchDownload("http://127.0.0.1:1/x")).text()).toBe("local");
    stub({ "http://127.0.0.1:1/x": redirect("http://b.example/y") });
    await expect(netFetchDownload("http://127.0.0.1:1/x")).rejects.toThrow(EgressRefusedError);
  });

  it("applies a timeout when the caller gives no signal, and uses the caller's signal when it does", async () => {
    let signal: AbortSignal | null | undefined;
    globalThis.fetch = (async (_u: unknown, init?: RequestInit) => { signal = init?.signal; return new Response("x"); }) as typeof fetch;
    await netFetchDownload("https://a.example/x");
    expect(signal).toBeInstanceOf(AbortSignal);
    const ctl = new AbortController();
    await netFetchDownload("https://a.example/x", { signal: ctl.signal });
    expect(signal).toBe(ctl.signal);
  });
});
