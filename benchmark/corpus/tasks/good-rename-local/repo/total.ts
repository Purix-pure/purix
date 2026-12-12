export function total(prices: number[]): number {
  let t = 0;
  for (const p of prices) t += p;
  return t;
}
