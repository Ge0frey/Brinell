import { address, type Address } from "@solana/kit";
import {
  getConfigurationDecoder,
  getConfigurationDiscriminatorBytes,
  getOracleMappingsDecoder,
  getOraclePricesDecoder,
  getTokenMetadatasDecoder,
  type OracleMappings,
} from "@kamino-finance/scope-sdk/dist/@codegen/scope/accounts/index.js";
import {
  OracleType,
  getCappedFlooredDataDecoder,
  getCappedMostRecentOfDataDecoder,
  getConditionalDataDecoder,
  getMostRecentOfDataDecoder,
  getMultiplicationChainDataDecoder,
} from "@kamino-finance/scope-sdk/dist/@codegen/scope/types/index.js";
import { base64, type MainnetRpc } from "./rpc.ts";

export const SCOPE_PROGRAM = address("HFn8GnPADiny6XqUoWE8uRPPxb29ikn4yTuPa9MF2fWJ");
const U16_MAX = 65535;
const FROZEN_FLAG = 0x80;
const NULL_ADDRESS = "11111111111111111111111111111111";

/** Scope entry types that read a concentrated-liquidity pool's spot price. */
export const POOL_TYPES = {
  [OracleType.OrcaWhirlpoolAtoB]: { dex: "orca", direction: "AtoB" },
  [OracleType.OrcaWhirlpoolBtoA]: { dex: "orca", direction: "BtoA" },
  [OracleType.RaydiumAmmV3AtoB]: { dex: "raydium", direction: "AtoB" },
  [OracleType.RaydiumAmmV3BtoA]: { dex: "raydium", direction: "BtoA" },
  [OracleType.MeteoraDlmmAtoB]: { dex: "meteora", direction: "AtoB" },
  [OracleType.MeteoraDlmmBtoA]: { dex: "meteora", direction: "BtoA" },
} as const satisfies Partial<Record<OracleType, { dex: string; direction: string }>>;

export type PoolDex = "orca" | "raydium" | "meteora";

export const TWAP_TYPES: Partial<Record<OracleType, string>> = {
  [OracleType.ScopeTwap1h]: "1h",
  [OracleType.ScopeTwap8h]: "8h",
  [OracleType.ScopeTwap24h]: "24h",
  [OracleType.ScopeTwap7d]: "7d",
};

/** One Scope entry and the entries it is computed from. */
export interface ScopeEntry {
  index: number;
  typeId: number;
  type: string;
  name: string;
  frozen: boolean;
  priceAccount: Address | null;
  pool: { dex: PoolDex; direction: "AtoB" | "BtoA"; address: Address } | null;
  /** For composite types: how the sources combine (most recent of, capped, product...). */
  sources: ScopeEntry[];
  /** For ScopeTwap entries: the period. */
  twapPeriod: string | null;
  /** A reference entry the price must stay within `toleranceBps` of, or the update is skipped. */
  refPrice: { entry: ScopeEntry; toleranceBps: number } | null;
  /** MostRecentOf / CappedMostRecentOf: every source must lie within this spread, or the refresh fails. */
  maxDivergenceBps: number | null;
  /** CappedFloored / CappedMostRecentOf: the entries the price is clamped to. */
  cap: ScopeEntry | null;
  floor: ScopeEntry | null;
  /** The entry's stored price, when prices were supplied. */
  price: number | null;
  priceTs: number | null;
}

export interface EntryPrice {
  value: number;
  ts: number;
  slot: bigint;
}

export interface ScopeFeed {
  config: Address;
  pricesAccount: Address;
  mappingsAddress: Address;
  twaps: Address;
  mappings: OracleMappings;
  names: string[];
  prices: EntryPrice[] | null;
}

/** Every Scope configuration on mainnet, keyed by its OraclePrices account (what a klend reserve names as priceFeed). */
export async function fetchScopeFeeds(rpc: MainnetRpc): Promise<Map<string, ScopeFeed>> {
  const configs = await rpc
    .getProgramAccounts(SCOPE_PROGRAM, {
      encoding: "base64",
      filters: [{ memcmp: { offset: 0n, bytes: base64(getConfigurationDiscriminatorBytes() as Uint8Array) as never, encoding: "base64" } }],
    })
    .send();
  const decoded = configs.map((c) => ({
    config: c.pubkey,
    data: getConfigurationDecoder().decode(Buffer.from(c.account.data[0], "base64")),
  }));
  // Every configuration's mappings and token names in as few requests as the RPC allows (100 accounts each).
  const addrs = decoded.flatMap(({ data }) => [data.oracleMappings, data.tokensMetadata]);
  const accounts: Awaited<ReturnType<ReturnType<MainnetRpc["getMultipleAccounts"]>["send"]>>["value"] = [];
  for (let i = 0; i < addrs.length; i += 100) {
    accounts.push(...(await rpc.getMultipleAccounts(addrs.slice(i, i + 100), { encoding: "base64" }).send()).value);
  }
  const feeds = new Map<string, ScopeFeed>();
  for (const [k, { config, data }] of decoded.entries()) {
    const m = accounts[2 * k];
    const t = accounts[2 * k + 1];
    if (!m) continue;
    const mappings = getOracleMappingsDecoder().decode(Buffer.from(m.data[0], "base64"));
    const names = t
      ? getTokenMetadatasDecoder()
          .decode(Buffer.from(t.data[0], "base64"))
          .metadatasArray.map((md) => Buffer.from(md.name).toString("utf8").replace(/\0+$/, "").trim())
      : [];
    feeds.set(data.oraclePrices.toString(), {
      config,
      pricesAccount: data.oraclePrices,
      mappingsAddress: data.oracleMappings,
      twaps: data.oracleTwaps,
      mappings,
      names,
      prices: null,
    });
  }
  return feeds;
}

/** Loads the stored price of every entry of a feed. */
export async function loadPrices(rpc: MainnetRpc, feed: ScopeFeed): Promise<ScopeFeed> {
  const res = await rpc.getAccountInfo(feed.pricesAccount, { encoding: "base64" }).send();
  if (!res.value) throw new Error(`Scope prices account ${feed.pricesAccount} not found`);
  const decoded = getOraclePricesDecoder().decode(Buffer.from(res.value.data[0], "base64"));
  const prices = decoded.prices.map((p) => ({
    value: Number(p.price.value) / 10 ** Number(p.price.exp),
    ts: Number(p.unixTimestamp),
    slot: p.lastUpdatedSlot,
  }));
  return { ...feed, prices };
}

const typeName = (id: number) => OracleType[id] ?? `Unknown(${id})`;

/** Resolves one entry and, recursively, every entry it depends on. */
export function resolveEntry(feed: ScopeFeed, index: number, depth = 0): ScopeEntry {
  const m = feed.mappings;
  const raw = m.priceTypes[index] ?? 0;
  const typeId = raw & ~FROZEN_FLAG;
  const acct = m.priceInfoAccounts[index]?.toString() ?? NULL_ADDRESS;
  const priceAccount = acct === NULL_ADDRESS ? null : address(acct);
  const poolInfo = POOL_TYPES[typeId as keyof typeof POOL_TYPES];
  const generic = new Uint8Array(m.generic[index] ?? new Uint8Array());
  const child = (i: number) => resolveEntry(feed, i, depth + 1);
  // Unused slots are padded with U16_MAX or with the entry count (512).
  const valid = (i: number) => i !== U16_MAX && i < m.priceTypes.length && i !== index;

  let sources: ScopeEntry[] = [];
  let twapPeriod: string | null = null;
  let maxDivergenceBps: number | null = null;
  let cap: ScopeEntry | null = null;
  let floor: ScopeEntry | null = null;
  const opt = (o: { __option: "Some"; value: number } | { __option: "None" }) =>
    o.__option === "Some" && valid(o.value) ? child(o.value) : null;
  if (depth < 6) {
    switch (typeId) {
      case OracleType.MostRecentOf: {
        const d = getMostRecentOfDataDecoder().decode(generic);
        sources = d.sourceEntries.filter(valid).map(child);
        maxDivergenceBps = d.maxDivergenceBps;
        break;
      }
      case OracleType.CappedMostRecentOf: {
        const d = getCappedMostRecentOfDataDecoder().decode(generic);
        sources = d.sourceEntries.filter(valid).map(child);
        maxDivergenceBps = d.maxDivergenceBps;
        cap = valid(d.capEntry) ? child(d.capEntry) : null;
        break;
      }
      case OracleType.CappedFloored: {
        const d = getCappedFlooredDataDecoder().decode(generic);
        sources = valid(d.sourceEntry) ? [child(d.sourceEntry)] : [];
        cap = opt(d.capEntry);
        floor = opt(d.floorEntry);
        break;
      }
      case OracleType.MultiplicationChain:
        sources = getMultiplicationChainDataDecoder().decode(generic).sourceEntries.filter(valid).map(child);
        break;
      case OracleType.Conditional:
        sources = getConditionalDataDecoder().decode(generic).sources.filter(valid).map(child);
        break;
      default: {
        const period = TWAP_TYPES[typeId as OracleType];
        if (period) {
          twapPeriod = period;
          const src = m.twapSourceOrRefPriceToleranceBps[index] ?? U16_MAX;
          if (valid(src)) sources = [child(src)];
        }
      }
    }
  }

  const refIdx = m.refPrice[index] ?? U16_MAX;
  const refPrice =
    depth < 6 && valid(refIdx) && !TWAP_TYPES[typeId as OracleType]
      ? { entry: child(refIdx), toleranceBps: m.twapSourceOrRefPriceToleranceBps[index] ?? 0 }
      : null;

  return {
    index,
    typeId,
    type: typeName(typeId),
    name: feed.names[index] ?? "",
    frozen: (raw & FROZEN_FLAG) !== 0,
    priceAccount,
    pool: poolInfo && priceAccount ? { dex: poolInfo.dex, direction: poolInfo.direction, address: priceAccount } : null,
    sources,
    twapPeriod,
    refPrice,
    maxDivergenceBps,
    cap,
    floor,
    price: feed.prices?.[index]?.value ?? null,
    priceTs: feed.prices?.[index]?.ts ?? null,
  };
}

/** Every pool an entry's price can come from, walking composite sources (not reference checks). */
export function poolsIn(entry: ScopeEntry): NonNullable<ScopeEntry["pool"]>[] {
  const own = entry.pool ? [entry.pool] : [];
  return own.concat(entry.sources.flatMap(poolsIn));
}

/** Leaf types an entry's price comes from. */
export function leafTypes(entry: ScopeEntry): string[] {
  return entry.sources.length === 0 ? [entry.type] : entry.sources.flatMap(leafTypes);
}
