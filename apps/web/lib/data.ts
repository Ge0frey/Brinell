// Server-side reads for the screens: devnet reports and vaults, joined with the mainnet Kamino reserves they cover.
// Never imported by a client component: it reads keyed RPC URLs from the environment.
import { PublicKey } from "@solana/web3.js";
import {
  devnetConnection,
  fetchMarkets,
  fetchReport,
  fetchReports,
  fetchReserves,
  fetchVault,
  lastPublishSignature,
  mainnetRpc,
  totalDeposits,
  traceOracle,
  whatIfFor,
  type KaminoReserve,
  type LadderRow,
  type OnchainReport,
  type OraclePath,
} from "@brinell/collect";
import { Scenario, Status } from "@brinell/engine";

/** A report older than this reads Stale; the sample vaults refuse it with STALE. */
export const STALE_AFTER_S = 6 * 3600;

export type ScenarioName = "live" | "whatif";
export const scenarioName = (s: Scenario): ScenarioName => (s === Scenario.WhatIf ? "whatif" : "live");

/** An onchain report with its integers as strings, so it can cross to a client component. */
export type ReportJson = Omit<OnchainReport, "costUsdMicro" | "gainUsdMicro" | "marginUsdMicro" | "ratioBps" | "safeCap" | "currentCap" | "slot"> & {
  costUsdMicro: string;
  gainUsdMicro: string;
  marginUsdMicro: string;
  ratioBps: string;
  safeCap: string;
  currentCap: string;
  slot: string;
};

const json = (r: OnchainReport): ReportJson => ({
  ...r,
  costUsdMicro: r.costUsdMicro.toString(),
  gainUsdMicro: r.gainUsdMicro.toString(),
  marginUsdMicro: r.marginUsdMicro.toString(),
  ratioBps: r.ratioBps.toString(),
  safeCap: r.safeCap.toString(),
  currentCap: r.currentCap.toString(),
  slot: r.slot.toString(),
});

export interface Collateral {
  report: ReportJson;
  scenario: ScenarioName;
  token: string;
  decimals: number;
  marketName: string;
  /** The live reserve's deposits today, in base units; null when Kamino couldn't be read. */
  deposited: string | null;
  /** Today's cap from Kamino for a live reserve, or the scenario's cap; null when unavailable. */
  cap: string | null;
  ltvPct: number | null;
  poolLabel: string | null;
  whatIf: { name: string; summary: string } | null;
  ageS: number;
  stale: boolean;
  /** Published before the engine computed it: engine version 0. */
  fixed: boolean;
}

const withTimeout = <T,>(p: Promise<T>, ms: number, what: string) =>
  Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${what} timed out after ${ms} ms`)), ms))]);

const DEX_LABEL: Record<string, string> = { orca: "Orca Whirlpool", raydium: "Raydium CLMM", meteora: "Meteora DLMM" };

async function kaminoFor(reports: OnchainReport[]) {
  const reserveAddrs = new Set<string>();
  for (const r of reports) reserveAddrs.add(r.scenario === Scenario.WhatIf ? (whatIfFor(r.reserve)?.baseReserve ?? "") : r.reserve);
  reserveAddrs.delete("");
  const rpc = mainnetRpc();
  const reserves = await withTimeout(fetchReserves(rpc, [...reserveAddrs]), 10_000, "Kamino reserves");
  const markets = await withTimeout(fetchMarkets(rpc, [...new Set(reserves.map((r) => r.market.toString()))]), 10_000, "Kamino markets");
  return {
    reserves: new Map(reserves.map((r) => [r.address.toString(), r])),
    marketNames: new Map(markets.map((m) => [m.address.toString(), m.name])),
  };
}

function collateral(r: OnchainReport, k: Awaited<ReturnType<typeof kaminoFor>> | null, now: number): Collateral {
  const w = r.scenario === Scenario.WhatIf ? whatIfFor(r.reserve) : null;
  const base: KaminoReserve | undefined = k?.reserves.get(w ? w.baseReserve : r.reserve);
  const ageS = Math.max(0, now - r.publishedAt);
  return {
    report: json(r),
    scenario: scenarioName(r.scenario),
    token: w?.symbol ?? base?.symbol ?? r.collateralMint.slice(0, 4),
    decimals: base?.decimals ?? 6,
    marketName: k?.marketNames.get(r.market) ?? r.market.slice(0, 4) + "…",
    deposited: !w && base ? totalDeposits(base).toString() : null,
    cap: w ? w.depositLimit.toString() : base ? base.depositLimit.toString() : null,
    ltvPct: w ? w.ltvPct : (base?.ltvPct ?? null),
    poolLabel: w ? w.pool.label : null,
    whatIf: w && { name: w.name, summary: w.summary },
    ageS,
    stale: ageS > STALE_AFTER_S,
    fixed: r.engineVersion === 0,
  };
}

export interface MarketsData {
  rows: Collateral[];
  readAt: number;
  devnetError: string | null;
  kaminoError: string | null;
  lastPublishedAt: number | null;
}

let lastGood: MarketsData | null = null;

export async function loadMarkets(): Promise<MarketsData> {
  const now = Math.floor(Date.now() / 1000);
  let reports: OnchainReport[];
  try {
    reports = await withTimeout(fetchReports(devnetConnection()), 10_000, "devnet reports");
  } catch (e) {
    console.error("devnet read failed:", (e as Error).message);
    return { ...(lastGood ?? { rows: [], readAt: now, kaminoError: null, lastPublishedAt: null }), devnetError: "Devnet couldn't be read." };
  }
  let k: Awaited<ReturnType<typeof kaminoFor>> | null = null;
  let kaminoError: string | null = null;
  try {
    k = await kaminoFor(reports);
  } catch (e) {
    console.error("Kamino read failed:", (e as Error).message);
    kaminoError = "Kamino couldn't be read.";
  }
  const rows = reports.map((r) => collateral(r, k, now));
  const data: MarketsData = {
    rows,
    readAt: now,
    devnetError: null,
    kaminoError,
    lastPublishedAt: reports.length ? Math.max(...reports.map((r) => r.publishedAt)) : null,
  };
  if (!kaminoError) lastGood = data;
  return data;
}

export interface ReportData extends Collateral {
  path: OraclePath | null;
  pathError: string | null;
  ladder: LadderRow[] | null;
  lastPublish: string | null;
  heuristicUpper: number | null;
}

export async function loadReport(reserve: string, scenario: ScenarioName): Promise<ReportData | null> {
  const now = Math.floor(Date.now() / 1000);
  const want = scenario === "whatif" ? Scenario.WhatIf : Scenario.Live;
  const connection = devnetConnection();
  const reports = await withTimeout(fetchReports(connection), 10_000, "devnet reports");
  const r = reports.find((x) => x.reserve === reserve && x.scenario === want);
  if (!r) return null;
  let k: Awaited<ReturnType<typeof kaminoFor>> | null = null;
  try {
    k = await kaminoFor([r]);
  } catch (e) {
    console.error("Kamino read failed:", (e as Error).message);
  }
  const c = collateral(r, k, now);
  const w = want === Scenario.WhatIf ? whatIfFor(reserve) : null;
  let path: OraclePath | null = null;
  let pathError: string | null = null;
  const base = k?.reserves.get(w ? w.baseReserve : reserve);
  if (base && !w) {
    try {
      path = await withTimeout(traceOracle(mainnetRpc(), base), 15_000, "oracle trace");
    } catch (e) {
      console.error("oracle trace failed:", (e as Error).message);
      pathError = "The oracle path couldn't be traced from mainnet right now.";
    }
  }
  let lastPublish: string | null = null;
  try {
    lastPublish = await withTimeout(lastPublishSignature(connection, new PublicKey(r.address)), 10_000, "last publish");
  } catch {
    lastPublish = null;
  }
  return {
    ...c,
    path,
    pathError,
    ladder: w && c.fixed ? w.fixed.ladder : null,
    lastPublish,
    heuristicUpper: base?.oracle.heuristic.upper || null,
  };
}

export interface VaultView {
  key: "live" | "whatif";
  address: string;
  minRatioBps: string;
  maxAgeS: number;
  mint: string;
  collateral: Collateral;
}

export async function loadVaults(): Promise<VaultView[]> {
  const connection = devnetConnection();
  const now = Math.floor(Date.now() / 1000);
  const out: VaultView[] = [];
  for (const key of ["live", "whatif"] as const) {
    const addr = process.env[key === "live" ? "LIVE_VAULT" : "WHATIF_VAULT"];
    if (!addr) continue;
    const v = await withTimeout(fetchVault(connection, new PublicKey(addr)), 10_000, "vault");
    if (!v) continue;
    const r = await withTimeout(fetchReport(connection, new PublicKey(v.report)), 10_000, "report");
    if (!r) continue;
    let k: Awaited<ReturnType<typeof kaminoFor>> | null = null;
    try {
      k = await kaminoFor([r]);
    } catch {
      k = null;
    }
    out.push({ key, address: v.address, minRatioBps: v.minRatioBps.toString(), maxAgeS: v.maxAgeS, mint: v.mint, collateral: collateral(r, k, now) });
  }
  return out;
}

export const isPoolPriced = (c: Collateral) => c.report.status !== Status.NotPoolPriced;
export { DEX_LABEL };
