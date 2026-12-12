declare const process: { env: Record<string, string | undefined> };
export function apiKey(): string | undefined {
  return process.env.SERVICE_API_KEY;
}
