// The reports Brinell publishes that are not a live reserve read as it stands: What-if scenarios.
// Until the engine computes them, each carries fixed output, published with engine version 0 and labeled
// "Fixed figures, not yet computed" wherever it is shown.
import { OracleKind, Status, U64_MAX, type ReportFigures } from "@brinell/engine";
import { whatIfReserve } from "./devnet.ts";

export interface LadderRow {
  pushPct: number;
  priceRead: number;
  holdS: number;
  spotCostUsd: number;
  holdCostUsd: number;
  gainUsd: number;
  worst?: boolean;
}

export interface WhatIfScenario {
  name: string;
  /** What changes against the live reserve, in a sentence. */
  summary: string;
  baseReserve: string;
  market: string;
  mint: string;
  symbol: string;
  ltvPct: number;
  depositLimit: bigint;
  pool: { dex: "orca"; address: string; label: string };
  twap: "1h";
  fixed: { figures: (slot: bigint) => ReportFigures; ladder: LadderRow[] };
}

/** PST in Kamino's Sentora Huma PST market: Scope clamps its Orca pool to a Pyth reading (cap = floor). */
export const PST_LIVE = {
  market: "CyyFApdfEzHM5dVowALutPiL3fZepMrThtQUed77A1KN",
  reserve: "5cuL2uZzVyGVh6yDXFaKFd1vBWMEPqskZsPwDMEgjtmk",
  mint: "59obFNBzyTBGowrkif5uK7ojS58vsuWz3ZCvg6tfZAGw",
  depositLimit: 27_500_000_000_000n,
};

/** The live report's fixed figures: what a clamped chain reads, before the engine has computed it. */
export const liveClampedFigures = (slot: bigint, currentCap: bigint): ReportFigures => ({
  status: Status.Safe,
  oracleKind: OracleKind.ScopePoolClamped,
  worstMoveBps: 0,
  costUsdMicro: 0n,
  gainUsdMicro: 0n,
  marginUsdMicro: 0n,
  ratioBps: U64_MAX,
  safeCap: U64_MAX,
  currentCap,
  slot,
  engineVersion: 0,
});

export const WHAT_IFS: WhatIfScenario[] = [
  {
    name: "PST read straight from its Orca PST/USDC pool, LTV 84%, cap 27.5M",
    summary: "PST priced from its Orca PST/USDC pool alone: no Pyth clamp and no heuristic bound, the 1 h TWAP check kept, LTV 84% and the cap at 27.5M PST as today.",
    baseReserve: PST_LIVE.reserve,
    market: PST_LIVE.market,
    mint: PST_LIVE.mint,
    symbol: "PST",
    ltvPct: 84,
    depositLimit: PST_LIVE.depositLimit,
    pool: { dex: "orca", address: "FCdB84kbytrT8JHsWLrWxPoquetmtcF1NZw7LYcgrQJE", label: "Orca PST–USDC" },
    twap: "1h",
    fixed: {
      figures: (slot) => ({
        status: Status.Unsafe,
        oracleKind: OracleKind.ScopeOrcaWhirlpool,
        worstMoveBps: 2500,
        costUsdMicro: 96_000_000_000n,
        gainUsdMicro: 310_000_000_000n,
        marginUsdMicro: -214_000_000_000n,
        ratioBps: 3097n,
        safeCap: 4_100_000_000_000n,
        currentCap: PST_LIVE.depositLimit,
        slot,
        engineVersion: 0,
      }),
      ladder: [
        { pushPct: 10, priceRead: 1.2686, holdS: 3840, spotCostUsd: 11_000, holdCostUsd: 38_000, gainUsd: 40_000 },
        { pushPct: 25, priceRead: 1.4416, holdS: 5460, spotCostUsd: 27_000, holdCostUsd: 69_000, gainUsd: 310_000, worst: true },
        { pushPct: 50, priceRead: 1.73, holdS: 7800, spotCostUsd: 58_000, holdCostUsd: 172_000, gainUsd: 420_000 },
      ],
    },
  },
];

export const whatIfFor = (reserve: string) => WHAT_IFS.find((w) => whatIfReserve(w.name).toBase58() === reserve) ?? null;
