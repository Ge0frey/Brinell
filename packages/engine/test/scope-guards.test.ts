import { describe, expect, it } from "vitest";
import { chainPrice, maxScopeMove, pushedPrice, type GuardNode } from "../src/scope-guards.ts";

const leaf = (price: number, extra: Partial<GuardNode> = {}): GuardNode => ({
  type: "PythLazer", price, pool: null, twapPeriod: null, sources: [], maxDivergenceBps: null, cap: null, floor: null, refPrice: null, ...extra,
});
const pool = (price: number) => leaf(price, { type: "OrcaWhirlpoolAtoB", pool: { dex: "orca" } });

describe("Scope guards on a pool push", () => {
  // PST's chain on Kamino today: CappedFloored(cap = floor = Pyth) over MostRecentOf(Pyth, Orca pool; 100 bp).
  const pyth = leaf(1.15343);
  const mostRecent = leaf(1.15343, { type: "MostRecentOf", sources: [pyth, pool(1.15308)], maxDivergenceBps: 100 });
  const clamped = leaf(1.15343, { type: "CappedFloored", sources: [mostRecent], cap: pyth, floor: pyth });

  it("a cap and floor on the same off-chain entry leave no move at all", () => {
    expect(maxScopeMove([clamped])).toBe(0);
    expect(chainPrice([clamped], 1.005)).toBeCloseTo(1.15343, 10);
  });

  it("MostRecentOf without a clamp lets the pool lead only within its max divergence", () => {
    const move = maxScopeMove([mostRecent]);
    expect(move).toBeGreaterThan(0.0095);
    expect(move).toBeLessThanOrEqual(0.0103);
    expect(pushedPrice(mostRecent, 1.05)).toBeNull();
  });

  it("a reference price skips updates beyond its tolerance", () => {
    const withRef = pool(1);
    withRef.refPrice = { entry: leaf(1), toleranceBps: 500 };
    expect(pushedPrice(withRef, 1.04)?.v).toBeCloseTo(1.04, 10);
    expect(pushedPrice(withRef, 1.06)).toBeNull();
  });

  it("a bare pool entry moves with the push, up to the scan's limit", () => {
    expect(maxScopeMove([pool(2)], 1.5)).toBeCloseTo(0.5, 6);
  });

  it("a multiplication chain carries the push through, and a TWAP entry does not move", () => {
    const product = leaf(1, { type: "MultiplicationChain", sources: [pool(0.97), leaf(1.075)] });
    expect(chainPrice([product], 1.1)! / chainPrice([product], 1)!).toBeCloseTo(1.1, 10);
    const twap = leaf(1, { type: "ScopeTwap1h", twapPeriod: "1h", sources: [pool(1)] });
    expect(maxScopeMove([twap])).toBe(0);
  });
});
