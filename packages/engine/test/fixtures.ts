// Shared test inputs: a token priced 1 USD from one concentrated position, lent against USDC.
import { Q64, type ReportInputs, type StoredScopeEntry } from "../src/index.ts";

export const entry = (over: Partial<StoredScopeEntry>): StoredScopeEntry => ({
  index: 1, name: "TOKEN/USDC", type: "OrcaWhirlpoolAtoB", price: 1, pool: "POOL", twapPeriod: null, sources: [],
  maxDivergenceBps: null, cap: null, floor: null, refPrice: null, ...over,
});

/** A token priced 1 USD from one concentrated position (liquidity L over ticks ±30000), lent against USDC. */
export function inputs(over: {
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
