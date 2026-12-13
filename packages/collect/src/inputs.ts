// Builds ReportInputs: every value a report is computed from, read from mainnet (Kamino, Scope, the source pool)
// and Coingecko (the token's other pools and its 24 h selling). Display-only data rides alongside, unhashed.
import { address } from "@solana/kit";
import { OracleKind, UNBOUNDED_MAX_MOVE, priceFromSqrt, type ReportInputs, type StoredScopeEntry } from "@brinell/engine";
import { tokenPools, tokenSellFlow, type CgPool, type Fetched, type CgFlow } from "./coingecko.ts";
import { whatIfReserve } from "./devnet.ts";
import { borrowRoom, fetchMarketReserves, fetchMarkets, fetchReserves, totalDeposits, type KaminoReserve } from "./kamino.ts";
import { traceOracle, type OraclePath } from "./oracle-path.ts";
import { readMeteoraDlmm } from "./meteora.ts";
import { readOrcaPool, readRaydiumPool, type PoolSnapshot } from "./pools.ts";
import type { MainnetRpc } from "./rpc.ts";
import type { WhatIfScenario } from "./scenarios.ts";
import { CheckError, KAMINO_MAIN_MARKET, READER_LABEL, checkMint, poolsForMint, type CheckParams, type CheckPool, type MintPools } from "./whatif-check.ts";

/** A Coingecko pool as SC2's pools table shows it. */
export interface PoolRow extends CgPool {
  role: "source" | "arbitrage";
}

/** What is shown next to the inputs but not hashed: Coingecko's full pool records and when they were fetched. */
export interface InputsMeta {
  builtAt: number;
  pools: PoolRow[];
  /** True when Coingecko failed and its last values (up to 24 h old) were used. */
  coingeckoFromFallback: boolean;
  /** The source pool's limits the depth maths leaves out, in words; empty when none apply. */
  depthNotes: string[];
}

export interface Built {
  inputs: ReportInputs;
  meta: InputsMeta;
  /** The live reserve's traced path; null for a What-if, whose supposed chain is in the inputs. */
  path: OraclePath | null;
}

/** Ticks read for a push up to the search bound, with room for the spikes at its top. */
const readMove = (maxX: number) => maxX + 0.05;

async function readPool(rpc: MainnetRpc, dex: string, pool: string, maxMove: number): Promise<PoolSnapshot> {
  if (dex === "orca") return readOrcaPool(rpc, address(pool), maxMove);
  if (dex === "raydium") return readRaydiumPool(rpc, address(pool), maxMove);
  throw new Error(`reading ${dex} pools isn't supported yet`);
}

function sourcePoolOf(snap: PoolSnapshot, aToB: boolean, paidUsd: number, paidUsdSource: string): NonNullable<ReportInputs["sourcePool"]> {
  return {
    dex: snap.dex,
    address: snap.address.toString(),
    mintA: snap.mintA.toString(),
    mintB: snap.mintB.toString(),
    decimalsA: snap.decimalsA,
    decimalsB: snap.decimalsB,
    aToB,
    feeRate: snap.clmm.feeRate,
    paidUsd,
    paidUsdSource,
    slot: Number(snap.slot),
    state: {
      kind: "clmm",
      sqrtPriceX64: snap.clmm.sqrtPriceX64.toString(),
      liquidity: snap.clmm.liquidity.toString(),
      tickCurrent: snap.clmm.tickCurrent,
      ticks: snap.clmm.ticks.map((t) => [t.index, t.liquidityNet.toString()] as [number, string]),
      coveredFrom: snap.clmm.coveredFrom,
      coveredTo: snap.clmm.coveredTo,
    },
  };
}

/** A's price in B, in whole tokens. */
const poolPrice = (snap: PoolSnapshot) => priceFromSqrt(snap.clmm.sqrtPriceX64) * 10 ** (snap.decimalsA - snap.decimalsB);

function depthNotes(snap: PoolSnapshot): string[] {
  const notes = [`${snap.dex === "orca" ? "Orca" : "Raydium"} charges at least its base fee of ${(snap.clmm.feeRate / 10_000).toFixed(2)}%; an adaptive or dynamic fee would make a push dearer, so the cost here is a lower bound`];
  if (snap.limitOrderTicks > 0) notes.push(`${snap.limitOrderTicks} ticks hold limit orders the depth maths leaves out; they would make a push dearer`);
  return notes;
}

/** The USD price of the token a push pays, from Coingecko's record of the pool, else from the chain itself. */
function paidPrice(
  paidMint: string, sourceAddr: string, pools: CgPool[], fallback: { usd: number; source: string }, fetchedAt: number | null,
): { usd: number; source: string } {
  const rec = pools.find((p) => p.address === sourceAddr);
  const cg = rec ? (rec.baseMint === paidMint ? rec.basePriceUsd : rec.quoteMint === paidMint ? rec.quotePriceUsd : null) : null;
  if (cg != null && cg > 0) return { usd: cg, source: `Coingecko price${fetchedAt ? `, ${new Date(fetchedAt * 1000).toISOString().slice(11, 16)} UTC` : ""}` };
  return fallback;
}

function borrowablesOf(all: KaminoReserve[], isCollateral: (b: KaminoReserve) => boolean): ReportInputs["borrowables"] {
  return all
    .filter((b) => !isCollateral(b) && b.status === 0 && b.borrowLimit > 0n)
    .map((b) => {
      const room = borrowRoom(b);
      return {
        reserve: b.address.toString(),
        symbol: b.symbol,
        decimals: b.decimals,
        priceUsd: b.marketPriceUsd,
        available: b.availableAmount.toString(),
        borrowLimitLeft: room.limitLeft.toString(),
        outsideGroupsLeft: room.outsideGroupsLeft.toString(),
        borrowFactorPct: b.borrowFactorPct,
      };
    });
}

function coingeckoInputs(mint: string, pools: Fetched<CgPool[]> | null, flow: Fetched<CgFlow> | null, sourceAddr: string | null) {
  const list = pools?.value ?? [];
  const otherPools: ReportInputs["otherPools"] = list
    .filter((p) => p.address !== sourceAddr && (p.baseMint === mint || p.quoteMint === mint))
    .map((p) => {
      const tokenIsBase = p.baseMint === mint;
      return {
        address: p.address,
        dex: p.dex,
        name: p.name,
        otherSideUsd: tokenIsBase ? p.quoteLiquidityUsd : p.baseLiquidityUsd,
        reserveUsd: p.reserveUsd,
        tokenIsBase,
        baseBalance: p.baseBalance,
        quoteBalance: p.quoteBalance,
      };
    })
    .filter((p) => p.otherSideUsd > 0);
  const f = flow?.value;
  return {
    otherPools,
    flow: f ? { sellUsdPerSecond: f.sellUsd / f.coveredS, window: "24h" as const, trades: f.trades, anomalousExcluded: f.anomalousExcluded, coveredS: f.coveredS } : null,
    fetchedAt: pools || flow ? Math.min(pools?.fetchedAt ?? Infinity, flow?.fetchedAt ?? Infinity) : null,
    rows: list.map((p) => ({ ...p, role: p.address === sourceAddr ? ("source" as const) : ("arbitrage" as const) })),
    fallback: !!(pools?.fromFallback || flow?.fromFallback),
  };
}

async function marketContext(rpc: MainnetRpc, r: KaminoReserve) {
  const [[market], all] = await Promise.all([fetchMarkets(rpc, [r.market]), fetchMarketReserves(rpc, r.market)]);
  const groups = (market?.elevationGroups ?? [])
    .filter((g) => r.elevationGroups.includes(g.id) && g.allowNewLoans && g.debtReserve.toString() !== "11111111111111111111111111111111")
    .map((g) => ({ id: g.id, ltvPct: g.ltvPct, debtReserve: g.debtReserve.toString(), borrowLimitAgainst: (r.borrowLimitAgainstInGroup[g.id - 1] ?? 0n).toString() }));
  return { groups, borrowables: borrowablesOf(all, (b) => b.address === r.address) };
}

/** A live reserve as it stands: its own chain, guards, limits and market. */
export async function buildLiveInputs(rpc: MainnetRpc, reserve: string): Promise<Built> {
  const [r] = await fetchReserves(rpc, [reserve]);
  if (!r) throw new Error(`reserve ${reserve} not found`);
  const [path, ctx, slot] = await Promise.all([traceOracle(rpc, r), marketContext(rpc, r), rpc.getSlot().send()]);
  const pooled = path.kind !== OracleKind.NotPoolPriced;
  const clamped = path.kind === OracleKind.ScopePoolClamped;
  const [pools, flow] = pooled ? await Promise.all([tokenPools(r.mint), tokenSellFlow(r.mint)]) : [null, null];
  const heuristicUpper = r.oracle.heuristic.upper || null;
  let sourcePool: ReportInputs["sourcePool"] = null;
  let notes: string[] = [];
  // A clamped chain refuses every push, so the source pool's depth isn't needed.
  if (pooled && !clamped && path.pool && path.priceNow) {
    const maxX = heuristicUpper ? Math.max(0, heuristicUpper / path.priceNow - 1) : UNBOUNDED_MAX_MOVE;
    const snap = await readPool(rpc, path.pool.dex, path.pool.address, readMove(maxX));
    const aToB = path.pool.direction === "AtoB";
    const paidMint = (aToB ? snap.mintB : snap.mintA).toString();
    const p = poolPrice(snap);
    const paid = paidPrice(paidMint, path.pool.address, pools?.value ?? [], { usd: aToB ? path.priceNow / p : path.priceNow * p, source: "Scope chain ÷ pool price" }, pools?.fetchedAt ?? null);
    sourcePool = sourcePoolOf(snap, aToB, paid.usd, paid.source);
    notes = depthNotes(snap);
  }
  const cg = coingeckoInputs(r.mint.toString(), pools, flow, path.pool?.address ?? null);
  const inputs: ReportInputs = {
    version: 1,
    scenario: "Live",
    market: r.market.toString(),
    reserve: {
      address: r.address.toString(),
      mint: r.mint.toString(),
      symbol: r.symbol,
      decimals: r.decimals,
      ltvPct: r.ltvPct,
      depositLimit: r.depositLimit.toString(),
      totalDeposits: totalDeposits(r).toString(),
      collateralOutsideGroups: !r.collateralOnlyInGroup,
      groups: ctx.groups,
      slot: Number(slot),
    },
    tokenInfo: {
      heuristicLower: r.oracle.heuristic.lower || null,
      heuristicUpper,
      twap: twapOf(path, r),
      maxTwapDivergenceBps: r.oracle.maxTwapDivergenceBps,
      maxAgePriceS: r.oracle.maxAgePriceSeconds,
      maxAgeTwapS: r.oracle.maxAgeTwapSeconds,
    },
    scope: pooled && path.priceNow != null ? { feed: path.feed, chain: path.entries, priceNow: path.priceNow } : null,
    sourcePool,
    otherPools: cg.otherPools,
    flow: cg.flow,
    borrowables: ctx.borrowables,
    coingeckoFetchedAt: cg.fetchedAt,
  };
  return { inputs, meta: { builtAt: Math.floor(Date.now() / 1000), pools: cg.rows, coingeckoFromFallback: cg.fallback, depthNotes: notes }, path };
}

/**
 * klend checks the TWAP only when the reserve names a TWAP chain and a divergence limit. A Scope EMA of the pool has a
 * period a push must outlast; an EMA from elsewhere (Pyth's, say) doesn't move with the pool at all.
 */
function twapOf(path: OraclePath, r: KaminoReserve): ReportInputs["tokenInfo"]["twap"] {
  if (!r.oracle.twapChain.length || r.oracle.maxTwapDivergenceBps <= 0) return "off";
  const p = path.twapPeriod;
  if (p === "1h" || p === "8h" || p === "24h" || p === "7d") return p;
  if (path.twapExternal) return "external";
  throw new Error(`the TWAP chain's period ${p ?? "(none)"} isn't one Brinell models`);
}

/**
 * A What-if: the base reserve's market, limits and Coingecko data, with the price read straight from the scenario's
 * pool, no clamp and no heuristic bound, at the scenario's LTV and cap.
 */
export async function buildWhatIfInputs(rpc: MainnetRpc, w: WhatIfScenario): Promise<Built> {
  const [r] = await fetchReserves(rpc, [w.baseReserve]);
  if (!r) throw new Error(`reserve ${w.baseReserve} not found`);
  const [ctx, snap, pools, flow] = await Promise.all([
    marketContext(rpc, r),
    readPool(rpc, w.pool.dex, w.pool.address, readMove(UNBOUNDED_MAX_MOVE)),
    tokenPools(w.mint),
    tokenSellFlow(w.mint),
  ]);
  const aToB = snap.mintA.toString() === w.mint;
  const paidMint = (aToB ? snap.mintB : snap.mintA).toString();
  const p = poolPrice(snap);
  const oriented = aToB ? p : 1 / p;
  const paid = paidPrice(paidMint, w.pool.address, pools.value, { usd: r.marketPriceUsd / oriented, source: `Kamino's ${w.symbol} price ÷ pool price` }, pools.fetchedAt);
  const priceNow = oriented * paid.usd;
  const entry: StoredScopeEntry = {
    index: 0,
    name: `${w.symbol} in USD from ${w.pool.label}`,
    type: aToB ? "OrcaWhirlpoolAtoB" : "OrcaWhirlpoolBtoA",
    price: priceNow,
    pool: w.pool.address,
    twapPeriod: null,
    sources: [],
    maxDivergenceBps: null,
    cap: null,
    floor: null,
    refPrice: null,
  };
  const cg = coingeckoInputs(w.mint, pools, flow, w.pool.address);
  const inputs: ReportInputs = {
    version: 1,
    scenario: "WhatIf",
    market: w.market,
    reserve: {
      address: whatIfReserve(w.name).toBase58(),
      mint: w.mint,
      symbol: w.symbol,
      decimals: r.decimals,
      ltvPct: w.ltvPct,
      depositLimit: w.depositLimit.toString(),
      totalDeposits: totalDeposits(r).toString(),
      collateralOutsideGroups: true,
      groups: [],
      slot: Number(snap.slot),
    },
    tokenInfo: {
      heuristicLower: null,
      heuristicUpper: null,
      twap: w.twap,
      maxTwapDivergenceBps: r.oracle.maxTwapDivergenceBps,
      maxAgePriceS: r.oracle.maxAgePriceSeconds,
      maxAgeTwapS: r.oracle.maxAgeTwapSeconds,
    },
    scope: { feed: null, chain: [entry], priceNow },
    sourcePool: sourcePoolOf(snap, aToB, paid.usd, paid.source),
    otherPools: cg.otherPools,
    flow: cg.flow,
    borrowables: ctx.borrowables,
    coingeckoFetchedAt: cg.fetchedAt,
  };
  return { inputs, meta: { builtAt: Math.floor(Date.now() / 1000), pools: cg.rows, coingeckoFromFallback: cg.fallback, depthNotes: depthNotes(snap) }, path: null };
}

/** A what-if from SC3: the inputs, the pool the curator picked, and the market it borrows against. */
export interface CheckBuilt extends Built {
  pool: CheckPool;
  mintPools: MintPools;
  marketName: string;
}

/** Kamino's limits on a price's age don't enter the maths; a what-if takes the tracked PST reserve's. */
const CHECK_MAX_AGE_S = 600;

/**
 * A what-if listing (F13): the token priced straight from the pool the curator picked, with their LTV, cap, TWAP
 * period, divergence and heuristic bound, borrowing against Kamino's Main market. Nothing is published.
 */
export async function buildCheckInputs(rpc: MainnetRpc, p: CheckParams): Promise<CheckBuilt> {
  const [{ decimals }, mintPools] = await Promise.all([checkMint(rpc, p.mint), poolsForMint(rpc, p.mint)]);
  const pool = mintPools.pools.find((x) => x.address === p.pool);
  if (!pool) throw new CheckError("pool-not-listed", "That pool isn't one of Coingecko's pools for this token.");
  if (!pool.reader) throw new CheckError("pool-unreadable", "Brinell can't read this kind of pool's depth: pick an Orca, Raydium CLMM or Meteora DLMM pool.");
  const symbol = mintPools.symbol;
  const label = `${READER_LABEL[pool.reader]} ${pool.name.split(" ").slice(0, 3).join(" ").replace(" / ", "–")}`;
  const [all, source] = await Promise.all([
    fetchMarketReserves(rpc, KAMINO_MAIN_MARKET),
    readSource(rpc, pool, p.mint, readMove(UNBOUNDED_MAX_MOVE)),
  ]);
  const paid = paidPrice(source.paidMint, pool.address, mintPools.pools, { usd: NaN, source: "" }, mintPools.fetchedAt);
  if (!Number.isFinite(paid.usd) || paid.usd <= 0) throw new CheckError("no-price", `Coingecko has no USD price for ${pool.pair}, the pool's other token.`);
  const priceNow = source.oriented * paid.usd;
  if (p.heuristicUpper != null && p.heuristicUpper <= priceNow) {
    throw new CheckError("heuristic-below", `The heuristic upper, $${p.heuristicUpper}, is at or below ${symbol}'s price now, $${priceNow.toPrecision(4)}: the reserve would refuse every price.`);
  }
  const dir = source.aToB ? "AtoB" : "BtoA";
  const type = pool.reader === "orca" ? `OrcaWhirlpool${dir}` : pool.reader === "raydium" ? `RaydiumAmmV3${dir}` : `MeteoraDlmm${dir}`;
  const entry: StoredScopeEntry = {
    index: 0,
    name: `${symbol} in USD from ${label}`,
    type,
    price: priceNow,
    pool: pool.address,
    twapPeriod: null,
    sources: [],
    maxDivergenceBps: null,
    cap: null,
    floor: null,
    refPrice: null,
  };
  const flow = await tokenSellFlow(p.mint);
  const cg = coingeckoInputs(p.mint, { value: mintPools.pools, fetchedAt: mintPools.fetchedAt, fromFallback: mintPools.fromFallback }, flow, pool.address);
  const inputs: ReportInputs = {
    version: 1,
    scenario: "WhatIf",
    market: KAMINO_MAIN_MARKET,
    reserve: {
      address: p.mint,
      mint: p.mint,
      symbol,
      decimals,
      ltvPct: p.ltvPct,
      depositLimit: (BigInt(Math.round(p.capTokens)) * 10n ** BigInt(decimals)).toString(),
      totalDeposits: "0",
      collateralOutsideGroups: true,
      groups: [],
      slot: Number(source.sourcePool.slot),
    },
    tokenInfo: {
      heuristicLower: null,
      heuristicUpper: p.heuristicUpper,
      twap: p.twap,
      maxTwapDivergenceBps: p.maxDivergenceBps,
      maxAgePriceS: CHECK_MAX_AGE_S,
      maxAgeTwapS: CHECK_MAX_AGE_S,
    },
    scope: { feed: null, chain: [entry], priceNow },
    sourcePool: { ...source.sourcePool, paidUsd: paid.usd, paidUsdSource: paid.source },
    otherPools: cg.otherPools,
    flow: cg.flow,
    borrowables: borrowablesOf(all, (b) => b.mint.toString() === p.mint),
    coingeckoFetchedAt: cg.fetchedAt,
  };
  return {
    inputs,
    meta: { builtAt: Math.floor(Date.now() / 1000), pools: cg.rows, coingeckoFromFallback: cg.fallback, depthNotes: source.notes },
    path: null,
    pool,
    mintPools,
    marketName: "Kamino Main market",
  };
}

/** The picked pool read at its slot, oriented so the reserve reads the token's price in the other token. */
async function readSource(rpc: MainnetRpc, pool: CheckPool, mint: string, maxMove: number) {
  if (pool.reader === "meteora") {
    const s = await readMeteoraDlmm(rpc, address(pool.address), maxMove);
    const aToB = s.pair.mintX.toString() === mint;
    const px = (1 + s.pair.binStep / 10_000) ** s.pair.activeId * 10 ** (s.decimalsX - s.decimalsY);
    const sourcePool: NonNullable<ReportInputs["sourcePool"]> = {
      dex: "meteora",
      address: pool.address,
      mintA: s.pair.mintX.toString(),
      mintB: s.pair.mintY.toString(),
      decimalsA: s.decimalsX,
      decimalsB: s.decimalsY,
      aToB,
      feeRate: s.pair.feeRate,
      paidUsd: 0,
      paidUsdSource: "",
      slot: Number(s.slot),
      state: s.state,
    };
    const notes = [`Meteora charges at least its base fee of ${(s.pair.feeRate / 10_000).toFixed(2)}%; its variable fee rises with volatility and would make a push dearer, so the cost here is a lower bound`];
    return { sourcePool, aToB, oriented: aToB ? px : 1 / px, paidMint: (aToB ? s.pair.mintY : s.pair.mintX).toString(), notes };
  }
  const snap = await readPool(rpc, pool.reader!, pool.address, maxMove);
  const aToB = snap.mintA.toString() === mint;
  const px = poolPrice(snap);
  return {
    sourcePool: sourcePoolOf(snap, aToB, 0, ""),
    aToB,
    oriented: aToB ? px : 1 / px,
    paidMint: (aToB ? snap.mintB : snap.mintA).toString(),
    notes: depthNotes(snap),
  };
}
