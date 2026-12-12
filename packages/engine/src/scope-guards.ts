// How far a push on a Scope chain's pool entries can move the price a reserve reads, before Scope's own guards
// stop it: a cap/floor clamp, MostRecentOf's max divergence, and a reference price's tolerance.

/** A Scope price entry, as the guard maths needs it. Collect's resolved entries satisfy this shape. */
export interface GuardNode {
  type: string;
  price: number | null;
  /** Set when the entry reads a pool: those are the entries a push moves. */
  pool: unknown;
  twapPeriod: string | null;
  sources: GuardNode[];
  maxDivergenceBps: number | null;
  cap: { price: number | null } | null;
  floor: { price: number | null } | null;
  refPrice: { entry: { price: number | null }; toleranceBps: number } | null;
}

type Reading = { v: number; pushed: boolean } | null;

/**
 * The entry's price when every pool entry under it reads `m` times its stored price; null when a guard
 * makes the refresh fail or the update be skipped. TWAP entries keep their stored value: klend checks them.
 */
export function pushedPrice(e: GuardNode, m: number): Reading {
  let r: Reading;
  if (e.pool) r = e.price == null ? null : { v: e.price * m, pushed: true };
  else if (e.sources.length === 0 || e.twapPeriod) r = e.price == null ? null : { v: e.price, pushed: false };
  else {
    const srcs = e.sources.map((s) => pushedPrice(s, m));
    if (srcs.some((s) => s == null)) return null;
    const vals = srcs as { v: number; pushed: boolean }[];
    switch (e.type) {
      case "MostRecentOf":
      case "CappedMostRecentOf": {
        const lo = Math.min(...vals.map((x) => x.v));
        const hi = Math.max(...vals.map((x) => x.v));
        if (e.maxDivergenceBps != null && (hi - lo) * 10_000 > lo * e.maxDivergenceBps) return null;
        // The attacker refreshes the pool entry last, so it is the most recent.
        const pushed = vals.filter((x) => x.pushed);
        r = pushed.length ? { v: Math.max(...pushed.map((x) => x.v)), pushed: true } : vals[0]!;
        break;
      }
      case "MultiplicationChain":
        r = { v: vals.reduce((a, x) => a * x.v, 1), pushed: vals.some((x) => x.pushed) };
        break;
      default:
        r = vals[0]!;
    }
    if (e.cap?.price != null) r = { ...r, v: Math.min(r.v, e.cap.price) };
    if (e.floor?.price != null) r = { ...r, v: Math.max(r.v, e.floor.price) };
  }
  if (r && e.refPrice && e.refPrice.entry.price != null) {
    const ref = e.refPrice.entry.price;
    if (Math.abs(r.v - ref) * 10_000 > ref * (e.refPrice.toleranceBps || 10_000)) return null;
  }
  return r;
}

/** A reserve's price chain is the product of its entries. */
export function chainPrice(chain: GuardNode[], m: number): number | null {
  let p = 1;
  for (const e of chain) {
    const r = pushedPrice(e, m);
    if (r == null) return null;
    p *= r.v;
  }
  return p;
}

/**
 * The largest rise in the chain's price a pool push reaches before a Scope guard stops it, scanning pool moves up
 * to `maxMultiplier` in `step` increments. 0 when the chain is clamped or holds no pool.
 */
export function maxScopeMove(chain: GuardNode[], maxMultiplier = 4, step = 0.0025): number {
  const p0 = chainPrice(chain, 1);
  if (!p0) return 0;
  let best = 0;
  for (let m = 1 + step; m <= maxMultiplier + 1e-9; m += step) {
    const p = chainPrice(chain, m);
    if (p == null) break;
    best = Math.max(best, p / p0 - 1);
  }
  return best;
}
