// Mainnet reads retry a request the endpoint refused for its rate (429), with backoff, and pass every other error on.
import { SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR, SolanaError, type RpcTransport } from "@solana/kit";
import { describe, expect, it, vi } from "vitest";
import { retryOn429 } from "../src/rpc.ts";

const http = (statusCode: number) =>
  new SolanaError(SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR, { headers: new Headers(), message: "refused", statusCode });
const config = { payload: { method: "getSlot" } } as Parameters<RpcTransport>[0];

describe("retryOn429", () => {
  it("retries a 429 and returns the answer that follows", async () => {
    const inner = vi.fn().mockRejectedValueOnce(http(429)).mockRejectedValueOnce(http(429)).mockResolvedValueOnce({ result: 42 });
    await expect(retryOn429(inner as unknown as RpcTransport, [1, 1, 1])(config)).resolves.toEqual({ result: 42 });
    expect(inner).toHaveBeenCalledTimes(3);
  });

  it("gives up after the last delay with the 429", async () => {
    const inner = vi.fn().mockRejectedValue(http(429));
    await expect(retryOn429(inner as unknown as RpcTransport, [1, 1])(config)).rejects.toMatchObject({ context: { statusCode: 429 } });
    expect(inner).toHaveBeenCalledTimes(3);
  });

  it("doesn't retry any other error", async () => {
    for (const e of [http(500), http(403), new TypeError("fetch failed")]) {
      const inner = vi.fn().mockRejectedValue(e);
      await expect(retryOn429(inner as unknown as RpcTransport, [1, 1])(config)).rejects.toBe(e);
      expect(inner).toHaveBeenCalledTimes(1);
    }
  });

  it("stops when the request was aborted", async () => {
    const ac = new AbortController();
    const inner = vi.fn().mockImplementation(async () => {
      ac.abort();
      throw http(429);
    });
    await expect(retryOn429(inner as unknown as RpcTransport, [1, 1])({ ...config, signal: ac.signal })).rejects.toMatchObject({ context: { statusCode: 429 } });
    expect(inner).toHaveBeenCalledTimes(1);
  });
});
