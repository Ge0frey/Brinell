// The bench's verdict at any cap, client-safe: the engine's gain search (Model.bestGain) against each push's cost,
// the worst push picked and rounded as computeReport picks and rounds it.
import type { Model } from "@brinell/engine/attack";

export const U64_MAX = (1n << 64n) - 1n;
const micro = (usd: number) => BigInt(Math.round(usd * 1e6));

/** Cost ÷ gain in basis points, rounded as the engine rounds it; u64::MAX when nothing is gained. */
export function ratioBps(cost: number, gain: number): bigint {
  const g = micro(Math.max(0, gain));
  return g === 0n ? U64_MAX : (micro(cost) * 10_000n) / g;
}

export interface Gain {
  gainUsd: number;
  borrowedUsd: number;
  depositTokens: number;
}

/** The gain at every push for a cap: the attacker's best deposit within the headroom left under it. */
export function gainsAtCap(model: Model, xs: number[], feasible: boolean[], depositsTokens: number, capTokens: number): Gain[] {
  const headroom = Math.max(0, capTokens - depositsTokens);
  return xs.map((x, i) => (feasible[i] ? model.bestGain(x, headroom) : { gainUsd: 0, borrowedUsd: 0, depositTokens: 0 }));
}

/** The push with the largest profit (first on ties, as the engine), or -1 when no push is feasible. */
export function worstIndex(gains: Gain[], costs: number[], feasible: boolean[]): number {
  let best = -1;
  for (let i = 0; i < gains.length; i++) {
    if (!feasible[i]) continue;
    if (best < 0 || gains[i]!.gainUsd - costs[i]! > gains[best]!.gainUsd - costs[best]!) best = i;
  }
  return best;
}

/** The verdict at a cap: the worst push, its reading, and whether it pays. */
export function verdictAtCap(model: Model, xs: number[], costs: number[], feasible: boolean[], depositsTokens: number, capTokens: number) {
  const gains = gainsAtCap(model, xs, feasible, depositsTokens, capTokens);
  const i = worstIndex(gains, costs, feasible);
  if (i < 0) return { gains, worst: -1, ratioBps: U64_MAX, unsafe: false };
  return { gains, worst: i, ratioBps: ratioBps(costs[i]!, gains[i]!.gainUsd), unsafe: gains[i]!.gainUsd - costs[i]! > 0 };
}
