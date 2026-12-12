import { describe, expect, it } from "vitest";
import {
  Model,
  OracleKind,
  Q64,
  Status,
  U64_MAX,
  computeReport,
  cpmmArbitrageLoss,
  cpmmExactIn,
  cpmmRoundTrip,
  cpmmRoundTripClosedForm,
  emaAfter,
  emaAlpha,
  samplesToReach,
  type ReportInputs,
  type StoredScopeEntry,
} from "../src/index.ts";

const entry = (over: Partial<StoredScopeEntry>): StoredScopeEntry => ({
  index: 1, name: "TOKEN/USDC", type: "OrcaWhirlpoolAtoB", price: 1, pool: "POOL", twapPeriod: null, sources: [],
  maxDivergenceBps: null, cap: null, floor: null, refPrice: null, ...over,
});

/** A token priced 1 USD from one concentrated position (liquidity L over ticks ±30000), lent against USDC. */
function inputs(over: {
  ltvPct?: number; liquidity?: bigint; feeRate?: number; heuristicUpper?: number | null; twap?: ReportInputs["tokenInfo"]["twap"];
  divergenceBps?: number; borrowUsd?: number; depositLimit?: string; totalDeposits?: string; chain?: StoredScopeEntry[];
  otherPools?: ReportInputs["otherPools"]; sellUsdPerSecond?: number; groups?: ReportInputs["reserve"]["groups"]; outside?: boolean;
} = {}): ReportInputs {
  const borrow = BigInt(Math.round((over.borrowUsd ?? 1_000_000) * 1e6)).toString();
  return {
    version: 1,
    scenario: "WhatIf",
    market: "MARKET",
    reserve: {
      address: "RESERVE", mint: "MINT", symbol: "TOKEN", decimals: 6, ltvPct: over.ltvPct ?? 80,
      depositLimit: over.depositLimit ?? "50000000000000", totalDeposits: over.totalDeposits ?? "1000000000000",
      collateralOutsideGroups: over.outside ?? true, groups: over.groups ?? [], slot: 1,
    },
    tokenInfo: {
      heuristicLower: null, heuristicUpper: over.heuristicUpper ?? null, twap: over.twap ?? "off",
      maxTwapDivergenceBps: over.divergenceBps ?? 0, maxAgePriceS: 120, maxAgeTwapS: 240,
    },
    scope: { feed: "FEED", chain: over.chain ?? [entry({})], priceNow: 1 },
    sourcePool: {
      dex: "orca", address: "POOL", mintA: "MINT", mintB: "USDC", decimalsA: 6, decimalsB: 6, aToB: true,
      feeRate: over.feeRate ?? 3000, paidUsd: 1, paidUsdSource: "fixed", slot: 1,
      state: {
        kind: "clmm", sqrtPriceX64: Q64.toString(), liquidity: (over.liquidity ?? 10n ** 12n).toString(), tickCurrent: 0,
        ticks: [[-30000, (over.liquidity ?? 10n ** 12n).toString()], [30000, (-(over.liquidity ?? 10n ** 12n)).toString()]],
        coveredFrom: -30000, coveredTo: 30000,
      },
    },
    otherPools: over.otherPools ?? [],
    flow: over.sellUsdPerSecond != null ? { sellUsdPerSecond: over.sellUsdPerSecond, window: "24h", trades: 10, anomalousExcluded: 0, coveredS: 86400 } : null,
    borrowables: [{ reserve: "USDC_RESERVE", symbol: "USDC", decimals: 6, priceUsd: 1, available: borrow, borrowLimitLeft: borrow, outsideGroupsLeft: borrow, borrowFactorPct: 100 }],
    coingeckoFetchedAt: null,
  };
}

describe("spot cost (F2.1)", () => {
  it("a constant-product source pool's round trip equals the closed form to the cent", () => {
    for (const [rin, rout, fee, x] of [[1_000_000, 500_000, 3000, 0.25], [250_000, 4_000_000, 2500, 0.1], [9_000_000, 3_000, 10_000, 0.5]] as const) {
      const base = inputs();
      const cp: ReportInputs = {
        ...base,
        sourcePool: { ...base.sourcePool!, dex: "cpmm", feeRate: fee, state: { kind: "cpmm", reserveA: String(rout * 1e6), reserveB: String(rin * 1e6) } },
      };
      const move = new Model(cp).move(x);
      expect(move.hold.path).toBe("none");
      expect(Math.abs(move.costUsd - cpmmRoundTripClosedForm(rin, rout, fee, 1 + x))).toBeLessThan(0.01);
    }
  });

  it("a fee-free constant-product round trip loses only rounding", () => {
    const r = cpmmRoundTrip({ reserveIn: 10n ** 12n, reserveOut: 5n * 10n ** 11n, feeRate: 0 }, 1.25);
    expect(r.loss).toBeGreaterThanOrEqual(0n);
    expect(r.loss).toBeLessThan(3n);
  });

  it("arbitrage drained from a held pool is otherSide · (√k − 1)², as simulated", () => {
    const pool = { reserveIn: 2_000_000n * 10n ** 6n, reserveOut: 1_000_000n * 10n ** 6n, feeRate: 0 };
    const k = 1.25;
    const net = BigInt(Math.round(Number(pool.reserveIn) * (Math.sqrt(k) - 1)));
    const buy = cpmmExactIn(pool, net);
    const sold = (Number(buy.amountOut) * 2 * k) / 1e6; // tokens sold at the held price, 2 USD · k each
    expect(sold - Number(net) / 1e6).toBeCloseTo(cpmmArbitrageLoss(2_000_000, k), 0);
  });
});

describe("klend's heuristic bound (F2.3)", () => {
  it("refuses +50% when the upper bound is below P0 · 1.5, and the fourth row is the heuristic maximum", () => {
    const c = computeReport(inputs({ heuristicUpper: 1.4 }), 1n);
    const row = (label: string) => c.ladder.find((r) => r.label === label)!;
    expect(row("+50%").move.refused).toBe("heuristic");
    expect(row("+25%").move.refused).toBeNull();
    const top = c.ladder.find((r) => r.note === "heuristic max")!;
    expect(top.move.x).toBeCloseTo(0.4, 9);
    expect(top.move.refused).toBeNull();
    expect(c.ladder).toHaveLength(4);
    expect(c.moves.every((m) => m.x <= 0.4 + 1e-9 || m.refused === "heuristic")).toBe(true);
  });
});

describe("safe cap and status (F3.1)", () => {
  it("is unbounded and Safe when LTV · (1 + x) ≤ 1 at every allowed x", () => {
    for (const [ltvPct, heuristicUpper] of [[50, 1.9], [25, null], [80, 1.25]] as const) {
      const c = computeReport(inputs({ ltvPct, heuristicUpper, liquidity: 10n ** 6n, feeRate: 0 }), 1n);
      expect(c.figures.status).toBe(Status.Safe);
      expect(c.figures.safeCap).toBe(U64_MAX);
      expect(c.moves.filter((m) => !m.refused).every((m) => m.gainUsd <= 0)).toBe(true);
    }
  });

  it("is Unsafe on a thin pool with a high LTV, with a bounded safe cap below the deposit limit", () => {
    const c = computeReport(inputs({ ltvPct: 90, liquidity: 10n ** 9n }), 1n);
    expect(c.figures.status).toBe(Status.Unsafe);
    expect(c.figures.marginUsdMicro).toBeLessThan(0n);
    expect(c.figures.ratioBps).toBeLessThan(10_000n);
    expect(c.figures.safeCap).toBeLessThan(BigInt(inputs().reserve.depositLimit));
    expect(c.figures.oracleKind).toBe(OracleKind.ScopeOrcaWhirlpool);
  });
});

// A seeded generator, so a failure names its case.
function rng(seed: number) {
  return () => ((seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31) / 2 ** 31);
}

describe("safe cap property (F3.3)", () => {
  it("profit is at most 0 at the safe cap and positive 1% above it", () => {
    const rand = rng(7);
    let bounded = 0;
    for (let i = 0; i < 40; i++) {
      const twapOn = rand() < 0.5;
      const inp = inputs({
        ltvPct: 55 + Math.floor(rand() * 40),
        liquidity: 10n ** BigInt(8 + Math.floor(rand() * 5)),
        feeRate: [100, 500, 3000, 10_000][Math.floor(rand() * 4)]!,
        borrowUsd: 1e4 * 10 ** (rand() * 3),
        heuristicUpper: rand() < 0.5 ? 1 + 0.2 + rand() : null,
        twap: twapOn ? "1h" : "off",
        divergenceBps: twapOn ? 100 + Math.floor(rand() * 400) : 0,
        sellUsdPerSecond: rand(),
      });
      const c = computeReport(inp, 1n);
      if (c.safeCapTokens == null) continue;
      bounded++;
      const model = new Model(inp);
      const feasible = c.moves.filter((m) => !m.refused);
      const profitAt = (d: number) => Math.max(...feasible.map((m) => model.gainAt(m.x, d).gainUsd - m.costUsd));
      const total = Number(inp.reserve.totalDeposits) / 1e6;
      const capTokens = Number(c.figures.safeCap) / 1e6;
      expect(profitAt(capTokens - total), `case ${i}`).toBeLessThanOrEqual(1e-6);
      expect(profitAt(capTokens * 1.01 - total), `case ${i}`).toBeGreaterThan(0);
    }
    expect(bounded).toBeGreaterThan(10);
  });
});

describe("TWAP hold", () => {
  it("counts the samples an EMA needs, as iterating Scope's update does", () => {
    const a = emaAlpha(3600);
    expect(a).toBeCloseTo(2 / 121, 12);
    for (const [level, need] of [[1.25, 1.25 / 1.03], [1.5, 1.4], [4, 1.2136]]) {
      const n = samplesToReach(level, need, a);
      let e = 1;
      let k = 0;
      while (e < need) {
        e = a * level + (1 - a) * e;
        k++;
      }
      expect(n).toBe(k);
      expect(emaAfter(level, n, a)).toBeGreaterThanOrEqual(need - 1e-12);
    }
  });

  it("needs no hold when the push is within the divergence limit", () => {
    const m = new Model(inputs({ twap: "1h", divergenceBps: 500 })).move(0.04);
    expect(m.hold.path).toBe("none");
    expect(m.costUsd).toBeCloseTo(m.srcUsd, 9);
  });

  it("takes spikes when a steady hold would leak into deep arbitrage pools, and steady when spikes cost more", () => {
    const deep = [{ address: "OTHER", dex: "x", name: "TOKEN/USDC", otherSideUsd: 50_000_000, reserveUsd: 1e8, tokenIsBase: true, baseBalance: "0", quoteBalance: "0" }];
    const spiky = new Model(inputs({ twap: "1h", divergenceBps: 300, otherPools: deep })).move(0.25);
    expect(spiky.hold.path).toBe("spikes");
    expect(spiky.hold.costUsd).toBeLessThan(cpmmArbitrageLoss(50_000_000, 1.25));
    const steady = new Model(inputs({ twap: "1h", divergenceBps: 300, liquidity: 10n ** 15n })).move(0.25);
    expect(steady.hold.path).toBe("steady");
    expect(steady.hold.seconds).toBe(samplesToReach(1.25, 1.25 / 1.03, emaAlpha(3600)) * 30);
  });
});

describe("a TWAP the pool doesn't feed", () => {
  it("lets pushes within the divergence limit through with no hold, and refuses the rest", () => {
    const m = new Model(inputs({ twap: "external", divergenceBps: 300, ltvPct: 99 }));
    expect(m.refusal(0.03)).toBeNull();
    expect(m.move(0.03).hold.path).toBe("none");
    expect(m.refusal(0.031)).toBe("twap");
    const c = computeReport(inputs({ twap: "external", divergenceBps: 300 }), 1n);
    expect(c.moves.filter((x) => !x.refused).every((x) => x.x <= 0.03 + 1e-9)).toBe(true);
    for (const label of ["+10%", "+25%", "+50%"]) expect(c.ladder.find((r) => r.label === label)!.move.refused).toBe("twap");
    // No heuristic bound: the fourth row is the worst move that gets through.
    expect(c.ladder.find((r) => r.note === "the worst move")!.move.x).toBeLessThanOrEqual(0.03 + 1e-9);
  });
});

describe("gain", () => {
  it("deposits just enough to borrow everything: gain = cap − cap / ((1 + x) · LTV)", () => {
    const m = new Model(inputs({ ltvPct: 80, borrowUsd: 1000 }));
    const g = m.bestGain(0.5, Infinity);
    expect(g.borrowedUsd).toBeCloseTo(1000, 6);
    expect(g.depositTokens).toBeCloseTo(1000 / 1.2, 6);
    expect(g.gainUsd).toBeCloseTo(1000 - 1000 / 1.2, 6);
    expect(m.bestGain(0.5, 100).gainUsd).toBeCloseTo(100 * 1.2 - 100, 6);
  });

  it("uses an elevation group's LTV against its debt reserve when that pays more", () => {
    const base = inputs({ ltvPct: 60, borrowUsd: 1000 });
    const grouped = inputs({ ltvPct: 60, borrowUsd: 1000, groups: [{ id: 3, ltvPct: 90, debtReserve: "USDC_RESERVE", borrowLimitAgainst: String(U64_MAX) }] });
    expect(new Model(grouped).bestGain(0.25, Infinity).gainUsd).toBeGreaterThan(new Model(base).bestGain(0.25, Infinity).gainUsd);
    const only = inputs({ ltvPct: 60, borrowUsd: 1000, outside: false, groups: [{ id: 3, ltvPct: 90, debtReserve: "USDC_RESERVE", borrowLimitAgainst: "500000000" }] });
    expect(new Model(only).bestGain(0.25, Infinity).borrowedUsd).toBeCloseTo(500, 6);
  });

  it("reads a deposit limit of 0 as closed and u64::MAX as no cap", () => {
    expect(new Model(inputs({ depositLimit: "0" })).headroomTokens).toBe(0);
    expect(new Model(inputs({ depositLimit: U64_MAX.toString() })).headroomTokens).toBe(Infinity);
    const closed = computeReport(inputs({ depositLimit: "0", ltvPct: 90, liquidity: 10n ** 9n }), 1n);
    expect(closed.figures.status).toBe(Status.Safe);
  });
});

describe("oracle kinds", () => {
  it("a cap = floor clamp over the pool refuses every push: Safe, clamped, nothing to divide", () => {
    const clamp = entry({ index: 353, name: "CappedFloored", type: "CappedFloored", pool: null, sources: [entry({})], cap: { index: 479, price: 1 }, floor: { index: 479, price: 1 } });
    const c = computeReport(inputs({ chain: [clamp], heuristicUpper: 1.08 }), 1n);
    expect(c.figures.status).toBe(Status.Safe);
    expect(c.figures.oracleKind).toBe(OracleKind.ScopePoolClamped);
    expect(c.figures.ratioBps).toBe(U64_MAX);
    expect(c.figures.safeCap).toBe(U64_MAX);
    // Scope refuses at the refresh, before klend's heuristic bound would see the price.
    expect(c.ladder.every((r) => r.move.refused === "scope")).toBe(true);
  });

  it("a chain with no pool is not pool-priced", () => {
    const c = computeReport(inputs({ chain: [entry({ type: "PythLazer", pool: null })] }), 1n);
    expect(c.figures.status).toBe(Status.NotPoolPriced);
    expect(c.figures.oracleKind).toBe(OracleKind.NotPoolPriced);
  });
});
