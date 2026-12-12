// The keeper's rules on injected effects: one failing reserve doesn't stop the others, a collect error is retried
// once, Coingecko 429s end the run early, a Live Unsafe verdict goes out Under review with zero figures and a
// disclosure entry, unchanged figures under an hour old aren't republished, and the summary carries counts only.
import { describe, expect, it } from "vitest";
import { Keypair } from "@solana/web3.js";
import { OracleKind, Scenario, Status, type Computed, type ReportFigures, type ReportInputs } from "@brinell/engine";
import type { Built } from "@brinell/collect";
import { REPUBLISH_AFTER_S, runKeeper, summaryLine, type Deps, type Existing, type Target } from "../src/run.ts";

const figures = (status: Status, slot = 100n): ReportFigures => ({
  status,
  oracleKind: OracleKind.ScopeOrcaWhirlpool,
  worstMoveBps: 2500,
  costUsdMicro: 1_526_000_000n,
  gainUsdMicro: 1_334_249_000_000n,
  marginUsdMicro: -1_332_723_000_000n,
  ratioBps: 11n,
  safeCap: 18_278_715_770_197n,
  currentCap: 27_500_000_000_000n,
  slot,
  engineVersion: 1,
});

/** A target whose inputs carry the verdict the fake engine returns. */
function target(label: string, verdict: Status, scenario = Scenario.Live, build?: () => Promise<Built>): Target {
  return {
    label,
    market: Keypair.generate().publicKey,
    reserve: Keypair.generate().publicKey,
    scenario,
    mint: Keypair.generate().publicKey,
    build: build ?? (async () => ({ inputs: { verdict } as unknown as ReportInputs, meta: {} as Built["meta"], path: null })),
  };
}

function deps(over: Partial<Deps> = {}, existing: Map<string, Existing> = new Map()) {
  const calls = { published: [] as { label: string; figures: ReportFigures }[], disclosures: [] as Record<string, unknown>[], cleared: [] as string[], stored: 0, lines: [] as string[] };
  let t = 1_765_540_800;
  const d: Deps = {
    compute: (inputs) => ({ figures: figures((inputs as unknown as { verdict: Status }).verdict) }) as Computed,
    hash: () => ({ bytes: new Uint8Array(32).fill(1), hex: "01".repeat(32) }),
    storeInputs: async () => {
      calls.stored++;
    },
    existing: async (tg) => existing.get(tg.label) ?? null,
    publish: async (tg, f) => {
      calls.published.push({ label: tg.label, figures: f });
      return "sig";
    },
    recordDisclosure: async (entry) => {
      calls.disclosures.push(entry);
    },
    clearDisclosure: async (reserve) => {
      calls.cleared.push(reserve);
    },
    now: () => t++,
    detail: (line) => calls.lines.push(line),
    ...over,
  };
  return { d, calls };
}

describe("keeper run", () => {
  it("publishes the other reserves when one fails (F8.2)", async () => {
    let attempts = 0;
    const broken = target("Live BROKEN", Status.Safe, Scenario.Live, async () => {
      attempts++;
      throw new Error("RPC timed out");
    });
    const { d, calls } = deps();
    const run = await runKeeper([target("Live A", Status.Safe), broken, target("What-if B", Status.Unsafe, Scenario.WhatIf)], d);
    expect(run).toMatchObject({ targets: 3, published: 2, skipped: 1, endedEarly: false });
    expect(calls.published.map((p) => p.label)).toEqual(["Live A", "What-if B"]);
    expect(attempts).toBe(2); // collected, retried once, then skipped
  });

  it("publishes after a collect error that the retry clears", async () => {
    let attempts = 0;
    const flaky = target("Live FLAKY", Status.Safe, Scenario.Live, async () => {
      if (++attempts === 1) throw new Error("socket hang up");
      return { inputs: { verdict: Status.Safe } as unknown as ReportInputs, meta: {} as Built["meta"], path: null };
    });
    const { d } = deps();
    expect(await runKeeper([flaky], d)).toMatchObject({ published: 1, skipped: 0 });
  });

  it("ends the run early after Coingecko 429s in a row; the rest keep their reports", async () => {
    const limited = (label: string) =>
      target(label, Status.Safe, Scenario.Live, async () => {
        throw Object.assign(new Error("Coingecko returned 429"), { status: 429 });
      });
    const { d, calls } = deps();
    const run = await runKeeper([target("Live A", Status.Safe), limited("Live B"), limited("Live C"), target("Live D", Status.Safe)], d);
    expect(run).toMatchObject({ targets: 4, published: 1, skipped: 3, endedEarly: true });
    expect(calls.published.map((p) => p.label)).toEqual(["Live A"]);
  });

  it("publishes a Live Unsafe verdict Under review with zero figures, and records the disclosure (F11.1)", async () => {
    const t = target("Live X", Status.Unsafe);
    t.test = true;
    const { d, calls } = deps();
    const run = await runKeeper([t], d);
    expect(run.underReview).toBe(1);
    const f = calls.published[0]!.figures;
    expect(f.status).toBe(Status.UnderReview);
    expect([f.worstMoveBps, f.costUsdMicro, f.gainUsdMicro, f.marginUsdMicro, f.ratioBps, f.safeCap]).toEqual([0, 0n, 0n, 0n, 0n, 0n]);
    expect(f.currentCap).toBe(27_500_000_000_000n);
    expect(calls.disclosures).toHaveLength(1);
    expect(calls.disclosures[0]).toMatchObject({ reserve: t.reserve.toBase58(), test: true, figures: { ratioBps: "11", marginUsdMicro: "-1332723000000" } });
  });

  it("publishes a What-if Unsafe verdict with its figures: a scenario is no live reserve", async () => {
    const { d, calls } = deps();
    await runKeeper([target("What-if", Status.Unsafe, Scenario.WhatIf)], d);
    expect(calls.published[0]!.figures.status).toBe(Status.Unsafe);
    expect(calls.published[0]!.figures.ratioBps).toBe(11n);
    expect(calls.disclosures).toHaveLength(0);
  });

  it("clears an open disclosure when a Live reserve computes Safe again", async () => {
    const t = target("Live Y", Status.Safe);
    const { d, calls } = deps();
    await runKeeper([t], d);
    expect(calls.cleared).toEqual([t.reserve.toBase58()]);
  });

  it("doesn't republish unchanged figures under an hour old, and does at an hour", async () => {
    const fresh = new Map<string, Existing>([["Live A", { figures: figures(Status.Safe, 50n), inputsHash: "x", engineVersion: 1, publishedAt: 1_765_540_800 - 60 }]]);
    const one = deps({}, fresh);
    expect(await runKeeper([target("Live A", Status.Safe)], one.d)).toMatchObject({ published: 0, unchanged: 1 });
    expect(one.calls.stored).toBe(1);

    const old = new Map<string, Existing>([["Live A", { figures: figures(Status.Safe, 50n), inputsHash: "x", engineVersion: 1, publishedAt: 1_765_540_800 - REPUBLISH_AFTER_S }]]);
    expect(await runKeeper([target("Live A", Status.Safe)], deps({}, old).d)).toMatchObject({ published: 1 });

    const changed = new Map<string, Existing>([["Live A", { figures: { ...figures(Status.Safe), ratioBps: 12n }, inputsHash: "x", engineVersion: 1, publishedAt: 1_765_540_800 - 60 }]]);
    expect(await runKeeper([target("Live A", Status.Safe)], deps({}, changed).d)).toMatchObject({ published: 1 });
  });

  it("publishes a Replay Unsafe verdict with its figures, and republishes it only when they change", async () => {
    const first = deps();
    expect(await runKeeper([target("Replay", Status.Unsafe, Scenario.Replay)], first.d)).toMatchObject({ published: 1, underReview: 0 });
    expect(first.calls.published[0]!.figures.ratioBps).toBe(11n);
    expect(first.calls.disclosures).toHaveLength(0);

    const dayOld = new Map<string, Existing>([["Replay", { figures: figures(Status.Unsafe), inputsHash: "x", engineVersion: 1, publishedAt: 1_765_540_800 - 86_400 }]]);
    expect(await runKeeper([target("Replay", Status.Unsafe, Scenario.Replay)], deps({}, dayOld).d)).toMatchObject({ published: 0, unchanged: 1 });

    const changed = new Map<string, Existing>([["Replay", { figures: { ...figures(Status.Unsafe), ratioBps: 82n }, inputsHash: "x", engineVersion: 1, publishedAt: 1_765_540_800 - 60 }]]);
    expect(await runKeeper([target("Replay", Status.Unsafe, Scenario.Replay)], deps({}, changed).d)).toMatchObject({ published: 1 });
  });

  it("logs counts only in its summary", async () => {
    const t = target("Live SECRET", Status.Unsafe);
    const { d } = deps();
    const line = summaryLine(await runKeeper([t], d));
    expect(line).toMatch(/^keeper: 1 reports, 1 published, 0 unchanged, 0 skipped, 1 under review, \d+ s$/);
    expect(line).not.toContain("SECRET");
    expect(line).not.toContain(t.reserve.toBase58());
  });
});
