import { describe, expect, it } from "vitest";
import {
  Q64,
  priceFromSqrt,
  roundTrip,
  sqrtPriceAtTick,
  swapExactIn,
  swapToSqrtPrice,
  tickAtSqrtPrice,
  type ClmmPool,
} from "../src/clmm.ts";

describe("tick maths", () => {
  it("tick 0 is a √price of exactly 1", () => {
    expect(sqrtPriceAtTick(0)).toBe(Q64);
  });

  // Float pow carries ~1e-11 of rounding at |i| = 400000; a wrong constant would be off by more than 1e-6.
  it("matches 1.0001^(i/2) to 1e-10 across the range", () => {
    for (const t of [-400000, -100000, -2231, -1, 1, 7, 88, 2231, 50000, 300000]) {
      const exact = Number(sqrtPriceAtTick(t)) / Number(Q64);
      const float = Math.pow(1.0001, t / 2);
      expect(Math.abs(exact / float - 1)).toBeLessThan(1e-10);
    }
  });

  it("is strictly increasing and inverts with tickAtSqrtPrice", () => {
    for (const t of [-50001, -3, 0, 4, 12345]) {
      expect(sqrtPriceAtTick(t + 1)).toBeGreaterThan(sqrtPriceAtTick(t));
      expect(tickAtSqrtPrice(sqrtPriceAtTick(t))).toBe(t);
      expect(tickAtSqrtPrice(sqrtPriceAtTick(t + 1) - 1n)).toBe(t);
    }
  });
});

// One position of liquidity L over [-10000, 10000], price 1, fee 0.3%.
const L = 10n ** 12n;
const single: ClmmPool = {
  sqrtPriceX64: Q64,
  liquidity: L,
  tickCurrent: 0,
  feeRate: 3000,
  ticks: [
    { index: -10000, liquidityNet: L },
    { index: 10000, liquidityNet: -L },
  ],
  coveredFrom: -20000,
  coveredTo: 20000,
};

describe("swaps inside one range follow the closed form", () => {
  it("pushing the price to p1 costs L(√p1 − 1) of B before fees and yields L(1 − 1/√p1) of A", () => {
    const target = sqrtPriceAtTick(2231); // about +25%
    const r = swapToSqrtPrice(single, target);
    const s1 = Number(target) / Number(Q64);
    const inNet = Number(L) * (s1 - 1);
    expect(Number(r.amountIn - r.fee)).toBeCloseTo(inNet, -1);
    expect(Number(r.amountOut)).toBeCloseTo(Number(L) * (1 - 1 / s1), -1);
    expect(Number(r.fee) / Number(r.amountIn)).toBeCloseTo(0.003, 6);
    expect(r.outOfRange).toBe(false);
    expect(priceFromSqrt(r.sqrtPriceX64)).toBeCloseTo(Math.pow(1.0001, 2231), 9);
  });

  it("exact-in reaches the same price the exact-to-price swap paid for", () => {
    const target = sqrtPriceAtTick(-1500);
    const a = swapToSqrtPrice(single, target);
    const b = swapExactIn(single, "AtoB", a.amountIn);
    expect(Number(b.amountOut - a.amountOut)).toBeGreaterThanOrEqual(0);
    expect(Number(b.amountOut - a.amountOut)).toBeLessThanOrEqual(1); // fee rounding, one raw unit
    expect(Number(b.sqrtPriceX64 - target)).toBeLessThanOrEqual(1);
  });

  it("a round trip loses only the fees, matching the closed form", () => {
    const f = 0.003;
    const r = roundTrip(single, 0.25);
    const s1 = Number(r.push.sqrtPriceX64) / Number(Q64);
    // Push: pay L(s1 − 1)/(1 − f) of B. Unwind: sell (1 − f)·L(1 − 1/s1) of A, landing at 1/s2 = 1/s1 + (1 − f)(1 − 1/s1).
    const paid = (Number(L) * (s1 - 1)) / (1 - f);
    const s2 = 1 / (1 / s1 + (1 - f) * (1 - 1 / s1));
    const back = Number(L) * (s1 - s2);
    expect(Number(r.loss)).toBeCloseTo(paid - back, -1);
    expect(r.outOfRange).toBe(false);
  });
});

describe("crossing ticks", () => {
  // Liquidity doubles above tick 1000.
  const stepped: ClmmPool = {
    ...single,
    ticks: [
      { index: -10000, liquidityNet: L },
      { index: 1000, liquidityNet: L },
      { index: 10000, liquidityNet: -2n * L },
    ],
  };

  it("adds liquidityNet going up and costs more past the step", () => {
    const flat = swapToSqrtPrice(single, sqrtPriceAtTick(3000));
    const step = swapToSqrtPrice(stepped, sqrtPriceAtTick(3000));
    expect(step.ticksCrossed).toBe(1);
    expect(step.liquidity).toBe(2n * L);
    const extra = Number(L) * (Number(sqrtPriceAtTick(3000)) - Number(sqrtPriceAtTick(1000))) / Number(Q64);
    expect(Number(step.amountIn - step.fee - (flat.amountIn - flat.fee))).toBeCloseTo(extra, -1);
  });

  it("reports out of range past the ticks it was given", () => {
    const r = swapToSqrtPrice({ ...single, coveredTo: 5000, ticks: [{ index: -10000, liquidityNet: L }] }, sqrtPriceAtTick(8000));
    expect(r.outOfRange).toBe(true);
    expect(r.sqrtPriceX64).toBe(sqrtPriceAtTick(5000));
  });
});
