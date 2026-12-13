// The attack bench re-runs the engine's gain search in the browser on stripped inputs. At the report's own cap it must
// give the published reading; at the safe cap no push pays, and just past it the worst push does.
import { describe, expect, it } from "vitest";
import { Model } from "@brinell/engine/attack";
import { computeReport } from "@brinell/engine";
import { replayInputs, replayStart } from "@brinell/collect";
import { benchData } from "../lib/bench.ts";
import { verdictAtCap } from "../lib/bench-math.ts";

const inputs = replayInputs();
const computed = computeReport(inputs, BigInt(replayStart().slot));
const bench = benchData("test:replay", inputs, computed)!;
const model = new Model(bench.kit);
const feasible = bench.refused.map((r) => r == null);
const at = (cap: number) => verdictAtCap(model, bench.xs, bench.costUsd, feasible, bench.depositsTokens, cap);

describe("attack bench", () => {
  it("carries every push the engine searched, with the pool's depth rising", () => {
    expect(bench.xs.length).toBe(computed.moves.length);
    expect(bench.depthUsd).not.toBeNull();
    const d = bench.depthUsd!.filter((v): v is number => v != null);
    for (let i = 1; i < d.length; i++) expect(d[i]!).toBeGreaterThanOrEqual(d[i - 1]!);
  });

  it("strips the pool and Coingecko data from what crosses to the browser", () => {
    expect(bench.kit.sourcePool).toBeNull();
    expect(bench.kit.otherPools).toEqual([]);
    expect(bench.kit.flow).toBeNull();
  });

  it("gives the published reading at the report's cap", () => {
    const v = at(bench.capTokens!);
    expect(v.ratioBps).toBe(computed.figures.ratioBps);
    expect(v.unsafe).toBe(true);
    expect(bench.xs[v.worst]).toBeCloseTo(computed.worst!.x, 9);
  });

  it("turns Safe at the safe cap and Unsafe just above it", () => {
    expect(bench.safeCapTokens).not.toBeNull();
    expect(at(bench.safeCapTokens!).unsafe).toBe(false);
    expect(at(bench.safeCapTokens! + 1).unsafe).toBe(true);
  });

  it("gains nothing with the cap at today's deposits", () => {
    const v = at(bench.depositsTokens);
    expect(v.unsafe).toBe(false);
    expect(v.gains.every((g) => g.gainUsd <= 1e-9)).toBe(true);
  });
});
