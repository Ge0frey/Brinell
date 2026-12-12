// F3.2: the Solend USDH replay through the engine. The fixture is the pool, feed, reserve and borrowable USDC as the
// attack transactions recorded them on 2 November 2022.
import { describe, expect, it } from "vitest";
import { OracleKind, Status, U64_MAX, computeReport, inputsHash, sourceRoundTrip } from "@brinell/engine";
import { SOLEND_USDH, replayInputs, replayStart } from "../src/replay.ts";

const inputs = replayInputs();
const computed = computeReport(inputs, BigInt(replayStart().slot));
const f = computed.figures;

describe("the Solend USDH replay (F3.2)", () => {
  it("the worst move's profit is positive: Unsafe before the loss", () => {
    expect(computed.worst).not.toBeNull();
    expect(computed.worst!.profitUsd).toBeGreaterThan(0);
    expect(f.status).toBe(Status.Unsafe);
    expect(f.marginUsdMicro).toBeLessThan(0n);
  });

  it("is priced as a Switchboard feed reading a Saber StableSwap pool, with no guard to refuse a push", () => {
    expect(f.oracleKind).toBe(OracleKind.SwitchboardStableSwap);
    expect(computed.moves.every((m) => m.refused === null)).toBe(true);
    expect(computed.moves.every((m) => m.hold.path === "none")).toBe(true);
  });

  it("every ladder push pays, since 95% LTV turns any rise above +5.3% into borrowing power past the collateral", () => {
    expect(computed.ladder.map((r) => r.label)).toEqual(["+10%", "+25%", "+50%", "+300%"]);
    for (const row of computed.ladder) expect(row.move.pays).toBe(true);
    // (1 + x) × 0.95 > 1 from x ≈ 5.26%: the 1% grid's first paying move is +6%.
    expect(computed.moves.find((m) => m.pays)!.x).toBeCloseTo(0.06, 9);
  });

  it("the gain is capped by the Stable pool's USDC: 211,099 USDC borrowed against the least USDH that unlocks it", () => {
    const worst = computed.worst!;
    expect(worst.x).toBeCloseTo(3, 9);
    expect(worst.borrowedUsd).toBeCloseTo(211_099.308046, 4);
    // D = 211,099.31 ÷ (0.998654 × 4 × 0.95); gain = borrowed − D × P0.
    const d = 211_099.308046 / (0.998654 * 4 * 0.95);
    expect(worst.depositTokens).toBeCloseTo(d, 3);
    expect(worst.gainUsd).toBeCloseTo(211_099.308046 - d * 0.998654, 3);
  });

  it("at the pool's 4 bp fee the worst move costs $1,289, within 1% of what the attacker's own wallet lost", () => {
    expect(inputs.sourcePool!.feeRate).toBe(400);
    const worst = computed.worst!;
    expect(worst.costUsd).toBeCloseTo(1289.04, 1);
    const realized = Number(SOLEND_USDH.attackerCost.usdcRaw) / 1e6;
    expect(realized).toBeCloseTo(1282.048074, 6);
    expect(Math.abs(worst.costUsd - realized) / realized).toBeLessThan(0.01);
    // cost ÷ gain: 0.82% of what the push unlocks.
    expect(f.ratioBps).toBe(82n);
  });

  it("on a fee-free curve the round trip's cost stops at zero, not at the few base units rounding hands back", () => {
    const feeFree = sourceRoundTrip({ ...inputs.sourcePool!, feeRate: 0 }, 4);
    expect(feeFree.lossUsd).toBe(0);
  });

  it("a deposit of 461 USDH already pays, so the safe cap sits that far above what the reserve held", () => {
    expect(computed.safeCapTokens).toBeCloseTo(460.99, 1);
    const held = BigInt(SOLEND_USDH.reserve.deposits.value);
    expect(f.safeCap - held).toBe(BigInt(Math.floor(computed.safeCapTokens! * 1e6)));
    expect(f.safeCap).toBeLessThan(f.currentCap);
    expect(f.safeCap).not.toBe(U64_MAX);
  });

  it("the inputs hash is stable: the replay recomputes to the same figures every time", () => {
    const again = computeReport(replayInputs(), BigInt(replayStart().slot)).figures;
    expect(again).toEqual(f);
    expect(Buffer.from(inputsHash(inputs)).toString("hex")).toBe(Buffer.from(inputsHash(replayInputs())).toString("hex"));
  });
});
