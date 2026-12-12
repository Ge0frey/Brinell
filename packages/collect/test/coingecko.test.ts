// The Coingecko client's retry, backoff and hourly cache, against a stubbed fetch (no network, no Upstash).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.UPSTASH_REDIS_REST_TOKEN;
process.env.COINGECKO_API_KEY = "test-key";

const { tokenPools, CoingeckoError } = await import("../src/coingecko.ts");

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

let calls: { url: string; at: number }[];
function stubFetch(responses: (() => Response)[]) {
  calls = [];
  let i = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    expect((init.headers as Record<string, string>)["x-cg-pro-api-key"]).toBe("test-key");
    calls.push({ url, at: Date.now() });
    return responses[Math.min(i++, responses.length - 1)]!();
  }));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-12T12:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Coingecko client", () => {
  it("retries a 429 after the retry-after the server gives", async () => {
    stubFetch([() => json(429, {}, { "retry-after": "3" }), () => json(200, { data: [] })]);
    const p = tokenPools("MintA");
    await vi.advanceTimersByTimeAsync(2_999);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    const r = await p;
    expect(calls).toHaveLength(2);
    expect(calls[1]!.at - calls[0]!.at).toBe(3_000);
    expect(r.value).toEqual([]);
    expect(r.fromFallback).toBe(false);
  });

  it("backs off 1, 2 and 4 s on 5xx, then gives up with the status", async () => {
    stubFetch([() => json(503, { status: { error_code: 503 } })]);
    const p = tokenPools("MintB");
    const settled = p.then(() => null, (e: unknown) => e);
    await vi.advanceTimersByTimeAsync(7_000);
    const err = await settled;
    expect(err).toBeInstanceOf(CoingeckoError);
    expect((err as InstanceType<typeof CoingeckoError>).status).toBe(503);
    expect(calls.map((c, i) => (i ? c.at - calls[i - 1]!.at : 0))).toEqual([0, 1_000, 2_000, 4_000]);
  });

  it("does not retry a 401", async () => {
    stubFetch([() => json(401, { status: { error_code: 10002 } })]);
    await expect(tokenPools("MintC")).rejects.toThrow(/401 \(10002\)/);
    expect(calls).toHaveLength(1);
  });

  it("serves a result for an hour without calling again, then refetches", async () => {
    stubFetch([() => json(200, { data: [] })]);
    const first = await tokenPools("MintD");
    vi.setSystemTime(new Date("2026-12-12T12:59:59Z"));
    const again = await tokenPools("MintD");
    expect(calls).toHaveLength(1);
    expect(again.fetchedAt).toBe(first.fetchedAt);
    vi.setSystemTime(new Date("2026-12-12T13:00:01Z"));
    const later = await tokenPools("MintD");
    expect(calls).toHaveLength(2);
    expect(later.fetchedAt).toBeGreaterThan(first.fetchedAt);
  });
});
