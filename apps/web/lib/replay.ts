// SC4's data: the Solend USDH fixture, the engine's verdict on it (the same maths as a live reserve), the replay report
// the operator published to devnet, and USDH's hourly price around the attack from Coingecko.
import { PublicKey } from "@solana/web3.js";
import {
  SOLEND_USDH,
  coinHourlyOhlc,
  devnetConnection,
  fetchReport,
  replayInputs,
  replayReportAddress as sharedReplayReportAddress,
  replayStart,
  type CgCandle,
} from "@brinell/collect";
import { Status, computeReport, hashHex, inputsHash, stableSwapSpotPrice, type Computed } from "@brinell/engine";
import { benchData, type BenchData } from "./bench";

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

/** The attack bench on the rebuilt pool; null if it can't be drawn (the page shows without it). */
export function replayBench(): BenchData | null {
  try {
    return benchData("replay:solend-usdh", replayInputs(), replayVerdict());
  } catch (e) {
    console.error("replay bench failed:", (e as Error).message);
    return null;
  }
}

export const replayReportAddress = () => sharedReplayReportAddress(FIXTURE);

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

/** One step of the attack as it played out: every value read from the fixture's cited transactions. */
export interface TapeStep {
  /** ISO time, UTC, of the transaction or round; null for what was documented afterwards. */
  t: string | null;
  kind: "start" | "push" | "unwind" | "feed" | "borrow" | "debt";
  title: string;
  detail: string;
  /** The transaction it comes from, on mainnet; a source link for the bad debt. */
  sig: string | null;
  href: string | null;
  /** The Saber pool's balances after this step, in whole tokens. */
  usdh: number;
  usdc: number;
  /** USDH's price in USDC on Saber after this step (StableSwap maths at amp and balances); null when it can't be computed. */
  saber: number | null;
  /** The feed's last round: what Solend read. */
  feed: number;
  /** Every borrow so far, in order. */
  borrowed: { symbol: string; amount: number; market: string }[];
}

let tape: TapeStep[] | null = null;

/** The attack step by step: the swaps rebuilt from their amounts, checked against the balances the fixture records. */
export function replayTape(): TapeStep[] {
  if (tape) return tape;
  const f = FIXTURE;
  const p = f.pool;
  const scale = 10 ** p.decimalsA;
  const amp = BigInt(p.amp);
  const saber = (usdh: bigint, usdc: bigint): number | null => {
    try {
      // USDH's price in USDC: what one more USDH out costs in USDC in.
      const v = stableSwapSpotPrice({ amp, reserveIn: usdc, reserveOut: usdh, feeNumerator: 0n, feeDenominator: 1n });
      return Number.isFinite(v) && v > 0 ? v : null;
    } catch {
      return null;
    }
  };
  const [before, afterPush, afterUnwind] = p.moments;
  let usdh = BigInt(before!.usdh);
  let usdc = BigInt(before!.usdc);
  let feed = f.feed.before.price;
  const borrowed: TapeStep["borrowed"] = [];
  const steps: TapeStep[] = [];
  const add = (s: Omit<TapeStep, "usdh" | "usdc" | "saber" | "feed" | "borrowed">) =>
    steps.push({ ...s, usdh: Number(usdh) / scale, usdc: Number(usdc) / scale, saber: saber(usdh, usdc), feed, borrowed: [...borrowed] });
  const units = (raw: string, d = 6) => Number(raw) / 10 ** d;
  const n = (v: number) => Math.round(v).toLocaleString("en-US");

  add({ t: f.feed.before.time, kind: "start", title: "Before the push", detail: `The feed reads ${f.feed.before.price.toFixed(4)} USD for USDH. Saber holds ${n(units(before!.usdh))} USDH and ${n(units(before!.usdc))} USDC.`, sig: f.feed.before.signature, href: null });
  const pushes = p.swaps.filter((s) => s.in === "USDC");
  const unwinds = p.swaps.filter((s) => s.in === "USDH");
  pushes.forEach((s, i) => {
    usdc += BigInt(s.amountIn);
    usdh -= BigInt(s.amountOut);
    add({ t: before!.time, kind: "push", title: `Push, swap ${i + 1} of ${pushes.length}`, detail: `${n(units(s.amountIn))} USDC in, ${n(units(s.amountOut))} USDH out`, sig: s.signature, href: null });
  });
  // The swaps' amounts rebuild the recorded balances: the fee stays in the pool.
  if (Math.abs(Number(usdh - BigInt(afterPush!.usdh))) > 1e6 || Math.abs(Number(usdc - BigInt(afterPush!.usdc))) > 1e6) throw new Error("push swaps don't rebuild the recorded balances");
  unwinds.forEach((s, i) => {
    usdh += BigInt(s.amountIn);
    usdc -= BigInt(s.amountOut);
    add({ t: afterUnwind!.time, kind: "unwind", title: `Unwind, swap ${i + 1} of ${unwinds.length}`, detail: `${n(units(s.amountIn))} USDH in, ${n(units(s.amountOut))} USDC out`, sig: s.signature, href: null });
  });
  if (Math.abs(Number(usdh - BigInt(afterUnwind!.usdh))) > 1e6 || Math.abs(Number(usdc - BigInt(afterUnwind!.usdc))) > 1e6) throw new Error("unwind swaps don't rebuild the recorded balances");
  feed = f.feed.wave0216.price;
  add({ t: f.feed.wave0216.time, kind: "feed", title: "The feed updates", detail: `Switchboard's round lands at ${f.feed.wave0216.price.toFixed(4)} USD for USDH, two seconds after the unwind. Solend reads it.`, sig: f.feed.wave0216.signature, href: null });
  for (const w of f.wave) {
    const market = w.market === f.reserve.market ? f.reserve.marketName : `Solend pool ${w.market.slice(0, 4)}…`;
    borrowed.push({ symbol: w.symbol, amount: units(w.amount, w.decimals), market });
    add({ t: w.time, kind: "borrow", title: `Borrow: ${units(w.amount, w.decimals).toLocaleString("en-US", { maximumFractionDigits: 2 })} ${w.symbol}`, detail: `against USDH at ${f.feed.wave0216.price.toFixed(2)} USD, in ${market}`, sig: w.signature, href: null });
  }
  feed = f.feed.wave0253.price;
  add({ t: f.feed.wave0253.time, kind: "feed", title: "A second round", detail: `The feed reads ${f.feed.wave0253.price.toFixed(4)} USD, ahead of a second borrow wave.`, sig: f.feed.wave0253.signature, href: null });
  const src = f.sources[f.incident.badDebtSource]!;
  add({ t: null, kind: "debt", title: `${n(f.incident.badDebtUsd)} USD of bad debt`, detail: `Documented after the attack: ${src.title}.`, sig: null, href: src.url });
  tape = steps;
  return steps;
}
