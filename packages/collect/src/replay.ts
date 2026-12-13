// The Solend USDH replay (F10): the 2 November 2022 loss rebuilt from onchain history. The fixture holds only values
// read from the transactions and accounts it cites, with each signature beside its value; `replayInputs` turns it into
// the same inputs a live reserve gets, so the engine prices the replay with the same maths. No network access.
import { PublicKey } from "@solana/web3.js";
import { Scenario, type ReportInputs } from "@brinell/engine";
import fixture from "../../../fixtures/replay/solend-usdh.json" with { type: "json" };
import { reportPda } from "./devnet.ts";

/** The pool's two balances (base units) before or after a cited transaction. */
export interface ReplayMoment {
  label: string;
  slot: number;
  time: string;
  signature: string;
  side: "pre" | "post";
  usdh: string;
  usdc: string;
}

/** A round result the feed logged, and the transaction that logged it. */
export interface FeedReading {
  price: number;
  slot: number;
  time: string;
  signature: string;
}

export interface ReplayFixture {
  id: string;
  about: string;
  sources: Record<string, { title: string; url: string }>;
  incident: { date: string; badDebtUsd: number; badDebtSource: string; attacker: string; borrower: string };
  pool: {
    dex: "saber";
    address: string;
    program: string;
    mintA: string;
    mintB: string;
    symbolA: string;
    symbolB: string;
    decimalsA: number;
    decimalsB: number;
    vaultA: string;
    vaultB: string;
    amp: string;
    ampSource: string;
    feeRate: number;
    feeSource: string;
    moments: ReplayMoment[];
    /** Every Saber swap in the push and the unwind, in order: what went into the pool and what came out. */
    swaps: { signature: string; in: "USDH" | "USDC"; amountIn: string; amountOut: string }[];
  };
  /** The attacker's own wallet across the push and the unwind: USDC spent, net, and USDH left over. */
  attackerCost: { usdcRaw: string; usdhKeptRaw: string; push: string; unwind: string; wallet: string };
  feed: { kind: string; address: string; before: FeedReading; wave0216: FeedReading; wave0253: FeedReading };
  reserve: {
    marketName: string;
    market: string;
    address: string;
    mint: string;
    symbol: string;
    decimals: number;
    ltvPct: number;
    liquidationThresholdPct: number;
    depositLimit: string;
    borrowLimit: string;
    configSignature: string;
    configTime: string;
    supplyVault: string;
    /** The USDH in the reserve's supply vault after the last transaction on it before the push. */
    deposits: { value: string; signature: string; slot: number; time: string; side: "pre" | "post"; account: string };
  };
  /** What the attacker could borrow in that market: each reserve's supply vault as the wave's borrow found it. */
  borrowables: {
    reserve: string;
    mint: string;
    symbol: string;
    decimals: number;
    supplyVault: string;
    available: string;
    signature: string;
    side: "pre" | "post";
    priceUsd: number;
  }[];
  /** Every borrow of the 02:16 wave, across the three Solend pools that listed USDH. */
  wave: { signature: string; slot: number; time: string; market: string; mint: string; symbol: string; amount: string; decimals: number }[];
}

export const SOLEND_USDH = fixture as ReplayFixture;

/** The moment the replay is priced at: the pool just before the attacker's push. */
export const replayStart = (f: ReplayFixture = SOLEND_USDH): ReplayMoment => f.pool.moments[0]!;

/**
 * The replay as engine inputs. The feed is a Switchboard v1 aggregator reading the Saber pool, with no guard, no TWAP
 * check and no heuristic bound; USDC is taken at $1, the only price the fixture assumes.
 */
export function replayInputs(f: ReplayFixture = SOLEND_USDH): ReportInputs {
  const start = replayStart(f);
  const p0 = f.feed.before.price;
  const r = f.reserve;
  return {
    version: 1,
    scenario: "Replay",
    market: r.market,
    reserve: {
      address: r.address,
      mint: r.mint,
      symbol: r.symbol,
      decimals: r.decimals,
      ltvPct: r.ltvPct,
      depositLimit: r.depositLimit,
      totalDeposits: r.deposits.value,
      collateralOutsideGroups: true,
      groups: [],
      slot: start.slot,
    },
    tokenInfo: { heuristicLower: null, heuristicUpper: null, twap: "off", maxTwapDivergenceBps: 0, maxAgePriceS: 0, maxAgeTwapS: 0 },
    scope: {
      feed: f.feed.address,
      chain: [
        {
          index: 0,
          name: "Switchboard v1 USDH/USD",
          type: "SwitchboardV1",
          price: p0,
          pool: f.pool.address,
          twapPeriod: null,
          sources: [],
          maxDivergenceBps: null,
          cap: null,
          floor: null,
          refPrice: null,
        },
      ],
      priceNow: p0,
    },
    sourcePool: {
      dex: "saber",
      address: f.pool.address,
      mintA: f.pool.mintA,
      mintB: f.pool.mintB,
      decimalsA: f.pool.decimalsA,
      decimalsB: f.pool.decimalsB,
      aToB: true,
      feeRate: f.pool.feeRate,
      paidUsd: 1,
      paidUsdSource: "USDC taken at $1",
      slot: start.slot,
      state: { kind: "stableswap", amp: f.pool.amp, reserveA: start.usdh, reserveB: start.usdc },
    },
    otherPools: [],
    flow: null,
    borrowables: f.borrowables.map((b) => ({
      reserve: b.reserve,
      symbol: b.symbol,
      decimals: b.decimals,
      priceUsd: b.priceUsd,
      available: b.available,
      borrowLimitLeft: b.available,
      outsideGroupsLeft: b.available,
      borrowFactorPct: 100,
    })),
    coingeckoFetchedAt: null,
  };
}

/** The replay report's account on devnet: Brinell's report PDA for the fixture's market and reserve, scenario Replay. */
export const replayReportAddress = (f: ReplayFixture = SOLEND_USDH) =>
  reportPda(new PublicKey(f.reserve.market), new PublicKey(f.reserve.address), Scenario.Replay).toBase58();
