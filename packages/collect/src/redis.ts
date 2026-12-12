// The input store and shared counters: Upstash Redis over REST. Server-side only.
// Without UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN it is off, and callers fall back.
import { Redis } from "@upstash/redis";

let client: Redis | null | undefined;

export function redis(): Redis | null {
  if (client === undefined) {
    const url = process.env.UPSTASH_REDIS_REST_URL;
    const token = process.env.UPSTASH_REDIS_REST_TOKEN;
    client = url && token ? new Redis({ url, token }) : null;
  }
  return client;
}

/**
 * A fixed-window counter: how many times `key` was used in the current window. `take` counts one use
 * and reports whether it stayed within `limit`; the window starts at the first use and lasts `windowS`.
 */
export async function windowCount(r: Redis, key: string): Promise<number> {
  return Number((await r.get<number>(key)) ?? 0);
}

export async function windowTake(r: Redis, key: string, limit: number, windowS: number): Promise<{ ok: boolean; used: number }> {
  const used = await r.incr(key);
  if (used === 1) await r.expire(key, windowS);
  return { ok: used <= limit, used: Math.min(used, limit) };
}
