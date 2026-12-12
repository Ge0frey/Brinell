// The shapes shared by the keeper, the web app, the CLI and the program: what goes into a report and what comes out.
// Money is micro-USD in integers; token amounts are base units as decimal strings, so the JSON hashes the same everywhere.

/** Matches the program's `Scenario` enum order. Also the last PDA seed byte. */
export enum Scenario {
  Live = 0,
  WhatIf = 1,
  Replay = 2,
}

/** Matches the program's `Status` enum order. Stale is not stored: readers derive it from `publishedAt`. */
export enum Status {
  Safe = 0,
  Unsafe = 1,
  UnderReview = 2,
  NotPoolPriced = 3,
}

/** How the reserve's price reaches it. Stored as the report's `oracle_kind` byte. */
export enum OracleKind {
  /** No pool in the price chain: Pyth, Chainlink, Switchboard, a fixed or yield price. No ladder. */
  NotPoolPriced = 0,
  /** A Scope chain ending in an Orca Whirlpool, reaching the reserve without a clamp. */
  ScopeOrcaWhirlpool = 1,
  /** A Scope chain ending in a Raydium CLMM pool, reaching the reserve without a clamp. */
  ScopeRaydiumClmm = 2,
  /** A Scope chain ending in a Meteora DLMM pool, reaching the reserve without a clamp. */
  ScopeMeteoraDlmm = 3,
  /**
   * A pool sits in the chain, but a cap and floor pin the reading to an off-chain feed: the pool can make the
   * refresh fail, never raise the price. Safe, with the guard named; no feasible upward move.
   */
  ScopePoolClamped = 4,
  /** The replayed 2022 Solend USDH feed: a Switchboard v1 aggregator reading a Saber StableSwap pool. */
  SwitchboardStableSwap = 5,
}

/** u64::MAX in the program: an unbounded safe cap, or a ratio with no feasible move to divide by. */
export const U64_MAX = (1n << 64n) - 1n;

export type Dex = "orca" | "raydium" | "meteora" | "saber";

/** A Scope guard that limits how far a pool can move the price the reserve reads. */
export type ScopeGuard =
  | { kind: "capFloor"; capEntry: number | null; floorEntry: number | null }
  | { kind: "mostRecentOf"; sources: number[]; maxDivergenceBps: number; maxAgeS: number | null }
  | { kind: "refPrice"; entry: number; toleranceBps: number };

/** Every value a report is computed from. Its canonical JSON's SHA-256 is the inputs hash. */
export interface ReportInputs {
  version: 1;
  scenario: "Live" | "WhatIf" | "Replay";
  market: string;
  reserve: {
    address: string;
    mint: string;
    symbol: string;
    decimals: number;
    ltvPct: number;
    /** Elevation-group LTV when the reserve's best group lends at a higher ratio. */
    elevationLtvPct: number | null;
    depositLimit: string;
    totalDeposits: string;
    slot: number;
  };
  tokenInfo: {
    /** Heuristic bounds, as decimal strings in USD; null when unset. */
    heuristicLower: string | null;
    heuristicUpper: string | null;
    twap: "off" | "1h" | "8h" | "24h" | "7d";
    maxTwapDivergenceBps: number;
    maxAgePriceS: number;
    maxAgeTwapS: number;
  };
  scope: {
    feed: string;
    chain: number[];
    entryType: string;
    priceAccount: string;
    priceNow: string;
    guards: ScopeGuard[];
  } | null;
  sourcePool: {
    dex: Dex;
    address: string;
    /** Pool direction that raises the reserve's price: swap token A in (true) or token B in. */
    aToB: boolean;
    feeRate: number;
    slot: number;
    /** DEX-specific state: ticks and liquidity, bins, or StableSwap balances and amplification. */
    state: Record<string, unknown>;
  } | null;
  otherPools: { address: string; type: string; baseBalance: string; quoteBalance: string; feeBps: number; source: "coingecko" }[];
  flow: { sellUsdPerSecond: number; window: "24h"; anomalousExcluded: number; source: "coingecko" } | null;
  borrowables: { reserve: string; symbol: string; priceUsd: string; available: string; borrowLimitLeft: string; borrowFactorPct: number }[];
}

/** What the engine returns and the keeper publishes. */
export interface ReportFigures {
  status: Status;
  oracleKind: OracleKind;
  worstMoveBps: number;
  costUsdMicro: bigint;
  gainUsdMicro: bigint;
  marginUsdMicro: bigint;
  ratioBps: bigint;
  safeCap: bigint;
  currentCap: bigint;
  slot: bigint;
  engineVersion: number;
}
