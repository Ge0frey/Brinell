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
  loadInputs,
  loadKeeperRun,
  TEST_MARKET,
  mainnetRpc,
  totalDeposits,
  traceOracle,
  whatIfFor,
  type KaminoReserve,
  type KeeperRun,
  type OnchainReport,
  type OraclePath,
  type StoredInputs,
} from "@brinell/collect";
import { Scenario, Status, computeReport, type Computed } from "@brinell/engine";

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

export const withTimeout = <T,>(p: Promise<T>, ms: number, what: string) =>
  Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${what} timed out after ${ms} ms`)), ms))]);

/**
 * Reports in the test market come from forced keeper runs that exercise the Under review path on devnet. They are
 * never listed; a local server shows them with BRINELL_SHOW_TEST_REPORTS=1. The replay is history with its own
 * screen, so it isn't listed among the markets either.
 */
export const listed = (r: OnchainReport) =>
  r.scenario !== Scenario.Replay && (r.market !== TEST_MARKET.toBase58() || process.env.BRINELL_SHOW_TEST_REPORTS === "1");
export const isTestMarket = (market: string) => market === TEST_MARKET.toBase58();

const DEX_LABEL: Record<string, string> = { orca: "Orca Whirlpool", raydium: "Raydium CLMM", meteora: "Meteora DLMM" };

/** Each screen's whole wait: after it, a screen shows what it has read, with Retry, rather than keep loading. */
const SC1_BUDGET_MS = 10_000;
const SC2_BUDGET_MS = 15_000;
const left = (deadline: number) => Math.max(0, deadline - Date.now());

/** The reports' Kamino reserves and market names, read within `ms` for both reads together. */
function kaminoFor(reports: OnchainReport[], ms = 10_000) {
  return withTimeout(readKamino(reports), ms, "Kamino read");
}

async function readKamino(reports: OnchainReport[]) {
  const reserveAddrs = new Set<string>();
  for (const r of reports) reserveAddrs.add(r.scenario === Scenario.WhatIf ? (whatIfFor(r.reserve)?.baseReserve ?? "") : r.reserve);
  reserveAddrs.delete("");
  const rpc = mainnetRpc();
  const reserves = await fetchReserves(rpc, [...reserveAddrs]);
  const markets = await fetchMarkets(rpc, [...new Set(reserves.map((r) => r.market.toString()))]);
  return {
    reserves: new Map(reserves.map((r) => [r.address.toString(), r])),
    marketNames: new Map(markets.map((m) => [m.address.toString(), m.name])),
  };
}

function collateral(r: OnchainReport, k: Awaited<ReturnType<typeof readKamino>> | null, now: number): Collateral {
  const w = r.scenario === Scenario.WhatIf ? whatIfFor(r.reserve) : null;
  const base: KaminoReserve | undefined = k?.reserves.get(w ? w.baseReserve : r.reserve);
  const ageS = Math.max(0, now - r.publishedAt);
  return {
    report: json(r),
    scenario: scenarioName(r.scenario),
    token: w?.symbol ?? base?.symbol ?? r.collateralMint.slice(0, 4),
    decimals: base?.decimals ?? 6,
    marketName: isTestMarket(r.market) ? "Test market, forced keeper run" : (k?.marketNames.get(r.market) ?? r.market.slice(0, 4) + "…"),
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
  /** The keeper's last run, counts only; null when it hasn't run or the store can't be read. */
  keeperRun: KeeperRun | null;
}

let lastGood: MarketsData | null = null;

export async function loadMarkets(): Promise<MarketsData> {
  const now = Math.floor(Date.now() / 1000);
  const deadline = Date.now() + SC1_BUDGET_MS;
  // The keeper's run record lives in the input store, not on devnet: read alongside, and shown even when devnet isn't.
  const keeperRunP = withTimeout(loadKeeperRun(), 5_000, "keeper status").catch(() => null);
  let reports: OnchainReport[];
  try {
    reports = (await withTimeout(fetchReports(devnetConnection()), SC1_BUDGET_MS, "devnet reports")).filter(listed);
  } catch (e) {
    console.error("devnet read failed:", (e as Error).message);
    const keeperRun = await keeperRunP;
    const base = lastGood ?? { rows: [], readAt: now, kaminoError: null, lastPublishedAt: null, keeperRun: null };
    return { ...base, keeperRun: keeperRun ?? base.keeperRun, devnetError: "Devnet couldn't be read." };
  }
  let k: Awaited<ReturnType<typeof readKamino>> | null = null;
  let kaminoError: string | null = null;
  try {
    k = await kaminoFor(reports, left(deadline));
  } catch (e) {
    console.error("Kamino read failed:", (e as Error).message);
    kaminoError = "Kamino couldn't be read.";
  }
  const rows = reports.map((r) => collateral(r, k, now));
  const keeperRun = await keeperRunP;
  const data: MarketsData = {
    rows,
    readAt: now,
    devnetError: null,
    kaminoError,
    lastPublishedAt: reports.length ? Math.max(...reports.map((r) => r.publishedAt)) : null,
    keeperRun,
  };
  if (!kaminoError) lastGood = data;
  return data;
}

export interface ReportData extends Collateral {
  path: OraclePath | null;
  pathError: string | null;
  lastPublish: string | null;
  /** The inputs behind the onchain hash, from the input store; null when they expired or the store is down. */
  stored: StoredInputs | null;
  /** Why there are no stored inputs, in a sentence; null when there are. */
  inputsNote: string | null;
  /** Where the inputs stand: stored, expired after 24 hours, the store unreadable, or none (fixed figures). */
  inputsState: "stored" | "expired" | "store" | "none";
  /** The engine re-run on the stored inputs: the ladder, the grid and the worst move. */
  computed: Computed | null;
  /** Whether the re-run gives the onchain figures. */
  match: boolean | null;
}

/** Re-running the engine on the same inputs gives the same answer, so keep it per hash. */
const computedCache = new Map<string, Computed>();

async function storedFor(r: OnchainReport, ms = 8_000): Promise<Pick<ReportData, "stored" | "inputsNote" | "inputsState" | "computed" | "match">> {
  if (/^0+$/.test(r.inputsHash) || r.engineVersion === 0) return { stored: null, inputsNote: null, inputsState: "none", computed: null, match: null };
  let stored: StoredInputs | null;
  try {
    stored = await withTimeout(loadInputs(r.inputsHash), Math.min(8_000, ms), "input store");
  } catch (e) {
    console.error("input store read failed:", (e as Error).message);
    return { stored: null, inputsNote: "The input store couldn't be read, so the ladder and inputs behind these figures can't be shown.", inputsState: "store", computed: null, match: null };
  }
  if (!stored) return { stored: null, inputsNote: "The inputs behind these figures have expired: Brinell keeps them 24 hours.", inputsState: "expired", computed: null, match: null };
  let computed = computedCache.get(r.inputsHash);
  if (!computed) {
    computed = computeReport(stored.inputs, r.slot);
    computedCache.set(r.inputsHash, computed);
    if (computedCache.size > 50) computedCache.delete(computedCache.keys().next().value!);
  }
  const f = computed.figures;
  const withheld = r.status === Status.UnderReview;
  const match =
    withheld ||
    (f.status === r.status && f.worstMoveBps === r.worstMoveBps && f.costUsdMicro === r.costUsdMicro && f.gainUsdMicro === r.gainUsdMicro &&
      f.marginUsdMicro === r.marginUsdMicro && f.ratioBps === r.ratioBps && f.safeCap === r.safeCap);
  return { stored, inputsNote: null, inputsState: "stored", computed, match };
}

export async function loadReport(reserve: string, scenario: ScenarioName): Promise<ReportData | null> {
  const now = Math.floor(Date.now() / 1000);
  const deadline = Date.now() + SC2_BUDGET_MS;
  const want = scenario === "whatif" ? Scenario.WhatIf : Scenario.Live;
  const connection = devnetConnection();
  const reports = await withTimeout(fetchReports(connection), 10_000, "devnet reports");
  const r = reports.filter(listed).find((x) => x.reserve === reserve && x.scenario === want);
  if (!r) return null;
  // The last publish and the stored inputs come from devnet and the store: read them while mainnet is read.
  const sideP = Promise.all([
    withTimeout(lastPublishSignature(connection, new PublicKey(r.address)), Math.min(10_000, left(deadline)), "last publish").catch(() => null),
    storedFor(r, left(deadline)),
  ]);
  sideP.catch(() => {}); // awaited below; this only keeps an early failure from counting as unhandled meanwhile
  let k: Awaited<ReturnType<typeof readKamino>> | null = null;
  try {
    k = await kaminoFor([r], Math.min(10_000, left(deadline)));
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
      path = await withTimeout(traceOracle(mainnetRpc(), base), left(deadline), "oracle trace");
    } catch (e) {
      console.error("oracle trace failed:", (e as Error).message);
      pathError = "The oracle path couldn't be traced from mainnet right now.";
    }
  }
  const [lastPublish, inputs] = await sideP;
  return { ...c, path, pathError, lastPublish, ...inputs };
}

export interface VaultView {
  key: "live" | "whatif";
  address: string;
  minRatioBps: string;
  maxAgeS: number;
  mint: string;
  /** The vault's token account and guarded report: what a wallet's deposit names. */
  tokenAccount: string;
  report: string;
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
    let k: Awaited<ReturnType<typeof readKamino>> | null = null;
    try {
      k = await kaminoFor([r]);
    } catch {
      k = null;
    }
    out.push({ key, address: v.address, minRatioBps: v.minRatioBps.toString(), maxAgeS: v.maxAgeS, mint: v.mint, tokenAccount: v.tokenAccount, report: v.report, collateral: collateral(r, k, now) });
  }
  return out;
}

export const isPoolPriced = (c: Collateral) => c.report.status !== Status.NotPoolPriced;
export { DEX_LABEL };

/** An untracked reserve's mint, read from Kamino, so SC2 can offer the what-if prefilled; null when it can't be read. */
export async function reserveMint(reserve: string): Promise<string | null> {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(reserve)) return null;
  try {
    const [r] = await withTimeout(fetchReserves(mainnetRpc(), [reserve]), 5_000, "reserve read");
    return r ? r.mint.toString() : null;
  } catch {
    return null;
  }
}
