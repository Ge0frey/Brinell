// The replay tape: the attack step by step, rebuilt from the fixture's swaps and rounds. The swaps must land on the
// balances the fixture records, and the feed and borrows must be the fixture's own.
import { describe, expect, it } from "vitest";
import { SOLEND_USDH as F } from "@brinell/collect";
import { replayTape } from "../lib/replay.ts";

const steps = replayTape();
const whole = (raw: string) => Number(raw) / 1e6;

describe("replay tape", () => {
  it("opens on the pool before the push, at the feed's last round", () => {
    expect(steps[0]!.kind).toBe("start");
    expect(steps[0]!.usdh).toBeCloseTo(whole(F.pool.moments[0]!.usdh), 0);
    expect(steps[0]!.feed).toBe(F.feed.before.price);
    expect(steps[0]!.saber!).toBeGreaterThan(0.99);
    expect(steps[0]!.saber!).toBeLessThan(1.01);
  });

  it("rebuilds the recorded balances after the push and after the unwind", () => {
    const lastPush = steps.filter((s) => s.kind === "push").at(-1)!;
    const lastUnwind = steps.filter((s) => s.kind === "unwind").at(-1)!;
    expect(lastPush.usdh).toBeCloseTo(whole(F.pool.moments[1]!.usdh), 0);
    expect(lastPush.usdc).toBeCloseTo(whole(F.pool.moments[1]!.usdc), 0);
    expect(lastUnwind.usdh).toBeCloseTo(whole(F.pool.moments[2]!.usdh), 0);
    expect(lastUnwind.usdc).toBeCloseTo(whole(F.pool.moments[2]!.usdc), 0);
  });

  it("prices USDH far above a dollar on Saber at the top of the push", () => {
    const lastPush = steps.filter((s) => s.kind === "push").at(-1)!;
    expect(lastPush.saber!).toBeGreaterThan(F.feed.wave0216.price);
  });

  it("has one step per swap and per borrow, the feed's rounds, and the bad debt last", () => {
    expect(steps.filter((s) => s.kind === "push" || s.kind === "unwind").length).toBe(F.pool.swaps.length);
    expect(steps.filter((s) => s.kind === "borrow").length).toBe(F.wave.length);
    expect(steps.filter((s) => s.kind === "feed").map((s) => s.feed)).toEqual([F.feed.wave0216.price, F.feed.wave0253.price]);
    expect(steps.at(-1)!.kind).toBe("debt");
    expect(steps.at(-1)!.borrowed.length).toBe(F.wave.length);
  });
});
