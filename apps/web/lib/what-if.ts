// SC3's server side (F13): the pools a pasted mint can be priced from, and a what-if run on the curator's
// parameters. The engine runs here; nothing is published and nothing is stored.
import {
  CheckError,
  CoingeckoError,
  KAMINO_MAIN_MARKET,
  READER_LABEL,
  buildCheckInputs,
  checkMint,
  mainnetRpc,
  poolsForMint,
  type CheckParams,
  type PoolReader,
} from "@brinell/collect";
import { computeReport, hashHex, inputsHash, type LadderEntry, type Move } from "@brinell/engine";
import { left, take } from "./demo-signer";

export const RUNS_PER_HOUR = 12;
const RUNS_PER_HOUR_ALL = 240;
const LOOKUPS_PER_HOUR = 30;

export interface WhatIfPool {
  address: string;
  name: string;
  dex: string;
  pair: string;
  reserveUsd: number;
  reader: PoolReader | null;
  /** "Orca", "Raydium CLMM", "Meteora DLMM", or null when Brinell can't read it. */
  kind: string | null;
}

export interface WhatIfPools {
  mint: string;
  symbol: string;
  decimals: number;
  pools: WhatIfPool[];
  fetchedAt: number;
  fromFallback: boolean;
}

export async function whatIfPools(mint: string): Promise<WhatIfPools> {
  const rpc = mainnetRpc();
  const [{ decimals }, mp] = await Promise.all([checkMint(rpc, mint), poolsForMint(rpc, mint)]);
  return {
    mint,
    symbol: mp.symbol,
    decimals,
    pools: mp.pools.map((p) => ({
      address: p.address,
      name: p.name,
      dex: p.dex,
      pair: p.pair,
      reserveUsd: p.reserveUsd,
      reader: p.reader,
      kind: p.reader ? READER_LABEL[p.reader] : null,
    })),
    fetchedAt: mp.fetchedAt,
    fromFallback: mp.fromFallback,
  };
}

/** The SC2 layout's data for a what-if, JSON-safe: bigints as strings. */
export interface WhatIfResult {
  params: CheckParams;
  token: string;
  mint: string;
  decimals: number;
  pool: { address: string; label: string; pair: string; kind: string };
  market: { address: string; name: string };
  slot: number;
  builtAt: number;
  figures: {
    status: number;
    ratioBps: string;
    worstMoveBps: number;
    costUsdMicro: string;
    gainUsdMicro: string;
    marginUsdMicro: string;
    safeCap: string;
    currentCap: string;
  };
  p0: number;
  /** The pool's other token, the one a push pays, and its USD price: the price now is the pool's price times it. */
  paid: { symbol: string; usd: number; source: string };
  worst: Move | null;
  ladder: LadderEntry[];
  heuristicMaxX: number | null;
  /** The largest push searched, as a fraction. */
  searchedTo: number;
  borrowSymbol: string | null;
  depthNotes: string[];
  coingeckoFetchedAt: number | null;
  coingeckoFromFallback: boolean;
  inputsHash: string;
}

export async function runWhatIf(params: CheckParams): Promise<WhatIfResult> {
  const b = await buildCheckInputs(mainnetRpc(), params);
  const slot = BigInt(b.inputs.reserve.slot);
  const c = computeReport(b.inputs, slot);
  const f = c.figures;
  return {
    params,
    token: b.inputs.reserve.symbol,
    mint: params.mint,
    decimals: b.inputs.reserve.decimals,
    pool: { address: b.pool.address, label: b.inputs.scope!.chain[0]!.name.replace(/^.* from /, ""), pair: b.pool.pair, kind: READER_LABEL[b.pool.reader!] },
    market: { address: KAMINO_MAIN_MARKET, name: b.marketName },
    slot: Number(slot),
    builtAt: b.meta.builtAt,
    figures: {
      status: f.status,
      ratioBps: f.ratioBps.toString(),
      worstMoveBps: f.worstMoveBps,
      costUsdMicro: f.costUsdMicro.toString(),
      gainUsdMicro: f.gainUsdMicro.toString(),
      marginUsdMicro: f.marginUsdMicro.toString(),
      safeCap: f.safeCap.toString(),
      currentCap: f.currentCap.toString(),
    },
    p0: c.p0,
    paid: { symbol: b.pool.pair, usd: b.inputs.sourcePool!.paidUsd, source: b.inputs.sourcePool!.paidUsdSource },
    worst: c.worst,
    ladder: c.ladder,
    heuristicMaxX: c.heuristicMaxX,
    searchedTo: c.moves.at(-1)?.x ?? 0,
    borrowSymbol: b.inputs.borrowables.filter((x) => Number(x.available) > 0).sort((x, y) => Number(y.available) * y.priceUsd - Number(x.available) * x.priceUsd)[0]?.symbol ?? null,
    depthNotes: b.meta.depthNotes,
    coingeckoFetchedAt: b.inputs.coingeckoFetchedAt,
    coingeckoFromFallback: b.meta.coingeckoFromFallback,
    inputsHash: hashHex(inputsHash(b.inputs)),
  };
}

/** A run counts against the visitor's hour and everyone's; false when either is used up. */
export async function takeRun(visitor: string, now = Date.now()): Promise<boolean> {
  const [mine, all] = await Promise.all([left(`what-if:visitor:${visitor}`, RUNS_PER_HOUR, now), left("what-if:all", RUNS_PER_HOUR_ALL, now)]);
  if (mine === 0 || all === 0) return false;
  const taken = await Promise.all([take(`what-if:visitor:${visitor}`, RUNS_PER_HOUR, now), take("what-if:all", RUNS_PER_HOUR_ALL, now)]);
  return taken.every(Boolean);
}

export const takeLookup = (visitor: string, now = Date.now()) => take(`what-if-pools:visitor:${visitor}`, LOOKUPS_PER_HOUR, now);

/** An error's HTTP status and the words to show. */
export function whatIfError(e: unknown): { status: number; error: string; code: string } {
  if (e instanceof CheckError) {
    const status = e.code === "not-mint" ? 400 : 422;
    return { status, error: e.message, code: e.code };
  }
  if (e instanceof CoingeckoError && e.status === 404) return { status: 422, error: "Coingecko lists no Solana pool for this token.", code: "no-pool" };
  if (e instanceof CoingeckoError) return { status: 502, error: "Coingecko didn't answer. Try again in a minute.", code: "coingecko" };
  return { status: 502, error: "Mainnet couldn't be read. Try again in a minute.", code: "rpc" };
}
