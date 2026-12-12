// The demo signer: a server-held devnet keypair that signs deposits for visitors without a wallet.
// Its key never leaves the server. Each visitor gets 10 deposits an hour, counted on this server instance.
import { cookies } from "next/headers";
import { keypairFromEnv, TEST_TOKEN_DECIMALS } from "@brinell/collect";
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

export function depositsLeft(visitor: string, now = Date.now()): number {
  const recent = (used.get(visitor) ?? []).filter((t) => now - t < HOUR_MS);
  used.set(visitor, recent);
  return Math.max(0, DEPOSITS_PER_HOUR - recent.length);
}

export function takeDeposit(visitor: string, now = Date.now()): boolean {
  if (depositsLeft(visitor, now) === 0) return false;
  used.get(visitor)!.push(now);
  return true;
}

export const ONE_TOKEN = 10n ** BigInt(TEST_TOKEN_DECIMALS);
export const tokensOf = (base: bigint) => Number(base) / 10 ** TEST_TOKEN_DECIMALS;
