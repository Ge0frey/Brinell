// The keeper's entry point: every active reserve of the tracked markets, and the What-if, computed and published
// (see run.ts for the rules). Its output is public when it runs on a schedule, so it prints counts only; --verbose
// adds a line per report for local runs.
//
//   pnpm --filter @brinell/keeper run publish [--verbose]
//   pnpm --filter @brinell/keeper run publish --forced-under-review [--verbose]
//
// --forced-under-review exercises the disclosure hold on devnet without touching a real reserve: the What-if's
// inputs, which compute Unsafe, are published as a Live report for a test reserve in a test market that the web
// never lists.
import { PublicKey } from "@solana/web3.js";
import { Scenario, computeReport, hashHex, inputsHash } from "@brinell/engine";
import {
  PST_LIVE,
  TEST_MARKET,
  WHAT_IFS,
  buildLiveInputs,
  buildWhatIfInputs,
  clearDisclosure,
  crossCheck,
  devnetConnection,
  fetchMarketReserves,
  fetchReport,
  keypairFromEnv,
  mainnetRpc,
  publishReport,
  recordDisclosure,
  reportPda,
  saveKeeperRun,
  storeInputs,
  testReserve,
  whatIfReserve,
} from "@brinell/collect";
import { runKeeper, summaryLine, type Deps, type Target } from "./run.ts";

const args = new Set(process.argv.slice(2));
const verbose = args.has("--verbose");
const forced = args.has("--forced-under-review");

const connection = devnetConnection();
const keeper = keypairFromEnv("KEEPER_KEYPAIR");
const rpc = mainnetRpc();
const whatIf = WHAT_IFS[0]!;

/** Public configuration: the Kamino markets whose active reserves get a Live report. */
const markets = (process.env.TRACKED_MARKETS || PST_LIVE.market).split(",").map((m) => m.trim()).filter(Boolean);

async function listTargets(): Promise<Target[]> {
  if (forced) {
    const reserve = testReserve("forced-under-review");
    return [
      {
        label: "Forced test reserve",
        market: TEST_MARKET,
        reserve,
        scenario: Scenario.Live,
        mint: new PublicKey(whatIf.mint),
        test: true,
        build: async () => {
          const b = await buildWhatIfInputs(rpc, whatIf);
          return { ...b, inputs: { ...b.inputs, scenario: "Live", market: TEST_MARKET.toBase58(), reserve: { ...b.inputs.reserve, address: reserve.toBase58() } } };
        },
      },
    ];
  }
  const targets: Target[] = [];
  for (const market of markets) {
    for (const r of await fetchMarketReserves(rpc, market)) {
      if (r.status !== 0 || r.depositLimit === 0n) continue; // obsolete, hidden or closed to deposits
      targets.push({
        label: `Live ${r.symbol}`,
        market: new PublicKey(market),
        reserve: new PublicKey(r.address),
        scenario: Scenario.Live,
        mint: new PublicKey(r.mint),
        build: () => buildLiveInputs(rpc, r.address),
      });
    }
  }
  targets.push({
    label: `What-if ${whatIf.symbol}`,
    market: new PublicKey(whatIf.market),
    reserve: whatIfReserve(whatIf.name),
    scenario: Scenario.WhatIf,
    mint: new PublicKey(whatIf.mint),
    build: () => buildWhatIfInputs(rpc, whatIf),
  });
  return targets;
}

const report = (t: Target) => reportPda(t.market, t.reserve, t.scenario);

const deps: Deps = {
  compute: (inputs) => computeReport(inputs, BigInt(inputs.reserve.slot)),
  hash: (inputs) => {
    const bytes = inputsHash(inputs);
    return { bytes, hex: hashHex(bytes) };
  },
  storeInputs: async (t, hash, built) => {
    const xcheck = built.inputs.sourcePool ? await crossCheck(built.inputs.sourcePool).catch(() => null) : null;
    await storeInputs(report(t).toBase58(), { hash, inputs: built.inputs, meta: { ...built.meta, crossCheck: xcheck } });
  },
  existing: async (t) => {
    const r = await fetchReport(connection, report(t));
    return r && { figures: r, inputsHash: r.inputsHash, engineVersion: r.engineVersion, publishedAt: r.publishedAt };
  },
  publish: async (t, figures, hash) => {
    const { signature } = await publishReport(connection, keeper, { market: t.market, reserve: t.reserve, scenario: t.scenario, collateralMint: t.mint, figures, inputsHash: hash });
    return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
  },
  recordDisclosure,
  clearDisclosure,
  now: () => Math.floor(Date.now() / 1000),
  detail: (line) => {
    if (verbose) console.log(line);
  },
};

let targets: Target[];
try {
  targets = await listTargets();
} catch (e) {
  console.error("keeper: the tracked markets couldn't be read; no report changed");
  if (verbose) console.error((e as Error).message);
  process.exit(1);
}
const run = await runKeeper(targets, deps);
console.log(summaryLine(run));
if (!forced) {
  await saveKeeperRun(run).catch(() => console.error("keeper: the run couldn't be recorded in the store"));
}
// Partial failures are counted in the run record; only a run that changed nothing it tried fails the job.
process.exitCode = run.targets > 0 && run.skipped === run.targets ? 1 : 0;
