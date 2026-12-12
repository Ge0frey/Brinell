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
// before and after transaction 54Q1vXxoKKbhAimsQV76MsiPciLLzhv3SdYL66mczV2kMmqj8baSj1Ym69HmwXmx7AQqwyu3mDnfKaKnh4hHNBaS (slot 158,759,041).
// The transaction swaps through the pool six times; no admin-fee account changes balance in it.
const before = { usdh: 650_280.371387, usdc: 253_221.531068 };
const after = { usdh: 993.720252, usdc: 995_923.211265 };

describe("reproduces the 02:16:40 UTC pump on Saber", () => {
  const pool = (fee: bigint): StableSwapPool => ({ amp: 1000n, reserveIn: raw(before.usdc), reserveOut: raw(before.usdh), feeNumerator: fee, feeDenominator: 10_000n });
  const paid = raw(after.usdc) - raw(before.usdc);
  const left = raw(before.usdh) - raw(after.usdh);
  const relErr = (x: bigint) => Math.abs(Number(x - left)) / Number(left);

  it("fee-free maths match the pool's USDH outflow to 0.002%: the pool kept no trade fee that day", () => {
    expect(relErr(stableSwapExactIn(pool(0n), paid).amountOut)).toBeLessThan(0.00002);
  });

  it("a 4 bp fee kept in the pool, as the account holds today, would miss by more than 0.03%", () => {
    expect(relErr(stableSwapExactIn(pool(4n), paid).amountOut)).toBeGreaterThan(0.0003);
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
