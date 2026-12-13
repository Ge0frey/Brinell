// The demo signer: a server-held devnet keypair that signs deposits for visitors without a wallet, and mints
// test tokens to visitors' wallets. Its key never leaves the server. Each visitor gets 10 deposits an hour, and
// each visitor and each wallet 3 test-token mints an hour, within 60 mints an hour for everyone: a wallet's first
// mint makes the signer pay for its token account. Counted in Redis when it is configured (shared by every server
// instance), otherwise, or while Redis can't be reached, in this instance's memory.
import { cookies } from "next/headers";
import { keypairFromEnv, redis, TEST_TOKEN_DECIMALS, windowCount, windowTake } from "@brinell/collect";
import type { Keypair } from "@solana/web3.js";

export const DEPOSITS_PER_HOUR = 10;
export const MINTS_PER_HOUR = 3;
export const MINTS_PER_HOUR_ALL = 60;
export const TOKENS_PER_MINT = 10;
const HOUR_MS = 3_600_000;
const COOKIE = "brinell_visitor";
const used = new Map<string, number[]>();

let signer: Keypair | null | undefined;
export function demoSigner(): Keypair | null {
  if (signer === undefined) {
    try {
      signer = keypairFromEnv("DEMO_SIGNER_KEYPAIR");
    } catch {
      signer = null;
    }
  }
  return signer;
}

/** The visitor's id from a cookie, set on first use. */
export async function visitorId(): Promise<string> {
  const jar = await cookies();
  const existing = jar.get(COOKIE)?.value;
  if (existing && /^[0-9a-f-]{36}$/.test(existing)) return existing;
  const id = crypto.randomUUID();
  jar.set(COOKIE, id, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 86_400, path: "/" });
  return id;
}

const depositKey = (visitor: string) => `demo-deposits:${visitor}`;
const mintKeys = (visitor: string, wallet: string) => [`test-tokens:visitor:${visitor}`, `test-tokens:wallet:${wallet}`];
const ALL_MINTS = "test-tokens:all";

function memoryLeft(key: string, limit: number, now: number): number {
  const recent = (used.get(key) ?? []).filter((t) => now - t < HOUR_MS);
  used.set(key, recent);
  return Math.max(0, limit - recent.length);
}

/** Uses left in the rolling hour for a key, in Upstash (or memory when it's off). */
export async function left(key: string, limit: number, now: number): Promise<number> {
  const r = redis();
  if (r) {
    try {
      return Math.max(0, limit - (await windowCount(r, key)));
    } catch (e) {
      console.error("limit store read failed, counting in memory:", (e as Error).message);
    }
  }
  return memoryLeft(key, limit, now);
}

/** Counts one use against a key's hour; false when none is left. */
export async function take(key: string, limit: number, now: number): Promise<boolean> {
  const r = redis();
  if (r) {
    try {
      return (await windowTake(r, key, limit, HOUR_MS / 1000)).ok;
    } catch (e) {
      console.error("limit store write failed, counting in memory:", (e as Error).message);
    }
  }
  if (memoryLeft(key, limit, now) === 0) return false;
  used.get(key)!.push(now);
  return true;
}

export const depositsLeft = (visitor: string, now = Date.now()) => left(depositKey(visitor), DEPOSITS_PER_HOUR, now);
export const takeDeposit = (visitor: string, now = Date.now()) => take(depositKey(visitor), DEPOSITS_PER_HOUR, now);

/** Test-token mints left this hour: the lowest of the visitor's, the wallet's and everyone's. */
export async function mintsLeft(visitor: string, wallet: string, now = Date.now()): Promise<number> {
  const [a, b] = await Promise.all(mintKeys(visitor, wallet).map((k) => left(k, MINTS_PER_HOUR, now)));
  return Math.min(a!, b!, await left(ALL_MINTS, MINTS_PER_HOUR_ALL, now));
}

/** Counts one mint against the visitor, the wallet and everyone; refused when any is used up. */
export async function takeMint(visitor: string, wallet: string, now = Date.now()): Promise<boolean> {
  if ((await mintsLeft(visitor, wallet, now)) === 0) return false;
  const taken = await Promise.all([...mintKeys(visitor, wallet).map((k) => take(k, MINTS_PER_HOUR, now)), take(ALL_MINTS, MINTS_PER_HOUR_ALL, now)]);
  return taken.every(Boolean);
}

export const ONE_TOKEN = 10n ** BigInt(TEST_TOKEN_DECIMALS);
export const tokensOf = (base: bigint) => Number(base) / 10 ** TEST_TOKEN_DECIMALS;
