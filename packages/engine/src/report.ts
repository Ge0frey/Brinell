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
  /** A What-if priced from a constant-product pool. */
  ScopeConstantProduct = 6,
}

/** u64::MAX in the program: an unbounded safe cap, or a ratio with no feasible move to divide by. */
export const U64_MAX = (1n << 64n) - 1n;

export type Dex = "orca" | "raydium" | "meteora" | "saber" | "cpmm";

/** A Scope entry as stored in the inputs: what the guard maths needs, plus its index and name for display. */
export interface StoredScopeEntry {
  index: number;
  name: string;
  type: string;
  price: number | null;
  /** The pool address when the entry reads a pool; a push moves these entries. */
  pool: string | null;
  twapPeriod: string | null;
  sources: StoredScopeEntry[];
  maxDivergenceBps: number | null;
  cap: { index: number; price: number | null } | null;
  floor: { index: number; price: number | null } | null;
  refPrice: { entry: { index: number; price: number | null }; toleranceBps: number } | null;
}

/** Concentrated liquidity (Orca Whirlpool, Raydium CLMM): √price, liquidity and the initialized ticks a push can reach. */
export interface ClmmState {
  kind: "clmm";
  sqrtPriceX64: string;
  liquidity: string;
  tickCurrent: number;
  /** [tick index, liquidityNet] pairs, ascending. */
  ticks: [number, string][];
  coveredFrom: number;
  coveredTo: number;
}

/** Constant product: the two balances, in base units. */
export interface CpmmState {
  kind: "cpmm";
  reserveA: string;
  reserveB: string;
}

/** Meteora DLMM: bins of constant price, each holding X and Y. */
export interface DlmmState {
  kind: "dlmm";
  binStep: number;
  activeId: number;
  /** [bin id, amount X, amount Y], ascending by id. */
  bins: [number, string, string][];
  coveredFrom: number;
  coveredTo: number;
}

/** Saber-style StableSwap: amplification and the two balances. */
export interface StableSwapState {
  kind: "stableswap";
  amp: string;
  reserveA: string;
  reserveB: string;
}

export type PoolState = ClmmState | CpmmState | DlmmState | StableSwapState;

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
    depositLimit: string;
    totalDeposits: string;
    /** False when the reserve counts as collateral only inside an elevation group. */
    collateralOutsideGroups: boolean;
    /** Elevation groups this reserve can be collateral in: group LTV, the one reserve it may borrow, and the limit on that. */
    groups: { id: number; ltvPct: number; debtReserve: string; borrowLimitAgainst: string }[];
    slot: number;
  };
  tokenInfo: {
    /** Heuristic bounds in USD; null when unset. */
    heuristicLower: number | null;
    heuristicUpper: number | null;
    /** A Scope EMA of the pool and its period; "external" when the TWAP averages no pool (a Pyth EMA); "off". */
    twap: "off" | "1h" | "8h" | "24h" | "7d" | "external";
    maxTwapDivergenceBps: number;
    maxAgePriceS: number;
    maxAgeTwapS: number;
  };
  /** The price chain. A What-if describes the chain it supposes; null when the reserve reads no Scope feed. */
  scope: {
    feed: string | null;
    chain: StoredScopeEntry[];
    /** The price the chain reads now, in USD: P0. */
    priceNow: number;
  } | null;
  sourcePool: {
    dex: Dex;
    address: string;
    mintA: string;
    mintB: string;
    decimalsA: number;
    decimalsB: number;
    /** True when the reserve's price is A's price in B (it rises as A gets dearer), false when it is B's in A. */
    aToB: boolean;
    /** Fee on the input, in millionths. */
    feeRate: number;
    /** USD price of the token a push pays in (B when aToB, else A), and where it came from. */
    paidUsd: number;
    paidUsdSource: string;
    slot: number;
    state: PoolState;
  } | null;
  /** Coingecko's other pools for the token: the arbitrage a held price leaks into. */
  otherPools: {
    address: string;
    dex: string;
    name: string;
    /** USD value of the side that isn't the token: what arbitrage drains as the price is held up. */
    otherSideUsd: number;
    reserveUsd: number;
    tokenIsBase: boolean;
    baseBalance: string;
    quoteBalance: string;
  }[];
  /** Outside selling of the token from Coingecko trades, anomalous trades excluded. */
  flow: { sellUsdPerSecond: number; window: "24h"; trades: number; anomalousExcluded: number; coveredS: number } | null;
  borrowables: {
    reserve: string;
    symbol: string;
    decimals: number;
    priceUsd: number;
    /** Tokens the reserve holds that can be lent now. */
    available: string;
    /** The tighter of the borrow limit and the utilization block, base units. */
    borrowLimitLeft: string;
    /** What the limit on borrowing outside elevation groups still allows, base units. */
    outsideGroupsLeft: string;
    borrowFactorPct: number;
  }[];
  /** Unix seconds at which Coingecko's pools and trades were fetched; null when none were used. */
  coingeckoFetchedAt: number | null;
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
