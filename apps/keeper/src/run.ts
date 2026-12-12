// One keeper run (F8): for each target, collect (retried once), compute, store the inputs, and publish when the
// figures changed or the report is 45 minutes old. A Live reserve that computes Unsafe goes out Under review with every
// figure withheld, and its figures go to the private disclosure log (F11). One failing target never stops the rest;
// repeated Coingecko 429s end the run early so the next one carries on. Effects are passed in, so tests can inject
// failures and a forced verdict.
import type { PublicKey } from "@solana/web3.js";
import { Scenario, Status, type Computed, type ReportFigures, type ReportInputs } from "@brinell/engine";
import type { Built, Disclosure, KeeperRun } from "@brinell/collect";

/**
 * Unchanged figures are republished once the report is 45 minutes old, so a run on the 15-minute schedule keeps
 * every Live report under an hour old.
 */
export const REPUBLISH_AFTER_S = 45 * 60;
/** Targets in a row that fail on Coingecko 429s before the run stops. */
export const RATE_LIMIT_STOP = 2;

export interface Target {
  /** For local logs only: it names the reserve. */
  label: string;
  market: PublicKey;
  reserve: PublicKey;
  scenario: Scenario;
  mint: PublicKey;
  build: () => Promise<Built>;
  /** Written by a forced run against a test reserve. */
  test?: boolean;
}

export interface Existing {
  figures: Omit<ReportFigures, "slot">;
  inputsHash: string;
  engineVersion: number;
  publishedAt: number;
}

export interface Deps {
  compute: (inputs: ReportInputs) => Computed;
  hash: (inputs: ReportInputs) => { bytes: Uint8Array; hex: string };
  storeInputs: (target: Target, hashHex: string, built: Built) => Promise<void>;
  existing: (target: Target) => Promise<Existing | null>;
  publish: (target: Target, figures: ReportFigures, hash: Uint8Array) => Promise<string>;
  recordDisclosure: (d: Omit<Disclosure, "firstSeen" | "lastSeen" | "notified" | "cleared">, now: number) => Promise<unknown>;
  clearDisclosure: (reserve: string, now: number) => Promise<unknown>;
  now: () => number;
  /** Per-target detail, only when running locally with --verbose. */
  detail: (line: string) => void;
}

export type Outcome = "published" | "unchanged" | "skipped";

/** F11: the figures a Live Unsafe report is published with. */
export const withheld = (f: ReportFigures): ReportFigures => ({
  ...f,
  status: Status.UnderReview,
  worstMoveBps: 0,
  costUsdMicro: 0n,
  gainUsdMicro: 0n,
  marginUsdMicro: 0n,
  ratioBps: 0n,
  safeCap: 0n,
});

const sameFigures = (a: Omit<ReportFigures, "slot">, b: ReportFigures) =>
  a.status === b.status &&
  a.oracleKind === b.oracleKind &&
  a.worstMoveBps === b.worstMoveBps &&
  a.costUsdMicro === b.costUsdMicro &&
  a.gainUsdMicro === b.gainUsdMicro &&
  a.marginUsdMicro === b.marginUsdMicro &&
  a.ratioBps === b.ratioBps &&
  a.safeCap === b.safeCap &&
  a.currentCap === b.currentCap &&
  a.engineVersion === b.engineVersion;

const isRateLimit = (e: unknown) => (e as { status?: unknown })?.status === 429;

async function collect(t: Target): Promise<Built> {
  try {
    return await t.build();
  } catch (e) {
    if (isRateLimit(e)) throw e;
    return await t.build();
  }
}

async function runOne(t: Target, d: Deps): Promise<{ outcome: Outcome; underReview: boolean }> {
  const built = await collect(t);
  const computed = d.compute(built.inputs);
  const now = d.now();
  const unsafeLive = t.scenario === Scenario.Live && computed.figures.status === Status.Unsafe;
  const figures = unsafeLive ? withheld(computed.figures) : computed.figures;
  const { bytes, hex } = d.hash(built.inputs);
  await d.storeInputs(t, hex, built);
  if (t.scenario === Scenario.Live) {
    if (unsafeLive) {
      const f = computed.figures;
      await d.recordDisclosure(
        {
          reserve: t.reserve.toBase58(),
          market: t.market.toBase58(),
          figures: {
            worstMoveBps: f.worstMoveBps,
            costUsdMicro: f.costUsdMicro.toString(),
            gainUsdMicro: f.gainUsdMicro.toString(),
            marginUsdMicro: f.marginUsdMicro.toString(),
            ratioBps: f.ratioBps.toString(),
            safeCap: f.safeCap.toString(),
            currentCap: f.currentCap.toString(),
            slot: f.slot.toString(),
          },
          inputsHash: hex,
          test: t.test ?? false,
        },
        now,
      );
    } else {
      await d.clearDisclosure(t.reserve.toBase58(), now);
    }
  }
  const prev = await d.existing(t);
  const age = prev ? now - prev.publishedAt : Infinity;
  // A replay is history: its inputs never change, so its report is republished only when the engine's figures do.
  const history = t.scenario === Scenario.Replay;
  if (prev && sameFigures(prev.figures, figures) && (age < REPUBLISH_AFTER_S || history)) {
    d.detail(`${t.label}: ${Status[figures.status]}, figures unchanged and ${Math.round(age / 60)} min old`);
    return { outcome: "unchanged", underReview: unsafeLive };
  }
  const sig = await d.publish(t, figures, bytes);
  d.detail(`${t.label}: ${Status[figures.status]}, inputs ${hex.slice(0, 12)}…, slot ${figures.slot}, ${sig}`);
  return { outcome: "published", underReview: unsafeLive };
}

export async function runKeeper(targets: Target[], d: Deps): Promise<KeeperRun> {
  const run: KeeperRun = { startedAt: d.now(), finishedAt: 0, targets: targets.length, published: 0, unchanged: 0, skipped: 0, underReview: 0, endedEarly: false };
  let rateLimitedInARow = 0;
  for (const [i, t] of targets.entries()) {
    try {
      const r = await runOne(t, d);
      run[r.outcome]++;
      if (r.underReview) run.underReview++;
      rateLimitedInARow = 0;
    } catch (e) {
      run.skipped++;
      d.detail(`${t.label}: skipped, ${(e as Error).message}`);
      rateLimitedInARow = isRateLimit(e) ? rateLimitedInARow + 1 : 0;
      if (rateLimitedInARow >= RATE_LIMIT_STOP) {
        run.endedEarly = true;
        run.skipped += targets.length - i - 1;
        break;
      }
    }
  }
  run.finishedAt = d.now();
  return run;
}

/** The public log line: counts only. */
export const summaryLine = (r: KeeperRun) =>
  `keeper: ${r.targets} reports, ${r.published} published, ${r.unchanged} unchanged, ${r.skipped} skipped, ${r.underReview} under review${r.endedEarly ? ", ended early on Coingecko rate limits" : ""}, ${r.finishedAt - r.startedAt} s`;
