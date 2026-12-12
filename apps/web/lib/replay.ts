// SC4's data: the Solend USDH fixture, the engine's verdict on it (the same maths as a live reserve), the replay report
// the operator published to devnet, and USDH's hourly price around the attack from Coingecko.
import { PublicKey } from "@solana/web3.js";
import {
  SOLEND_USDH,
  coinHourlyOhlc,
  devnetConnection,
  fetchReport,
  replayInputs,
  replayStart,
  reportPda,
  type CgCandle,
} from "@brinell/collect";
import { Scenario, Status, computeReport, hashHex, inputsHash, type Computed } from "@brinell/engine";

export const FIXTURE = SOLEND_USDH;
/** Coingecko's id for USDH. */
export const USDH_COIN = "usdh";
/** The chart's window: from 20:00 the evening before to 08:00 after, UTC, around both borrow waves. */
export const PATH_FROM = Date.UTC(2022, 10, 1, 20) / 1000;
export const PATH_TO = Date.UTC(2022, 10, 2, 8) / 1000;

let computed: Computed | null = null;
/** The verdict before the push, computed once: the fixture never changes. */
export function replayVerdict(): Computed {
  computed ??= computeReport(replayInputs(), BigInt(replayStart().slot));
  return computed;
}

export const replayInputsHash = () => hashHex(inputsHash(replayInputs()));

export const replayReportAddress = () =>
  reportPda(new PublicKey(FIXTURE.reserve.market), new PublicKey(FIXTURE.reserve.address), Scenario.Replay).toBase58();

export interface ReplayOnchain {
  address: string;
  status: Status;
  /** The onchain report's inputs hash equals the fixture's: the published figures are this replay's. */
  hashMatches: boolean;
  publishedAt: number;
}

let seen: { value: ReplayOnchain; at: number } | null = null;
const SEEN_FOR_MS = 10 * 60_000;

/**
 * The replay report on devnet, or null when it isn't there or devnet doesn't answer in 8 s. Only the operator
 * republishes it, so a report found is kept for ten minutes, and stands in when devnet is slow.
 */
export async function replayOnchain(): Promise<ReplayOnchain | null> {
  if (seen && Date.now() - seen.at < SEEN_FOR_MS) return seen.value;
  const address = replayReportAddress();
  try {
    const r = await Promise.race([
      fetchReport(devnetConnection(), new PublicKey(address)),
      new Promise<"timeout">((resolve) => setTimeout(() => resolve("timeout"), 8000)),
    ]);
    if (r === "timeout") return seen?.value ?? null;
    if (!r) {
      seen = null;
      return null;
    }
    const value = { address, status: r.status, hashMatches: r.inputsHash === replayInputsHash(), publishedAt: r.publishedAt };
    seen = { value, at: Date.now() };
    return value;
  } catch {
    return seen?.value ?? null;
  }
}

export interface PricePath {
  candles: CgCandle[];
  fetchedAt: number;
  fromFallback: boolean;
}

export async function replayPricePath(): Promise<PricePath> {
  const r = await coinHourlyOhlc(USDH_COIN, PATH_FROM, PATH_TO);
  return { candles: r.value, fetchedAt: r.fetchedAt, fromFallback: r.fromFallback };
}

/** The verdict as plain JSON: integers as strings, the ladder's rows as the screen shows them. */
export function verdictJson(c: Computed = replayVerdict()) {
  const f = c.figures;
  return {
    status: Status[f.status],
    worstMoveBps: f.worstMoveBps,
    costUsdMicro: f.costUsdMicro.toString(),
    gainUsdMicro: f.gainUsdMicro.toString(),
    marginUsdMicro: f.marginUsdMicro.toString(),
    ratioBps: f.ratioBps.toString(),
    safeCap: f.safeCap.toString(),
    currentCap: f.currentCap.toString(),
    slot: f.slot.toString(),
    engineVersion: f.engineVersion,
    inputsHash: replayInputsHash(),
    p0: c.p0,
    ladder: c.ladder.map((r) => ({
      push: r.label,
      note: r.worst ? "the worst move" : r.note,
      priceRead: r.move.read,
      spotCostUsd: r.move.srcUsd,
      gainUsd: r.move.gainUsd,
      netProfitUsd: r.move.profitUsd,
      pays: r.move.pays,
    })),
  };
}
