import { describe, expect, it } from "vitest";
import { getAddressEncoder } from "@solana/kit";
import { BINS_PER_ARRAY, binArrayIndex, decodeBinArray, decodePair } from "../src/meteora.ts";

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const SOL = "So11111111111111111111111111111111111111112";
const enc = getAddressEncoder();

function pairBytes(o: { baseFactor: number; powerFactor: number; activeId: number; binStep: number }) {
  const b = new Uint8Array(904);
  const v = new DataView(b.buffer);
  v.setUint16(8, o.baseFactor, true);
  b[34] = o.powerFactor;
  v.setInt32(76, o.activeId, true);
  v.setUint16(80, o.binStep, true);
  b.set(enc.encode(JUP as never), 88);
  b.set(enc.encode(SOL as never), 120);
  return b;
}

describe("Meteora DLMM accounts", () => {
  it("reads the pair's active bin, bin step, mints and base fee", () => {
    const p = decodePair(pairBytes({ baseFactor: 1875, powerFactor: 0, activeId: -159, binStep: 80 }));
    expect(p.activeId).toBe(-159);
    expect(p.binStep).toBe(80);
    expect(p.mintX).toBe(JUP);
    expect(p.mintY).toBe(SOL);
    // 1875 × 80 × 10 = 1,500,000 in 10⁹: 0.15%, 1,500 millionths
    expect(p.feeRate).toBe(1500);
    expect(decodePair(pairBytes({ baseFactor: 5000, powerFactor: 1, activeId: 0, binStep: 10 })).feeRate).toBe(5000);
  });

  it("numbers a bin array's bins from its index, negative ones included", () => {
    const b = new Uint8Array(56 + BINS_PER_ARRAY * 144);
    const v = new DataView(b.buffer);
    v.setBigInt64(8, -2n, true);
    v.setBigUint64(56, 7n, true); // bin 0 of the array: X
    v.setBigUint64(56 + 69 * 144 + 8, 9n, true); // bin 69: Y
    const a = decodeBinArray(b);
    expect(a.index).toBe(-2);
    expect(a.bins).toHaveLength(70);
    expect(a.bins[0]).toEqual([-140, 7n, 0n]);
    expect(a.bins[69]).toEqual([-71, 0n, 9n]);
  });

  it("finds a bin's array by floor division", () => {
    expect(binArrayIndex(0)).toBe(0);
    expect(binArrayIndex(69)).toBe(0);
    expect(binArrayIndex(70)).toBe(1);
    expect(binArrayIndex(-1)).toBe(-1);
    expect(binArrayIndex(-70)).toBe(-1);
    expect(binArrayIndex(-71)).toBe(-2);
  });
});
