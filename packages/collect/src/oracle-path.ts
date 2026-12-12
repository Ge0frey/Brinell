// The path from a Kamino reserve to the price it reads: klend's guards, the Scope entries, and the pool at the bottom.
import { address } from "@solana/kit";
import { chainPrice, maxScopeMove, OracleKind, pushedPrice } from "@brinell/engine";
import type { KaminoReserve } from "./kamino.ts";
import type { MainnetRpc } from "./rpc.ts";
import { fetchScopeFeeds, loadPrices, poolsIn, resolveEntry, type ScopeEntry, type ScopeFeed } from "./scope.ts";

/** One Scope entry in the path, flattened for display: depth 0 is a chain entry, deeper ones its sources. */
export interface PathNode {
  index: number;
  depth: number;
  type: string;
  name: string;
  price: number | null;
  pool: { dex: string; direction: string; address: string } | null;
  /** The guard this entry applies, in words: "cap = floor = #479", "max divergence 1.00%", "reference #363 ± 1.00%". */
  guard: string | null;
}

export interface OraclePath {
  kind: OracleKind;
  /** The Scope prices account the reserve names, or null when it reads Pyth or Switchboard directly. */
  feed: string | null;
  nodes: PathNode[];
  twapNodes: PathNode[];
  pool: { dex: string; direction: string; address: string } | null;
  /** The price the chain reads now (product of its entries). */
  priceNow: number | null;
  /** How far a pool push can raise that price before a Scope guard stops it. */
  maxScopeMove: number;
  /** For a clamped chain: the entry that clamps, and the entry it pins the price to. */
  clamp: { entry: number; to: number; toName: string } | null;
  /** What the reserve reads when the pool is pushed by each step: the price, or the Scope entry that refuses it. */
  pushes: { pct: number; read: number | null; refusedBy: { index: number; name: string; guard: string | null } | null }[];
  guards: {
    heuristicLower: number | null;
    heuristicUpper: number | null;
    twapChain: number[];
    maxTwapDivergenceBps: number;
    maxAgePriceS: number;
    maxAgeTwapS: number;
  };
}

const pct = (bps: number) => `${(bps / 100).toFixed(2)}%`;

function flatten(e: ScopeEntry, depth: number, out: PathNode[]): PathNode[] {
  const guard =
    e.cap && e.floor && e.cap.index === e.floor.index
      ? `cap = floor = #${e.cap.index}`
      : [e.cap && `cap #${e.cap.index}`, e.floor && `floor #${e.floor.index}`, e.maxDivergenceBps != null && `max divergence ${pct(e.maxDivergenceBps)}`, e.refPrice && `reference #${e.refPrice.entry.index} ± ${pct(e.refPrice.toleranceBps)}`]
          .filter(Boolean)
          .join(" · ") || null;
  out.push({ index: e.index, depth, type: e.type, name: e.name, price: e.price, pool: e.pool && { dex: e.pool.dex, direction: e.pool.direction, address: e.pool.address.toString() }, guard });
  e.sources.forEach((s) => flatten(s, depth + 1, out));
  return out;
}

function findClamp(e: ScopeEntry): OraclePath["clamp"] {
  if (e.cap && e.floor && e.cap.index === e.floor.index && poolsIn(e).length) return { entry: e.index, to: e.cap.index, toName: e.cap.name };
  for (const s of e.sources) {
    const c = findClamp(s);
    if (c) return c;
  }
  return null;
}

/** The deepest entry whose guard refuses the pushed price (its sources all pass). */
function refusedBy(e: ScopeEntry, m: number): ScopeEntry | null {
  for (const s of e.sources) {
    const r = refusedBy(s, m);
    if (r) return r;
  }
  return pushedPrice(e, m) == null ? e : null;
}

const guardText = (e: ScopeEntry) => flatten(e, 0, [])[0]!.guard;

let feedsCache: { at: number; feeds: Map<string, ScopeFeed> } | null = null;

/** Scope's configurations change rarely: read them at most every 10 minutes. Prices are read fresh. */
async function scopeFeed(rpc: MainnetRpc, prices: string): Promise<ScopeFeed | null> {
  if (!feedsCache || Date.now() - feedsCache.at > 600_000) feedsCache = { at: Date.now(), feeds: await fetchScopeFeeds(rpc) };
  const feed = feedsCache.feeds.get(prices);
  return feed ? loadPrices(rpc, feed) : null;
}

export async function traceOracle(rpc: MainnetRpc, r: KaminoReserve): Promise<OraclePath> {
  const guards = {
    heuristicLower: r.oracle.heuristic.lower || null,
    heuristicUpper: r.oracle.heuristic.upper || null,
    twapChain: r.oracle.twapChain,
    maxTwapDivergenceBps: r.oracle.maxTwapDivergenceBps,
    maxAgePriceS: r.oracle.maxAgePriceSeconds,
    maxAgeTwapS: r.oracle.maxAgeTwapSeconds,
  };
  const feed = r.oracle.scopeFeed ? await scopeFeed(rpc, r.oracle.scopeFeed.toString()) : null;
  if (!feed) {
    return { kind: OracleKind.NotPoolPriced, feed: null, nodes: [], twapNodes: [], pool: null, priceNow: null, maxScopeMove: 0, clamp: null, pushes: [], guards };
  }
  const chain = r.oracle.priceChain.map((i) => resolveEntry(feed, i));
  const twap = r.oracle.twapChain.map((i) => resolveEntry(feed, i));
  const pools = chain.flatMap(poolsIn);
  const move = pools.length ? maxScopeMove(chain) : 0;
  const first = pools[0] ?? null;
  const kind = !first
    ? OracleKind.NotPoolPriced
    : move === 0
      ? OracleKind.ScopePoolClamped
      : first.dex === "orca"
        ? OracleKind.ScopeOrcaWhirlpool
        : first.dex === "raydium"
          ? OracleKind.ScopeRaydiumClmm
          : OracleKind.ScopeMeteoraDlmm;
  const priceNow = chain.reduce<number | null>((p, e) => (p == null || e.price == null ? null : p * e.price), 1);
  return {
    kind,
    feed: address(r.oracle.scopeFeed!.toString()).toString(),
    nodes: chain.flatMap((e) => flatten(e, 0, [])),
    twapNodes: twap.flatMap((e) => flatten(e, 0, [])),
    pool: first && { dex: first.dex, direction: first.direction, address: first.address.toString() },
    priceNow,
    maxScopeMove: move,
    clamp: chain.map(findClamp).find(Boolean) ?? null,
    pushes: first
      ? [10, 25, 50].map((pct) => {
          const m = 1 + pct / 100;
          const read = chainPrice(chain, m);
          const by = read == null ? chain.map((e) => refusedBy(e, m)).find(Boolean) ?? null : null;
          return { pct, read, refusedBy: by && { index: by.index, name: by.name, guard: guardText(by) } };
        })
      : [],
    guards,
  };
}
