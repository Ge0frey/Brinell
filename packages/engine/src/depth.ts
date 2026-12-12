// The source pool's round trip for a push on the reserve's price: lift the pool so the reserve reads P0·(1+x), then
// unwind, for whichever pool shape the inputs carry. Losses are in the paid token, converted to USD at its price.
import { priceFromSqrt, roundTrip, sqrtFromPrice, swapToSqrtPrice, type ClmmPool } from "./clmm.ts";
import { cpmmPushTo, cpmmRoundTrip } from "./cpmm.ts";
import { dlmmRoundTrip, type DlmmPool } from "./dlmm.ts";
import type { ReportInputs } from "./report.ts";
import { reversed, stableSwapExactIn, stableSwapSpotPrice, type StableSwapPool } from "./stableswap.ts";

export type SourcePool = NonNullable<ReportInputs["sourcePool"]>;

export interface RoundTrip {
  /** USD lost over the push and the unwind, fees both ways. */
  lossUsd: number;
  /** USD paid into the push. */
  pushUsd: number;
  /** True when the push ran past the depth read from chain: the loss is then a lower bound. */
  outOfRange: boolean;
}

export function clmmFromState(src: SourcePool): ClmmPool {
  if (src.state.kind !== "clmm") throw new Error("not a concentrated-liquidity pool");
  const s = src.state;
  return {
    sqrtPriceX64: BigInt(s.sqrtPriceX64),
    liquidity: BigInt(s.liquidity),
    tickCurrent: s.tickCurrent,
    feeRate: src.feeRate,
    ticks: s.ticks.map(([index, net]) => ({ index, liquidityNet: BigInt(net) })),
    coveredFrom: s.coveredFrom,
    coveredTo: s.coveredTo,
  };
}

export function dlmmFromState(src: SourcePool): DlmmPool {
  if (src.state.kind !== "dlmm") throw new Error("not a DLMM pool");
  const s = src.state;
  return {
    binStep: s.binStep,
    activeId: s.activeId,
    bins: new Map(s.bins.map(([id, x, y]) => [id, { x: BigInt(x), y: BigInt(y) }])),
    feeRate: src.feeRate,
    coveredFrom: s.coveredFrom,
    coveredTo: s.coveredTo,
  };
}

/** Round trip in the paid token's base units. `k` is the factor on the reserve's price (k > 1). */
function rawRoundTrip(src: SourcePool, k: number): { loss: bigint; paid: bigint; outOfRange: boolean } {
  const s = src.state;
  // The reserve reads A in B (aToB): raising it raises A's price in B, paying B. Otherwise it reads B in A: the
  // pool's A-in-B price falls by 1/k, paying A.
  const poolMove = src.aToB ? k : 1 / k;
  switch (s.kind) {
    case "clmm": {
      const r = roundTrip(clmmFromState(src), poolMove - 1);
      return { loss: r.loss, paid: r.push.amountIn, outOfRange: r.outOfRange };
    }
    case "dlmm": {
      const r = dlmmRoundTrip(dlmmFromState(src), poolMove);
      return { loss: r.loss, paid: r.push.amountIn, outOfRange: r.outOfRange };
    }
    case "cpmm": {
      const [rin, rout] = src.aToB ? [s.reserveB, s.reserveA] : [s.reserveA, s.reserveB];
      const r = cpmmRoundTrip({ reserveIn: BigInt(rin), reserveOut: BigInt(rout), feeRate: src.feeRate }, k);
      return { loss: r.loss, paid: r.push.amountIn, outOfRange: false };
    }
    case "stableswap": {
      const [rin, rout] = src.aToB ? [s.reserveB, s.reserveA] : [s.reserveA, s.reserveB];
      const pool: StableSwapPool = { amp: BigInt(s.amp), reserveIn: BigInt(rin), reserveOut: BigInt(rout), feeNumerator: BigInt(src.feeRate), feeDenominator: 1_000_000n };
      const target = stableSwapSpotPrice(pool) * k;
      // The price after paying `amount` in. A push that all but drains the other side leaves balances the invariant's
      // integer iteration can't settle on: such a push is past any target the search asks for.
      const priceAfter = (amount: bigint): number => {
        try {
          const r = stableSwapExactIn(pool, amount);
          return r.reserveOut <= 0n ? Infinity : stableSwapSpotPrice({ ...pool, reserveIn: r.reserveIn, reserveOut: r.reserveOut });
        } catch {
          return Infinity;
        }
      };
      // Grow the push from one pool's worth until it passes the target, then bisect.
      let lo = 0n;
      let hi = pool.reserveIn > 0n ? pool.reserveIn : 1n;
      for (let i = 0; i < 64 && priceAfter(hi) < target; i++) {
        lo = hi;
        hi *= 2n;
      }
      for (let i = 0; i < 200 && hi - lo > 1n; i++) {
        const mid = (lo + hi) / 2n;
        if (priceAfter(mid) < target) lo = mid;
        else hi = mid;
      }
      const push = stableSwapExactIn(pool, hi);
      const back = stableSwapExactIn(reversed({ ...pool, reserveIn: push.reserveIn, reserveOut: push.reserveOut }), push.amountOut);
      return { loss: hi - back.amountOut, paid: hi, outOfRange: false };
    }
  }
}

export function sourceRoundTrip(src: SourcePool, k: number): RoundTrip {
  const r = rawRoundTrip(src, k);
  const scale = 10 ** (src.aToB ? src.decimalsB : src.decimalsA);
  // On a fee-free curve, integer rounding can hand back a few base units more than the push paid: a round trip
  // never earns, so its loss stops at zero.
  const loss = r.loss > 0n ? r.loss : 0n;
  return { lossUsd: (Number(loss) / scale) * src.paidUsd, pushUsd: (Number(r.paid) / scale) * src.paidUsd, outOfRange: r.outOfRange };
}

/** The push alone, in base units, with which mint goes in and which comes out: what a pinned quote is checked against. */
export function sourcePush(src: SourcePool, k: number): { amountIn: bigint; amountOut: bigint; inMint: string; outMint: string } {
  const [inMint, outMint] = src.aToB ? [src.mintB, src.mintA] : [src.mintA, src.mintB];
  const s = src.state;
  const poolMove = src.aToB ? k : 1 / k;
  if (s.kind === "clmm") {
    const pool = clmmFromState(src);
    const r = swapToSqrtPrice(pool, sqrtFromPrice(priceFromSqrt(pool.sqrtPriceX64) * poolMove));
    return { amountIn: r.amountIn, amountOut: r.amountOut, inMint, outMint };
  }
  if (s.kind === "dlmm") {
    const r = dlmmRoundTrip(dlmmFromState(src), poolMove);
    return { amountIn: r.push.amountIn, amountOut: r.push.amountOut, inMint, outMint };
  }
  if (s.kind === "cpmm") {
    const [rin, rout] = src.aToB ? [s.reserveB, s.reserveA] : [s.reserveA, s.reserveB];
    const r = cpmmPushTo({ reserveIn: BigInt(rin), reserveOut: BigInt(rout), feeRate: src.feeRate }, k);
    return { amountIn: r.amountIn, amountOut: r.amountOut, inMint, outMint };
  }
  throw new Error("no pinned quote for a StableSwap source");
}
