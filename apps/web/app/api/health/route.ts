import { NextResponse } from "next/server";
import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { Scenario } from "@brinell/engine";
import {
  coingeckoCallsThisMonth,
  devnetConnection,
  fetchReports,
  fetchVault,
  loadKeeperRuns,
  TEST_MARKET,
  testTokenBalance,
} from "@brinell/collect";
import { demoSigner, tokensOf } from "@/lib/demo-signer";
import { STALE_AFTER_S } from "@/lib/data";

export const dynamic = "force-dynamic";

const KEEPER_DUE_S = 30 * 60;
const LIVE_FRESH_S = 3600;
const COINGECKO_MONTHLY = 500_000;
const SIGNER_MIN_SOL = 2;

const settle = <T,>(p: Promise<T>) => p.then((value) => ({ value, error: null as string | null }), (e: unknown) => ({ value: null, error: (e as Error).message }));

/**
 * What an operator checks before a demo: the keeper ran within 30 minutes (and the gaps between its runs over the
 * last day), every Live report is under an hour old, Coingecko calls are well under the plan, and the demo signer
 * holds at least 2 devnet SOL. Counts and times only.
 */
export async function GET() {
  const now = Math.floor(Date.now() / 1000);
  const connection = devnetConnection();
  const signer = demoSigner();
  const [runs, reports, calls, sol, tokens] = await Promise.all([
    settle(loadKeeperRuns(200)),
    settle(fetchReports(connection)),
    settle(coingeckoCallsThisMonth()),
    settle(signer ? connection.getBalance(signer.publicKey) : Promise.reject(new Error("not configured"))),
    settle(
      (async () => {
        const v = process.env.LIVE_VAULT && (await fetchVault(connection, new PublicKey(process.env.LIVE_VAULT)));
        if (!v || !signer) throw new Error("not configured");
        return tokensOf(await testTokenBalance(connection, new PublicKey(v.mint), signer.publicKey));
      })(),
    ),
  ]);

  const day = (runs.value ?? []).filter((r) => now - r.finishedAt <= 86_400).sort((a, b) => a.finishedAt - b.finishedAt);
  const gaps = day.slice(1).map((r, i) => r.finishedAt - day[i]!.finishedAt);
  const last = runs.value?.[0] ?? null;
  // The test market's forced reports and the replay (history, published once) aren't refreshed on the schedule.
  const listed = (reports.value ?? []).filter((r) => r.market !== TEST_MARKET.toBase58() && r.scenario !== Scenario.Replay);
  const live = listed.filter((r) => r.scenario === Scenario.Live);
  const oldest = (xs: typeof listed) => (xs.length ? Math.max(...xs.map((r) => now - r.publishedAt)) : null);

  const keeper = {
    lastRun: last,
    sinceLastRunS: last ? now - last.finishedAt : null,
    ok: last != null && now - last.finishedAt <= KEEPER_DUE_S,
    runsLast24h: day.length,
    longestGapLast24hS: gaps.length ? Math.max(...gaps) : null,
    error: runs.error ? "The keeper status couldn't be read." : null,
  };
  const reportsOut = {
    total: listed.length,
    live: live.length,
    liveOverAnHour: live.filter((r) => now - r.publishedAt > LIVE_FRESH_S).length,
    stale: listed.filter((r) => now - r.publishedAt > STALE_AFTER_S).length,
    oldestLiveAgeS: oldest(live),
    ok: reports.error == null && live.every((r) => now - r.publishedAt <= LIVE_FRESH_S),
    error: reports.error ? "Devnet couldn't be read." : null,
  };
  const coingecko = {
    callsThisMonth: calls.value,
    monthlyLimit: COINGECKO_MONTHLY,
    ok: calls.value != null && calls.value < COINGECKO_MONTHLY * 0.6,
  };
  const demo = {
    sol: sol.value == null ? null : sol.value / LAMPORTS_PER_SOL,
    testTokens: tokens.value,
    ok: sol.value != null && sol.value / LAMPORTS_PER_SOL >= SIGNER_MIN_SOL,
  };
  return NextResponse.json({ checkedAt: now, ok: keeper.ok && reportsOut.ok && coingecko.ok && demo.ok, keeper, reports: reportsOut, coingecko, demoSigner: demo });
}
