// The input store: each published report's inputs, kept 24 h under their hash (Coingecko's data among them is not
// kept longer), and a pointer from each report account to its latest hash.
import type { ReportInputs } from "@brinell/engine";
import type { InputsMeta } from "./inputs.ts";
import type { CrossCheck } from "./jupiter.ts";
import { redis } from "./redis.ts";

export const INPUTS_TTL_S = 86_400;

export interface StoredInputs {
  hash: string;
  inputs: ReportInputs;
  meta: InputsMeta & { crossCheck: CrossCheck | null };
  storedAt: number;
}

export class StoreUnavailable extends Error {
  constructor() {
    super("UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are not set");
  }
}

export async function storeInputs(report: string, s: Omit<StoredInputs, "storedAt">): Promise<StoredInputs> {
  const r = redis();
  if (!r) throw new StoreUnavailable();
  const entry: StoredInputs = { ...s, storedAt: Math.floor(Date.now() / 1000) };
  await Promise.all([
    r.set(`inputs:${s.hash}`, entry, { ex: INPUTS_TTL_S }),
    r.set(`latest:${report}`, s.hash, { ex: INPUTS_TTL_S }),
  ]);
  return entry;
}

/** The stored inputs for a hash, or null once they have expired (or were never stored). */
export async function loadInputs(hash: string): Promise<StoredInputs | null> {
  const r = redis();
  if (!r) throw new StoreUnavailable();
  return (await r.get<StoredInputs>(`inputs:${hash}`)) ?? null;
}
