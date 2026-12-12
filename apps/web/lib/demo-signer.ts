// The demo signer: a server-held devnet keypair that signs deposits for visitors without a wallet.
// Its key never leaves the server. Each visitor gets 10 deposits an hour, counted in Redis when it is
// configured (shared by every server instance), otherwise in this instance's memory.
import { cookies } from "next/headers";
import { keypairFromEnv, redis, TEST_TOKEN_DECIMALS, windowCount, windowTake } from "@brinell/collect";
import type { Keypair } from "@solana/web3.js";

export const DEPOSITS_PER_HOUR = 10;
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

const key = (visitor: string) => `demo-deposits:${visitor}`;

function memoryLeft(visitor: string, now: number): number {
  const recent = (used.get(visitor) ?? []).filter((t) => now - t < HOUR_MS);
  used.set(visitor, recent);
  return Math.max(0, DEPOSITS_PER_HOUR - recent.length);
}

export async function depositsLeft(visitor: string, now = Date.now()): Promise<number> {
  const r = redis();
  if (!r) return memoryLeft(visitor, now);
  return Math.max(0, DEPOSITS_PER_HOUR - (await windowCount(r, key(visitor))));
}

export async function takeDeposit(visitor: string, now = Date.now()): Promise<boolean> {
  const r = redis();
  if (r) return (await windowTake(r, key(visitor), DEPOSITS_PER_HOUR, HOUR_MS / 1000)).ok;
  if (memoryLeft(visitor, now) === 0) return false;
  used.get(visitor)!.push(now);
  return true;
}

export const ONE_TOKEN = 10n ** BigInt(TEST_TOKEN_DECIMALS);
export const tokensOf = (base: bigint) => Number(base) / 10 ** TEST_TOKEN_DECIMALS;
