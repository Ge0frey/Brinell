// The Kamino map: every active collateral reserve on mainnet, what its price reads, and, where a pool sets that price
// with nothing to stop a push, the engine's verdict. A scan, run by the keeper's map script; the web app only reads it.
// A Live reserve that computes Unsafe is shown Under review with its figures withheld, as on every other screen.
import { OracleKind, Status, computeReport, ENGINE_VERSION } from "@brinell/engine";
import { tokenPricesUsd } from "./coingecko.ts";
import { buildLiveInputs } from "./inputs.ts";
import { fetchAllReserves, fetchMarkets, totalDeposits, type KaminoReserve } from "./kamino.ts";
import { traceOracle, type OraclePath, type PathNode } from "./oracle-path.ts";
import { redis } from "./redis.ts";
import type { MainnetRpc } from "./rpc.ts";

/** What a reserve's price reads: no pool at all, a pool behind a clamp that pins it, or a pool a push moves. */
export type MapFeed = "off-pool" | "clamped" | "pool";

export interface MapReserve {
  reserve: string;
  market: string;
  symbol: string;
  mint: string;
  /** Deposits valued at Coingecko's onchain price, USD; 0 when Coingecko doesn't price the mint (see `priced`). */
  depositsUsd: number;
  /** Coingecko's onchain price for the mint; null when it has none, and the reserve isn't sized. */
  priceUsd: number | null;
  ltvPct: number;
  feed: MapFeed;
  /** The price source in words: "Pyth", "Chainlink × Stake rate", "Orca Whirlpool", "clamped to #479 MyFeed". */
  reads: string;
  pool: { dex: string; address: string } | null;
  /** The engine's verdict, for a pool a push moves; null when not computed (see `note`). */
  verdict: {
    status: "Safe" | "Unsafe" | "UnderReview";
    /** Cost ÷ gain in basis points as a string, u64::MAX for ∞; null when withheld. */
    ratioBps: string | null;
    worstMovePct: number | null;
    safeCapTokens: number | null;
    capTokens: number | null;
  } | null;
  note: string | null;
}

export interface MapMarket {
  address: string;
  name: string;
  depositsUsd: number;
  reserves: number;
}

export interface KaminoMap {
  scannedAt: number;
  engineVersion: number;
  reserves: MapReserve[];
  markets: MapMarket[];
  /** Reserves skipped because their oracle couldn't be traced. */
  untraced: number;
  /** Reserves Coingecko gives no price for: listed, not sized. */
  unpriced: number;
  /** When Coingecko's prices were read. */
  pricedAt: number;
}

export const KAMINO_MAP_KEY = "map:kamino";

/** Families of feeds, by Scope type name: what a reader needs, not Scope's enum. */
const FAMILIES: [RegExp, string][] = [
  [/pyth/i, "Pyth"],
  [/switchboard/i, "Switchboard"],
  [/chainlink/i, "Chainlink"],
  [/redstone/i, "RedStone"],
  [/fixed/i, "Fixed price"],
  [/jupiterlp|jlp/i, "Jupiter LP"],
  [/stake|lst|sanctum|msol|jito|spl/i, "Stake rate"],
  [/ktoken|kamino/i, "Kamino vault"],
  [/twap|ema/i, "Scope TWAP"],
  [/orca/i, "Orca Whirlpool"],
  [/raydium/i, "Raydium CLMM"],
  [/meteora/i, "Meteora DLMM"],
];
const family = (type: string) => FAMILIES.find(([re]) => re.test(type))?.[1] ?? type;

/** The leaves of the price chain: entries with no sources under them. */
function leaves(nodes: PathNode[]): PathNode[] {
  return nodes.filter((n, i) => !(nodes[i + 1] && nodes[i + 1]!.depth > n.depth));
}

function readsOf(r: KaminoReserve, path: OraclePath): string {
  if (!path.feed) {
    if (r.oracle.pythPrice) return "Pyth";
    if (r.oracle.switchboardPrice) return "Switchboard";
    return "no feed";
  }
  if (path.clamp) {
    const to = path.nodes.find((n) => n.index === path.clamp!.to);
    return `clamped to #${path.clamp.to} ${family(to?.type ?? path.clamp.toName)}`;
  }
  const fams = [...new Set(leaves(path.nodes).map((n) => family(n.type)))];
  return fams.join(" × ") || "Scope";
}

const feedOf = (path: OraclePath): MapFeed =>
  path.kind === OracleKind.NotPoolPriced ? "off-pool" : path.kind === OracleKind.ScopePoolClamped ? "clamped" : "pool";

/** Run `f` over `items`, `n` at a time. */
async function pool<T, R>(items: T[], n: number, f: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await f(items[i]!);
      }
    }),
  );
  return out;
}

/** Retry a read that failed on the network: twice more, after 1 s and 3 s. */
async function retried<T>(f: () => Promise<T>, delays = [1_000, 3_000]): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await f();
    } catch (e) {
      if (i >= delays.length) throw e;
      await new Promise((r) => setTimeout(r, delays[i]));
    }
  }
}

export interface ScanOptions {
  /** Traces at once. */
  concurrency?: number;
  log?: (line: string) => void;
}

/** Every active collateral reserve on Kamino (status active, LTV above 0, with deposits), traced and, where a pool sets the price, computed. */
export async function scanKamino(rpc: MainnetRpc, opts: ScanOptions = {}): Promise<KaminoMap> {
  const log = opts.log ?? (() => {});
  const all = await fetchAllReserves(rpc);
  const active = all.filter((r) => r.status === 0 && r.ltvPct > 0 && totalDeposits(r) > 0n);
  log(`${all.length} reserves, ${active.length} active collateral`);
  const markets = await fetchMarkets(rpc, [...new Set(active.map((r) => r.market.toString()))]);
  const names = new Map(markets.map((m) => [m.address.toString(), m.name]));
  let untraced = 0;
  const traced = await pool(active, opts.concurrency ?? 2, async (r) => {
    try {
      return { r, path: await retried(() => traceOracle(rpc, r)) };
    } catch (e) {
      untraced++;
      log(`trace failed for ${r.symbol}: ${(e as Error).message}`);
      return null;
    }
  });
  // Deposits are valued at Coingecko's onchain price: klend's stored price is whatever its oracle last read, and a
  // test market's can be any number.
  const prices = await retried(() => tokenPricesUsd(active.map((r) => r.mint.toString())));
  const pricedAt = Math.floor(Date.now() / 1000);
  log(`Coingecko prices ${prices.size} of ${new Set(active.map((r) => r.mint.toString())).size} mints`);
  const reserves: MapReserve[] = [];
  for (const t of traced) {
    if (!t) continue;
    const { r, path } = t;
    const priceUsd = prices.get(r.mint.toString()) ?? null;
    const depositsUsd = priceUsd == null ? 0 : (Number(totalDeposits(r)) / 10 ** r.decimals) * priceUsd;
    const feed = feedOf(path);
    const row: MapReserve = {
      reserve: r.address.toString(),
      market: r.market.toString(),
      symbol: r.symbol || r.mint.toString().slice(0, 4),
      mint: r.mint.toString(),
      depositsUsd: Number.isFinite(depositsUsd) && depositsUsd > 0 ? depositsUsd : 0,
      priceUsd,
      ltvPct: r.ltvPct,
      feed,
      reads: feed === "pool" ? family(path.pool?.dex ?? "pool") : readsOf(r, path),
      pool: path.pool && { dex: path.pool.dex, address: path.pool.address },
      verdict: null,
      note: null,
    };
    if (feed === "pool") {
      // A pool a push moves: the engine's verdict, from the same inputs a keeper report is computed from.
      try {
        const built = await retried(() => buildLiveInputs(rpc, row.reserve));
        const c = computeReport(built.inputs, BigInt(built.inputs.reserve.slot));
        const f = c.figures;
        const scale = 10 ** r.decimals;
        const capTokens = r.depositLimit === (1n << 64n) - 1n ? null : Number(r.depositLimit) / scale;
        const deposits = Number(totalDeposits(r)) / scale;
        if (f.status === Status.Unsafe) {
          row.verdict = { status: "UnderReview", ratioBps: null, worstMovePct: null, safeCapTokens: null, capTokens };
        } else {
          row.verdict = {
            status: "Safe",
            ratioBps: f.ratioBps.toString(),
            worstMovePct: f.worstMoveBps / 100,
            safeCapTokens: c.safeCapTokens == null ? null : deposits + c.safeCapTokens,
            capTokens,
          };
        }
      } catch (e) {
        row.note = `not computed: ${(e as Error).message}`;
        log(`compute failed for ${r.symbol}: ${(e as Error).message}`);
      }
    }
    reserves.push(row);
  }
  const byMarket = new Map<string, MapMarket>();
  for (const x of reserves) {
    const m = byMarket.get(x.market) ?? { address: x.market, name: names.get(x.market) || `${x.market.slice(0, 4)}…${x.market.slice(-4)}`, depositsUsd: 0, reserves: 0 };
    m.depositsUsd += x.depositsUsd;
    m.reserves += 1;
    byMarket.set(x.market, m);
  }
  return {
    scannedAt: Math.floor(Date.now() / 1000),
    engineVersion: ENGINE_VERSION,
    reserves: reserves.sort((a, b) => b.depositsUsd - a.depositsUsd),
    markets: [...byMarket.values()].sort((a, b) => b.depositsUsd - a.depositsUsd),
    untraced,
    unpriced: reserves.filter((x) => x.priceUsd == null).length,
    pricedAt,
  };
}

export async function saveKaminoMap(map: KaminoMap): Promise<boolean> {
  const r = redis();
  if (!r) return false;
  await r.set(KAMINO_MAP_KEY, map);
  return true;
}

export async function loadKaminoMap(): Promise<KaminoMap | null> {
  const r = redis();
  if (!r) return null;
  return (await r.get<KaminoMap>(KAMINO_MAP_KEY)) ?? null;
}
