// Coingecko's API (Analyst plan): a token's pools with their composition, its trades over 24 h, and a coin's hourly
// OHLC history. Results are cached for an hour (history for 24 h; Upstash when configured, else memory) and kept 24 h
// as a fallback, with the time they were fetched. A 429 or 5xx is retried with backoff. Neither the key nor raw responses are ever logged.
import { redis } from "./redis.ts";

const ROOT = "https://pro-api.coingecko.com/api/v3";
const BASE = `${ROOT}/onchain`;
const NETWORK = "solana";
const FRESH_S = 3600;
const FALLBACK_S = 86_400;
const MAX_TRADE_PAGES = 10;

export class CoingeckoError extends Error {
  constructor(message: string, readonly status: number | null, readonly code: string | null = null) {
    super(message);
  }
}

export interface CgPool {
  address: string;
  dex: string;
  name: string;
  baseMint: string;
  quoteMint: string;
  baseBalance: string;
  quoteBalance: string;
  baseLiquidityUsd: number;
  quoteLiquidityUsd: number;
  basePriceUsd: number | null;
  quotePriceUsd: number | null;
  reserveUsd: number;
  volume24hUsd: number;
}

export interface CgFlow {
  sellUsd: number;
  trades: number;
  anomalousExcluded: number;
  /** Seconds the trades cover: 24 h, or less when the pages ran out first. */
  coveredS: number;
}

export interface Fetched<T> {
  value: T;
  fetchedAt: number;
  /** True when Coingecko failed and the value came from the 24 h fallback. */
  fromFallback: boolean;
}

const memory = new Map<string, { value: unknown; fetchedAt: number }>();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const now = () => Math.floor(Date.now() / 1000);

/** Calls made this calendar month (UTC), counted in Upstash for the health check. */
export async function coingeckoCallsThisMonth(): Promise<number | null> {
  const r = redis();
  if (!r) return null;
  return Number((await r.get<number>(`cg:calls:${new Date().toISOString().slice(0, 7)}`)) ?? 0);
}

type Page = { data: unknown; meta?: { next_cursor?: string | null }; included?: unknown[] };

async function get<T = Page>(path: string, params: Record<string, string>, base = BASE): Promise<T> {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) throw new CoingeckoError("COINGECKO_API_KEY is not set", null);
  const url = `${base}${path}?${new URLSearchParams(params)}`;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: { "x-cg-pro-api-key": key, accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
    const r = redis();
    if (r) r.incr(`cg:calls:${new Date().toISOString().slice(0, 7)}`).catch(() => {});
    if (res.ok) return (await res.json()) as never;
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      const retryAfter = Number(res.headers.get("retry-after"));
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1000 * 2 ** attempt);
      continue;
    }
    let code: string | null = null;
    try {
      const body = (await res.json()) as { status?: { error_code?: number }; error?: { status?: { error_code?: number } } };
      code = String(body.status?.error_code ?? body.error?.status?.error_code ?? "") || null;
    } catch {
      // the body isn't JSON
    }
    throw new CoingeckoError(`Coingecko returned ${res.status}${code ? ` (${code})` : ""} for ${path.split("/").slice(0, 4).join("/")}`, res.status, code);
  }
}

/** A cached value (fresh for an hour unless `freshS` says otherwise) with a 24 h fallback when Coingecko fails. */
async function cached<T>(name: string, load: () => Promise<T>, freshS = FRESH_S): Promise<Fetched<T>> {
  const mem = memory.get(name);
  if (mem && now() - mem.fetchedAt < freshS) return { value: mem.value as T, fetchedAt: mem.fetchedAt, fromFallback: false };
  const r = redis();
  if (r) {
    const hit = await r.get<{ value: T; fetchedAt: number }>(`cg:fresh:${name}`).catch(() => null);
    if (hit) {
      memory.set(name, hit);
      return { ...hit, fromFallback: false };
    }
  }
  try {
    const entry = { value: await load(), fetchedAt: now() };
    memory.set(name, entry);
    if (r) {
      await Promise.all([
        r.set(`cg:fresh:${name}`, entry, { ex: freshS }),
        r.set(`cg:last:${name}`, entry, { ex: Math.max(FALLBACK_S, freshS) }),
      ]).catch(() => {});
    }
    return { ...entry, fromFallback: false };
  } catch (e) {
    const last = r ? await r.get<{ value: T; fetchedAt: number }>(`cg:last:${name}`).catch(() => null) : null;
    if (last) return { ...last, fromFallback: true };
    throw e;
  }
}

type PoolJson = {
  attributes: Record<string, unknown>;
  relationships: { dex: { data: { id: string } }; base_token: { data: { id: string } }; quote_token: { data: { id: string } } };
};

const num = (v: unknown) => (v == null || v === "" ? 0 : Number(v));
const mintOf = (id: string) => id.replace(/^solana_/, "");

/** The token's pools on Solana (Coingecko's top 20), each with its balances. Two calls. */
export function tokenPools(mint: string): Promise<Fetched<CgPool[]>> {
  return cached(`pools:${mint}`, async () => {
    const list = await get(`/networks/${NETWORK}/tokens/${mint}/pools`, { page: "1" });
    const addrs = (list.data as PoolJson[]).map((p) => String(p.attributes.address));
    if (addrs.length === 0) return [];
    const multi = await get(`/networks/${NETWORK}/pools/multi/${addrs.slice(0, 50).join(",")}`, { include_composition: "true" });
    return (multi.data as PoolJson[]).map((p) => {
      const a = p.attributes;
      return {
        address: String(a.address),
        dex: p.relationships.dex.data.id,
        name: String(a.name),
        baseMint: mintOf(p.relationships.base_token.data.id),
        quoteMint: mintOf(p.relationships.quote_token.data.id),
        baseBalance: String(a.base_token_balance ?? "0"),
        quoteBalance: String(a.quote_token_balance ?? "0"),
        baseLiquidityUsd: num(a.base_token_liquidity_usd),
        quoteLiquidityUsd: num(a.quote_token_liquidity_usd),
        basePriceUsd: a.base_token_price_usd == null ? null : Number(a.base_token_price_usd),
        quotePriceUsd: a.quote_token_price_usd == null ? null : Number(a.quote_token_price_usd),
        reserveUsd: num(a.reserve_in_usd),
        volume24hUsd: num((a.volume_usd as Record<string, unknown> | undefined)?.h24),
      };
    });
  });
}

type TradeJson = { attributes: { from_token_address: string; volume_in_usd: string; is_anomalous: boolean; block_timestamp: string } };

/** USD of the token sold over the last 24 h across its pools, anomalous trades excluded and counted. */
export function tokenSellFlow(mint: string): Promise<Fetched<CgFlow>> {
  return cached(`flow:${mint}`, async () => {
    const to = now();
    const from = to - 86_400;
    let cursor: string | null = null;
    let sellUsd = 0;
    let trades = 0;
    let anomalous = 0;
    let earliest = to;
    let pages = 0;
    do {
      const params: Record<string, string> = { from: String(from), to: String(to), include_anomalous: "true", per_page: "300" };
      if (cursor) params.cursor = cursor;
      const res = await get(`/networks/${NETWORK}/tokens/${mint}/trades/range`, params);
      for (const t of res.data as TradeJson[]) {
        const a = t.attributes;
        earliest = Math.min(earliest, Math.floor(Date.parse(a.block_timestamp) / 1000));
        if (a.is_anomalous) {
          anomalous++;
          continue;
        }
        trades++;
        if (a.from_token_address === mint) sellUsd += Number(a.volume_in_usd);
      }
      cursor = res.meta?.next_cursor ?? null;
      pages++;
    } while (cursor && pages < MAX_TRADE_PAGES);
    // Pages ran out before 24 h: the rate is over the span the pages cover.
    const coveredS = cursor ? Math.max(1, to - earliest) : 86_400;
    return { sellUsd, trades, anomalousExcluded: anomalous, coveredS };
  });
}

/** One hour of a coin's price: Coingecko's aggregate across its markets, in USD. Times are Unix seconds. */
export interface CgCandle {
  t: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

/** A coin's hourly OHLC between two Unix times, from Coingecko's price across its markets. One call; history doesn't change, so it is cached 24 h. */
export function coinHourlyOhlc(coinId: string, from: number, to: number): Promise<Fetched<CgCandle[]>> {
  return cached(
    `ohlc:${coinId}:${from}:${to}`,
    async () => {
      const rows = await get<number[][]>(`/coins/${coinId}/ohlc/range`, { vs_currency: "usd", from: String(from), to: String(to), interval: "hourly" }, ROOT);
      return rows.map(([t, open, high, low, close]) => ({ t: Math.floor(t! / 1000), open: open!, high: high!, low: low!, close: close! }));
    },
    FALLBACK_S,
  );
}

/**
 * Coingecko's onchain USD price for each Solana mint, from its pools: 30 mints a call. A mint Coingecko doesn't price
 * is left out of the map. Uncached: the map scan runs at most hourly.
 */
export async function tokenPricesUsd(mints: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const unique = [...new Set(mints)];
  for (let i = 0; i < unique.length; i += 30) {
    const batch = unique.slice(i, i + 30);
    const body = await get<{ data?: { attributes?: { token_prices?: Record<string, string | null> } } }>(
      `/simple/networks/${NETWORK}/token_price/${batch.join(",")}`,
      {},
    );
    for (const [mint, p] of Object.entries(body.data?.attributes?.token_prices ?? {})) {
      const v = p == null ? NaN : Number(p);
      // Coingecko answers lowercase keys for some networks: match back to the mint as given.
      const key = batch.find((m) => m.toLowerCase() === mint.toLowerCase()) ?? mint;
      if (Number.isFinite(v) && v > 0) out.set(key, v);
    }
  }
  return out;
}
