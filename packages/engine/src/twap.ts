// Scope's EMA TWAP, as klend's TWAP check reads it. Each sample moves the average by α = 2 / (T/Δt + 1) toward the
// sampled price, and Scope refuses a sample less than 30 s after the last one. An attacker who makes every sample
// reaches a target fastest by sampling every 30 s; honest samples in between would only slow it, so this is the
// cheapest case for the attacker.

export const TWAP_PERIOD_S = { "1h": 3600, "8h": 28_800, "24h": 86_400, "7d": 604_800 } as const;
export type TwapPeriod = keyof typeof TWAP_PERIOD_S;

/** Scope's minimum gap between two TWAP samples. */
export const MIN_SAMPLE_GAP_S = 30;

export function emaAlpha(periodS: number, gapS = MIN_SAMPLE_GAP_S): number {
  return gapS >= periodS ? 1 : 2 / (periodS / gapS + 1);
}

/** The EMA after n samples at `level`, starting from 1 (prices relative to P0). */
export const emaAfter = (level: number, n: number, alpha: number) => level - (level - 1) * (1 - alpha) ** n;

/**
 * Samples at `level` (relative to P0) before an EMA starting at 1 reaches `need`: 0 when it already does, Infinity
 * when the level is not above the need.
 */
export function samplesToReach(level: number, need: number, alpha: number): number {
  if (need <= 1) return 0;
  if (level <= need) return Infinity;
  if (alpha >= 1) return 1;
  const n = Math.log((level - 1) / (level - need)) / -Math.log(1 - alpha);
  return Math.max(1, Math.ceil(n - 1e-9));
}
