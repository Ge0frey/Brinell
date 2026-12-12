import { describe, expect, it } from "vitest";
import { computeD, computeY, reversed, stableSwapExactIn, stableSwapSpotPrice, type StableSwapPool } from "../src/stableswap.ts";

const raw = (x: number) => BigInt(Math.round(x * 1e6)); // USDH and USDC both use 6 decimals

describe("StableSwap invariant", () => {
  it("D of a balanced pool is the sum of balances", () => {
    expect(computeD(1000n, raw(500_000), raw(500_000))).toBe(raw(1_000_000));
  });

  it("computeY inverts computeD", () => {
    const x = raw(650_280.371387);
    const y = raw(253_221.531068);
    const d = computeD(1000n, x, y);
    const back = computeY(1000n, x, d);
    expect(Number(back > y ? back - y : y - back)).toBeLessThanOrEqual(2);
  });

  it("prices a balanced pool at 1 and an imbalanced one above 1 for the scarce coin", () => {
    const balanced: StableSwapPool = { amp: 1000n, reserveIn: raw(1e6), reserveOut: raw(1e6), feeNumerator: 0n, feeDenominator: 1n };
    expect(stableSwapSpotPrice(balanced)).toBeCloseTo(1, 4);
    const scarceOut: StableSwapPool = { ...balanced, reserveIn: raw(995_923), reserveOut: raw(993.72) };
    expect(stableSwapSpotPrice(scarceOut)).toBeGreaterThan(10);
  });
});

// Saber USDH/USDC (MARpDPs5A7XiyCWPNH8GsMWPLxmwNn9SBmKvPa9LzgA), amp 1000, on 2 Nov 2022: the pool's balances
// before and after transaction 54Q1vXxoKKbhAimsQV76MsiPciLLzhv3SdYL66mczV2kMmqj8baSj1Ym69HmwXmx7AQqwyu3mDnfKaKnh4hHNBaS (slot 158,759,041),
// and the seven Saber swaps inside it (USDC in, USDH out, from its token transfers). The admin fee is zero, so the
// trade fee stays in the pool.
const before = { usdh: 650_280.371387, usdc: 253_221.531068 };
const after = { usdh: 993.720252, usdc: 995_923.211265 };
const swaps: [bigint, bigint][] = [
  [108000533678n, 108046418224n], [107843167300n, 107818227935n], [107584434817n, 107504738622n], [107240490645n, 107073359029n],
  [106779281073n, 106322288192n], [105999778218n, 99583612091n], [99253994466n, 12938007042n],
];

describe("reproduces the 02:16:40 UTC pump on Saber", () => {
  const pool = (fee: bigint): StableSwapPool => ({ amp: 1000n, reserveIn: raw(before.usdc), reserveOut: raw(before.usdh), feeNumerator: fee, feeDenominator: 10_000n });
  const paid = raw(after.usdc) - raw(before.usdc);

  /** Each swap's output, replayed in order from the balances before it, against the chain's: the worst relative miss. */
  const worstMiss = (fee: bigint) => {
    let usdc = raw(before.usdc);
    let usdh = raw(before.usdh);
    let worst = 0;
    for (const [amountIn, amountOut] of swaps) {
      const r = stableSwapExactIn({ amp: 1000n, reserveIn: usdc, reserveOut: usdh, feeNumerator: fee, feeDenominator: 10_000n }, amountIn);
      worst = Math.max(worst, Math.abs(Number(r.amountOut - amountOut)) / Number(amountOut));
      usdc += amountIn;
      usdh -= amountOut;
    }
    return worst;
  };

  it("the seven swaps add up to the transaction's change in the pool's balances", () => {
    expect(swaps.reduce((s, [i]) => s + i, 0n)).toBe(paid);
    expect(swaps.reduce((s, [, o]) => s + o, 0n)).toBe(raw(before.usdh) - raw(after.usdh));
  });

  it("with a 4 bp fee kept in the pool, as the account holds today, every swap's output matches to the raw unit's share", () => {
    expect(worstMiss(4n)).toBeLessThan(0.000001);
  });

  it("fee-free maths miss every swap by the fee: the pool charged its 4 bp that day", () => {
    let usdc = raw(before.usdc);
    let usdh = raw(before.usdh);
    for (const [amountIn, amountOut] of swaps) {
      const r = stableSwapExactIn({ amp: 1000n, reserveIn: usdc, reserveOut: usdh, feeNumerator: 0n, feeDenominator: 1n }, amountIn);
      expect(Number(r.amountOut - amountOut) / Number(amountOut)).toBeCloseTo(0.0004, 5);
      usdc += amountIn;
      usdh -= amountOut;
    }
  });

  it("taken as one swap, the seven look nearly fee-free: later swaps buy back the fees the earlier ones left in the pool", () => {
    const left = raw(before.usdh) - raw(after.usdh);
    const asOne = stableSwapExactIn(pool(0n), paid).amountOut;
    expect(Math.abs(Number(asOne - left)) / Number(left)).toBeLessThan(0.00002);
  });

  it("with no fee a full round trip returns what was paid, to within 100 raw units", () => {
    const p = pool(0n);
    const push = stableSwapExactIn(p, paid);
    const back = stableSwapExactIn(reversed({ ...p, reserveIn: push.reserveIn, reserveOut: push.reserveOut }), push.amountOut);
    expect(Number(paid > back.amountOut ? paid - back.amountOut : back.amountOut - paid)).toBeLessThan(100);
  });

  it("a fee kept in the pool makes the round trip cost far more than twice the fee: it stays at the scarce end", () => {
    const p = pool(4n);
    const push = stableSwapExactIn(p, paid);
    const back = stableSwapExactIn(reversed({ ...p, reserveIn: push.reserveIn, reserveOut: push.reserveOut }), push.amountOut);
    const loss = Number(paid - back.amountOut) / 1e6;
    expect(loss).toBeGreaterThan((2 * 0.0004 * Number(paid)) / 1e6);
    expect(loss).toBeLessThan((0.05 * Number(paid)) / 1e6);
  });
});
