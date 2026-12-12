import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { canonicalJson, differingFields, dlmmPushBins, dlmmRoundTrip, hashHex, inputsHash, type DlmmPool, type ReportInputs } from "../src/index.ts";

describe("canonical inputs and hash", () => {
  it("sorts keys at every depth and drops whitespace", () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { z: 1, y: "s" }], c: null } })).toBe('{"a":{"c":null,"d":[3,{"y":"s","z":1}]},"b":1}');
  });

  it("hashes the same inputs to the same bytes whatever their key order, and is SHA-256 of the canonical JSON", () => {
    const a = { version: 1, scenario: "Live", market: "M" } as unknown as ReportInputs;
    const b = { market: "M", scenario: "Live", version: 1 } as unknown as ReportInputs;
    expect(hashHex(inputsHash(a))).toBe(hashHex(inputsHash(b)));
    expect(hashHex(inputsHash(a))).toBe(createHash("sha256").update('{"market":"M","scenario":"Live","version":1}').digest("hex"));
  });

  it("refuses values that don't round-trip through JSON", () => {
    expect(() => canonicalJson({ a: Infinity })).toThrow();
    expect(() => canonicalJson({ a: 1n })).toThrow();
  });

  it("names the fields that differ", () => {
    const a = { reserve: { ltvPct: 80, decimals: 6 }, flow: { sellUsdPerSecond: 1 }, market: "M" };
    const b = { reserve: { ltvPct: 85, decimals: 6 }, flow: { sellUsdPerSecond: 1 }, market: "M" };
    expect(differingFields(a, b)).toEqual(["reserve.ltvPct"]);
    expect(differingFields(a, a)).toEqual([]);
  });
});

// Bins of step 10 bp: 1,000 X in each bin above the active one, 1,000 Y in each below, both in the active one.
function pool(feeRate: number): DlmmPool {
  const bins = new Map<number, { x: bigint; y: bigint }>();
  for (let id = -500; id <= 500; id++) bins.set(id, { x: id >= 0 ? 1000n * 10n ** 6n : 0n, y: id <= 0 ? 1000n * 10n ** 6n : 0n });
  return { binStep: 10, activeId: 0, bins, feeRate, coveredFrom: -500, coveredTo: 500 };
}

describe("DLMM bins", () => {
  it("moves the active bin by ⌈ln k / ln 1.001⌉ and buys every X in between", () => {
    const steps = Math.ceil(Math.log(1.25) / Math.log(1.001));
    const r = dlmmRoundTrip(pool(0), 1.25);
    expect(r.push.activeId).toBe(steps);
    expect(r.push.amountOut).toBe(BigInt(steps) * 1000n * 10n ** 6n);
    expect(r.outOfRange).toBe(false);
  });

  it("loses only rounding without a fee, and about twice the fee with one", () => {
    const free = dlmmRoundTrip(pool(0), 1.1);
    expect(Number(free.loss)).toBeLessThan(Number(free.push.amountIn) * 1e-9 + 1000);
    const fee = dlmmRoundTrip(pool(3000), 1.1);
    const share = Number(fee.loss) / Number(fee.push.amountIn);
    expect(share).toBeGreaterThan(0.0055);
    expect(share).toBeLessThan(0.0065);
  });

  it("pushes down as well as up", () => {
    const down = dlmmPushBins(pool(0), -20);
    expect(down.activeId).toBe(-20);
    expect(down.amountOut).toBe(20n * 1000n * 10n ** 6n);
  });
});
