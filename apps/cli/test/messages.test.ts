import { describe, expect, it } from "vitest";
import { CoingeckoError } from "@brinell/collect";
import { Fail, failureText, masked } from "../src/messages.ts";

describe("recompute's error messages", () => {
  it("names the plan when Coingecko answers 10005", () => {
    const e = new CoingeckoError("Coingecko returned 401 (10005) for /onchain/networks/solana", 401, "10005");
    expect(failureText(e)).toBe("Coingecko returned 10005: this command needs an Analyst key.");
  });

  it("says the key was refused on any other 401", () => {
    expect(failureText(new CoingeckoError("Coingecko returned 401", 401, null))).toBe("Coingecko refused the key (401): check COINGECKO_API_KEY.");
  });

  it("prints its own failures as written", () => {
    expect(failureText(new Fail("COINGECKO_API_KEY is not set. Put your key in .env or the environment."))).toBe(
      "COINGECKO_API_KEY is not set. Put your key in .env or the environment.",
    );
  });

  it("masks a key in any other error", () => {
    const e = new Error("request to https://mainnet.helius-rpc.com/?api-key=abc-123&x=1 failed");
    expect(failureText(e)).toBe("request to https://mainnet.helius-rpc.com/?api-key=***&x=1 failed");
    expect(masked("https://rpc.example/?token=s3cret")).toBe("https://rpc.example/?token=***");
  });
});
