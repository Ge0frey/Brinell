// SC3's checks before a what-if runs: that a pasted address is a token mint, and which of Coingecko's Solana pools
// for it Brinell can read the depth of (an Orca Whirlpool, a Raydium CLMM pool or a Meteora DLMM pair).
import { address } from "@solana/kit";
import { tokenPools, type CgPool } from "./coingecko.ts";
import type { MainnetRpc } from "./rpc.ts";

/** Kamino's Main market: the market a what-if listing borrows against. */
export const KAMINO_MAIN_MARKET = "7u3HeHxYDLhnCoErrtycNokbQYbWGzLs6JSDqGAv5PfF";

const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

export type PoolReader = "orca" | "raydium" | "meteora";
/** The programs whose pools Brinell reads, by owner. */
export const POOL_READERS: Record<string, PoolReader> = {
  whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc: "orca",
  CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK: "raydium",
  LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo: "meteora",
};
export const READER_LABEL: Record<PoolReader, string> = { orca: "Orca", raydium: "Raydium CLMM", meteora: "Meteora DLMM" };

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const looksLikeMint = (s: string) => BASE58.test(s);

/** A what-if's failure the visitor can act on, with the words to show. */
export class CheckError extends Error {
  constructor(
    readonly code: "not-mint" | "no-pool" | "pool-not-listed" | "pool-unreadable" | "no-price" | "heuristic-below",
    message: string,
  ) {
    super(message);
  }
}

/**
 * The mint's decimals, or a CheckError when the address isn't an initialized SPL Token or Token-2022 mint. A classic
 * mint is 82 bytes; a Token-2022 mint with extensions is longer and marks itself a mint (1) at byte 165.
 */
export async function checkMint(rpc: MainnetRpc, mint: string): Promise<{ decimals: number; program: string }> {
  const notMint = new CheckError("not-mint", "That isn't a token mint.");
  if (!looksLikeMint(mint)) throw notMint;
  const res = await rpc.getAccountInfo(address(mint), { encoding: "base64" }).send();
  const acc = res.value;
  if (!acc || (acc.owner !== TOKEN_PROGRAM && acc.owner !== TOKEN_2022_PROGRAM)) throw notMint;
  const b = Buffer.from((acc.data as [string, string])[0], "base64");
  const isMint = b.length === 82 || (acc.owner === TOKEN_2022_PROGRAM && b.length > 165 && b[165] === 1);
  if (!isMint || b[45] !== 1) throw notMint;
  return { decimals: b[44]!, program: acc.owner };
}

export interface CheckPool extends CgPool {
  /** Which reader Brinell uses for the pool's depth; null when it can't read this kind of pool. */
  reader: PoolReader | null;
  /** The other token's symbol, from Coingecko's pool name. */
  pair: string;
}

export interface MintPools {
  symbol: string;
  pools: CheckPool[];
  fetchedAt: number;
  fromFallback: boolean;
}

/** "JUP / SOL 0.05%" → ["JUP", "SOL"]. */
function symbolsOf(name: string): [string, string] {
  const [a = "", b = ""] = name.split(" / ");
  return [a.trim(), b.trim().split(" ")[0] ?? ""];
}

/** Coingecko's Solana pools holding the mint, largest first, each marked with the reader that can read it. */
export async function poolsForMint(rpc: MainnetRpc, mint: string): Promise<MintPools> {
  const got = await tokenPools(mint);
  const list = got.value.filter((p) => p.baseMint === mint || p.quoteMint === mint).sort((a, b) => b.reserveUsd - a.reserveUsd);
  if (list.length === 0) throw new CheckError("no-pool", "Coingecko lists no Solana pool for this token.");
  const owners = await rpc
    .getMultipleAccounts(list.map((p) => address(p.address)), { encoding: "base64", dataSlice: { offset: 0, length: 0 } })
    .send();
  const pools = list.map((p, i) => {
    const [base, quote] = symbolsOf(p.name);
    const owner = owners.value[i]?.owner;
    return { ...p, reader: owner ? (POOL_READERS[owner] ?? null) : null, pair: p.baseMint === mint ? quote : base };
  });
  const first = list[0]!;
  const symbol = symbolsOf(first.name)[first.baseMint === mint ? 0 : 1] || mint.slice(0, 4);
  return { symbol, pools, fetchedAt: got.fetchedAt, fromFallback: got.fromFallback };
}

/** The parameters a curator sets in SC3. */
export interface CheckParams {
  mint: string;
  pool: string;
  ltvPct: number;
  /** The deposit cap in whole tokens. */
  capTokens: number;
  twap: "off" | "1h" | "8h" | "24h" | "7d";
  maxDivergenceBps: number;
  /** klend's heuristic upper bound in USD, or null for none. */
  heuristicUpper: number | null;
}

/** The parameters' own limits, checked before any request: the words to show, or null when they're fine. */
export function paramsProblem(p: CheckParams): string | null {
  if (!looksLikeMint(p.mint)) return "That isn't a token mint.";
  if (!looksLikeMint(p.pool)) return "Pick a source pool.";
  if (!Number.isFinite(p.ltvPct) || p.ltvPct <= 0 || p.ltvPct >= 100) return "LTV is a percentage above 0 and below 100.";
  if (!Number.isFinite(p.capTokens) || p.capTokens <= 0 || p.capTokens > 1e15) return "The deposit cap is a number of tokens above 0.";
  if (!["off", "1h", "8h", "24h", "7d"].includes(p.twap)) return "Pick a TWAP period.";
  if (!Number.isFinite(p.maxDivergenceBps) || p.maxDivergenceBps < 0 || p.maxDivergenceBps > 10_000) return "Max divergence is a percentage from 0 to 100.";
  if (p.heuristicUpper != null && (!Number.isFinite(p.heuristicUpper) || p.heuristicUpper <= 0)) return "The heuristic upper is a price above 0, or blank for none.";
  return null;
}
