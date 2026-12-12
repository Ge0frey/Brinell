// Computes and publishes Brinell's reports: every active reserve of the tracked markets, and the What-if. Each run builds the inputs from
// mainnet and Coingecko, runs the engine, keeps the inputs 24 h in the input store, and publishes when the inputs
// changed or the report is over an hour old. A live reserve that computes Unsafe is published Under review with
// every figure withheld (F11).
//
//   pnpm --filter @brinell/keeper run publish
import { PublicKey } from "@solana/web3.js";
import { Scenario, Status, computeReport, hashHex, inputsHash, type ReportFigures } from "@brinell/engine";
import {
  PST_LIVE,
  WHAT_IFS,
  buildLiveInputs,
  buildWhatIfInputs,
  crossCheck,
  devnetConnection,
  fetchMarketReserves,
  fetchReport,
  keypairFromEnv,
  mainnetRpc,
  publishReport,
  reportPda,
  storeInputs,
  whatIfReserve,
  type Built,
} from "@brinell/collect";

const REPUBLISH_AFTER_S = 3600;
const connection = devnetConnection();
const keeper = keypairFromEnv("KEEPER_KEYPAIR");
const rpc = mainnetRpc();
const explorer = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
const whatIf = WHAT_IFS[0]!;

/** Public configuration: the Kamino markets whose active reserves get a Live report. */
const markets = (process.env.TRACKED_MARKETS || PST_LIVE.market).split(",").map((m) => m.trim()).filter(Boolean);

type Target = { label: string; market: string; reserve: PublicKey; scenario: Scenario; mint: string; build: () => Promise<Built> };
const targets: Target[] = [];
for (const market of markets) {
  for (const r of await fetchMarketReserves(rpc, market)) {
    if (r.status !== 0 || r.depositLimit === 0n) continue; // obsolete, hidden or closed to deposits
    targets.push({ label: `Live ${r.symbol}`, market, reserve: new PublicKey(r.address), scenario: Scenario.Live, mint: r.mint, build: () => buildLiveInputs(rpc, r.address) });
  }
}
targets.push({ label: `What-if ${whatIf.symbol}`, market: whatIf.market, reserve: whatIfReserve(whatIf.name), scenario: Scenario.WhatIf, mint: whatIf.mint, build: () => buildWhatIfInputs(rpc, whatIf) });

/** F11: a live Unsafe verdict is not published; the report says Under review and fails closed. */
const withheld = (f: ReportFigures): ReportFigures => ({ ...f, status: Status.UnderReview, worstMoveBps: 0, costUsdMicro: 0n, gainUsdMicro: 0n, marginUsdMicro: 0n, ratioBps: 0n, safeCap: 0n });

let failed = 0;
for (const t of targets) {
  try {
    const built = await t.build();
    const computed = computeReport(built.inputs, BigInt(built.inputs.reserve.slot));
    const live = t.scenario === Scenario.Live;
    const figures = live && computed.figures.status === Status.Unsafe ? withheld(computed.figures) : computed.figures;
    const hash = inputsHash(built.inputs);
    const report = reportPda(new PublicKey(t.market), t.reserve, t.scenario);
    const xcheck = built.inputs.sourcePool ? await crossCheck(built.inputs.sourcePool) : null;
    await storeInputs(report.toBase58(), { hash: hashHex(hash), inputs: built.inputs, meta: { ...built.meta, crossCheck: xcheck } });
    const existing = await fetchReport(connection, report);
    const age = existing ? Math.floor(Date.now() / 1000) - existing.publishedAt : Infinity;
    const same = existing && existing.inputsHash === hashHex(hash) && existing.engineVersion === figures.engineVersion;
    const status = Status[figures.status];
    if (same && age < REPUBLISH_AFTER_S) {
      console.log(`${t.label}: ${status}, inputs unchanged and ${Math.round(age / 60)} min old; not republished`);
      continue;
    }
    const { signature } = await publishReport(connection, keeper, {
      market: new PublicKey(t.market),
      reserve: t.reserve,
      scenario: t.scenario,
      collateralMint: new PublicKey(t.mint),
      figures,
      inputsHash: hash,
    });
    console.log(`${t.label}: ${status}, inputs ${hashHex(hash).slice(0, 12)}…, mainnet slot ${figures.slot}; ${explorer(signature)}`);
  } catch (e) {
    failed++;
    console.error(`${t.label}: skipped, ${(e as Error).message}`);
  }
}
process.exitCode = failed ? 1 : 0;
