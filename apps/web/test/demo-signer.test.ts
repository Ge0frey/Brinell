// The demo signer's hourly limits keep counting, in this instance's memory, while Redis can't be reached,
// so a store outage never blocks a visitor's deposit and never lifts the limit.
import { afterEach, describe, expect, it, vi } from "vitest";

const unreachable = {
  get: vi.fn(async () => {
    throw new Error("fetch failed");
  }),
  incr: vi.fn(async () => {
    throw new Error("fetch failed");
  }),
  expire: vi.fn(async () => 1),
};

vi.mock("@brinell/collect", async (load) => ({ ...(await load<object>()), redis: () => unreachable }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => {} }) }));

const { DEPOSITS_PER_HOUR, depositsLeft, takeDeposit, takeMint, mintsLeft, MINTS_PER_HOUR } = await import("../lib/demo-signer");

afterEach(() => vi.clearAllMocks());

describe("demo signer limits with Redis unreachable", () => {
  it("counts deposits in memory: the hour's allowance, then refused", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const now = Date.now();
    expect(await depositsLeft("visitor-a", now)).toBe(DEPOSITS_PER_HOUR);
    for (let i = 0; i < DEPOSITS_PER_HOUR; i++) expect(await takeDeposit("visitor-a", now)).toBe(true);
    expect(await takeDeposit("visitor-a", now)).toBe(false);
    expect(await depositsLeft("visitor-a", now)).toBe(0);
    expect(unreachable.incr).toHaveBeenCalled();
  });

  it("frees a deposit an hour after it was taken", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const t0 = Date.now();
    for (let i = 0; i < DEPOSITS_PER_HOUR; i++) await takeDeposit("visitor-b", t0);
    expect(await takeDeposit("visitor-b", t0 + 60_000)).toBe(false);
    expect(await depositsLeft("visitor-b", t0 + 3_600_001)).toBe(DEPOSITS_PER_HOUR);
  });

  it("counts test-token mints per visitor and wallet in memory", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const now = Date.now();
    for (let i = 0; i < MINTS_PER_HOUR; i++) expect(await takeMint("visitor-c", "wallet-c", now)).toBe(true);
    expect(await takeMint("visitor-c", "wallet-c", now)).toBe(false);
    expect(await mintsLeft("visitor-d", "wallet-c", now)).toBe(0);
    expect(await mintsLeft("visitor-d", "wallet-d", now)).toBe(MINTS_PER_HOUR);
  });
});
