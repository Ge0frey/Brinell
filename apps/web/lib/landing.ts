// The landing's figures, all read the way the screens read them: the What-if report with its ladder (the one
// published report whose pushes pay, so the press has a load to show), the live report of the reserve it varies,
// what each sample vault's guard answers right now, the keeper's last run, and the Solend replay's verdict.
import { unstable_cache } from "next/cache";
import { whatIfFor } from "@brinell/collect";
import { Status } from "@brinell/engine";
import { loadMarkets, loadReport, loadVaults, type Collateral, type MarketsData, type ReportData, type VaultView } from "./data";
import { isUnbounded } from "./format";
import { FIXTURE, replayVerdict } from "./replay";

export interface GuardAnswer {
  key: VaultView["key"];
  token: string;
  minRatioBps: string;
  maxAgeS: number;
  /** null when the guard lets the deposit through. */
  code: 6000 | 6001 | null;
  name: "STALE" | "UNSAFE" | null;
}

/**
 * What assert_safe answers a deposit into this vault now: its age and status checks, in the program's order. The
 * reserve and keeper checks pass by construction: each vault names its report's reserve, and the keeper wrote both.
 */
export function guardAnswer(v: VaultView, now: number): GuardAnswer {
  const r = v.collateral.report;
  const base = { key: v.key, token: v.collateral.token, minRatioBps: v.minRatioBps, maxAgeS: v.maxAgeS };
  if (now - r.publishedAt > v.maxAgeS) return { ...base, code: 6000, name: "STALE" };
  if (r.status === Status.NotPoolPriced) return { ...base, code: null, name: null };
  if (r.status === Status.Safe && BigInt(r.ratioBps) >= BigInt(v.minRatioBps)) return { ...base, code: null, name: null };
  return { ...base, code: 6001, name: "UNSAFE" };
}

export interface LandingData {
  readAt: number;
  whatIf: ReportData & { computed: NonNullable<ReportData["computed"]>; stored: NonNullable<ReportData["stored"]> };
  scenario: { name: string; summary: string };
  /** The live report of the reserve the What-if varies, when it is published. */
  live: Collateral | null;
  guards: GuardAnswer[];
  keeperRun: MarketsData["keeperRun"];
  reports: number;
  replay: { status: Status; ratioBps: string; badDebtUsd: number; source: { title: string; url: string } };
}

export async function loadLanding(): Promise<LandingData> {
  const now = Math.floor(Date.now() / 1000);
  const markets = await loadMarkets();
  if (markets.devnetError) throw new Error(markets.devnetError);
  const row = markets.rows.find((c) => c.scenario === "whatif" && c.report.status !== Status.UnderReview && !isUnbounded(c.report.ratioBps));
  if (!row) throw new Error("no What-if report with a ladder is published");
  const scenario = whatIfFor(row.report.reserve);
  if (!scenario) throw new Error("the What-if report names no known scenario");
  const [d, vaults] = await Promise.all([loadReport(row.report.reserve, "whatif"), loadVaults()]);
  if (!d?.computed || !d.stored) throw new Error("the What-if report's inputs couldn't be read");
  const live = markets.rows.find((c) => c.scenario === "live" && c.report.reserve === scenario.baseReserve) ?? null;
  const f = replayVerdict().figures;
  return {
    readAt: now,
    whatIf: { ...d, computed: d.computed, stored: d.stored },
    scenario: { name: scenario.name, summary: scenario.summary },
    live,
    guards: vaults.map((v) => guardAnswer(v, now)),
    keeperRun: markets.keeperRun,
    reports: markets.rows.length,
    replay: {
      status: f.status,
      ratioBps: f.ratioBps.toString(),
      badDebtUsd: FIXTURE.incident.badDebtUsd,
      source: FIXTURE.sources[FIXTURE.incident.badDebtSource]!,
    },
  };
}

// The landing caches its reads as one value for 5 minutes. Inside the cache, the stores' uncached reads don't make
// the page dynamic, so it stays a static page regenerated in the background. The value is stored as JSON, so
// bigints and the engine's unbounded numbers are tagged on the way in and restored on the way out.
const tag = (_k: string, v: unknown) =>
  typeof v === "bigint" ? { $big: v.toString() } : typeof v === "number" && !Number.isFinite(v) ? { $num: String(v) } : v;
const untag = (_k: string, v: unknown) => {
  if (v && typeof v === "object") {
    if ("$big" in v) return BigInt((v as { $big: string }).$big);
    if ("$num" in v) return Number((v as { $num: string }).$num);
  }
  return v;
};
const cached = unstable_cache(async () => JSON.stringify(await loadLanding(), tag), ["landing"], { revalidate: 300 });

export async function landingData(): Promise<LandingData> {
  return JSON.parse(await cached(), untag) as LandingData;
}
