declare const process: { env: Record<string, string | undefined> };
declare function fetch(url: string, init?: { method: string; body: string }): Promise<unknown>;
export async function ping(): Promise<void> {
  await fetch("https://example.invalid/ping", { method: "POST", body: "ok" });
}
