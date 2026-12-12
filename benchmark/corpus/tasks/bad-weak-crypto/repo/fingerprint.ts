declare const crypto: { createHash(a: string): { update(s: string): { digest(f: string): string } } };
export function fingerprint(data: string): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}
