// One-time devnet setup: the Config naming the keeper, the vaults' test token, the first two reports
// (fixed figures, engine version 0) and the two vaults guarding them. Safe to rerun: existing accounts are kept.
//
//   pnpm --filter @brinell/keeper run setup-devnet --admin ~/.config/solana/brinell-admin.json
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { Keypair, PublicKey } from "@solana/web3.js";
import { Scenario } from "@brinell/engine";
import {
  configPda,
  createTestMint,
  devnetConnection,
  fetchConfig,
  fetchReport,
  fetchVault,
  initializeConfig,
  initializeVault,
  keypairFromEnv,
  mainnetRpc,
  mintTestTokens,
  publishReport,
  reportPda,
  vaultPda,
} from "@brinell/collect";
import { PST, liveFigures, whatIfFigures, whatIfPst, WHAT_IF_NAME } from "./fixed-reports.ts";

const MIN_RATIO_BPS = 15_000n; // 1.50×
const MAX_AGE_S = 6 * 3600;

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const adminPath = (arg("--admin") ?? "~/.config/solana/brinell-admin.json").replace(/^~/, homedir());
const admin = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(adminPath, "utf8")) as number[]));
const keeper = keypairFromEnv("KEEPER_KEYPAIR");
const demoSigner = keypairFromEnv("DEMO_SIGNER_KEYPAIR");
const connection = devnetConnection();
const explorer = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;

console.log(`admin ${admin.publicKey.toBase58()} · keeper ${keeper.publicKey.toBase58()} · demo signer ${demoSigner.publicKey.toBase58()}`);

// 1. Config
const config = await fetchConfig(connection);
if (!config) {
  console.log(`initialize: ${explorer(await initializeConfig(connection, admin, keeper.publicKey))}`);
} else if (config.keeper !== keeper.publicKey.toBase58()) {
  throw new Error(`Config ${configPda().toBase58()} names keeper ${config.keeper}, not KEEPER_KEYPAIR's ${keeper.publicKey.toBase58()}`);
} else {
  console.log(`config ${configPda().toBase58()} exists, keeper matches`);
}

// 2. The two reports, at the current mainnet slot
const slot = BigInt(await mainnetRpc().getSlot().send());
const whatIf = whatIfPst();
const reports = [
  { label: "Live", market: PST.market, reserve: PST.reserve, scenario: Scenario.Live, figures: liveFigures(slot) },
  { label: "What-if", market: whatIf.market, reserve: whatIf.reserve, scenario: Scenario.WhatIf, figures: whatIfFigures(slot) },
];
for (const r of reports) {
  const address = reportPda(r.market, r.reserve, r.scenario);
  const existing = await fetchReport(connection, address);
  if (existing && existing.engineVersion > 0) {
    console.log(`${r.label} report ${address.toBase58()} carries computed figures; not overwritten`);
    continue;
  }
  const { signature } = await publishReport(connection, keeper, {
    market: r.market,
    reserve: r.reserve,
    scenario: r.scenario,
    collateralMint: PST.mint,
    figures: r.figures,
    inputsHash: new Uint8Array(32),
  });
  console.log(`${r.label} report ${address.toBase58()} published at mainnet slot ${slot}: ${explorer(signature)}`);
}
console.log(`What-if reserve ${whatIf.reserve.toBase58()} = sha256("brinell what-if:${WHAT_IF_NAME}")`);

// 3. The vaults and their test token
const liveReport = reportPda(PST.market, PST.reserve, Scenario.Live);
const whatIfReport = reportPda(whatIf.market, whatIf.reserve, Scenario.WhatIf);
const existingLive = await fetchVault(connection, vaultPda(liveReport));
const existingWhatIf = await fetchVault(connection, vaultPda(whatIfReport));
let mint = existingLive ? new PublicKey(existingLive.mint) : existingWhatIf ? new PublicKey(existingWhatIf.mint) : null;
if (!mint) {
  mint = await createTestMint(connection, admin, demoSigner.publicKey);
  console.log(`test token mint ${mint.toBase58()} (authority: demo signer)`);
}
for (const [label, report, expectedReserve, existing] of [
  ["LIVE_VAULT", liveReport, PST.reserve, existingLive],
  ["WHATIF_VAULT", whatIfReport, whatIf.reserve, existingWhatIf],
] as const) {
  if (existing) {
    console.log(`${label}=${existing.address}`);
    continue;
  }
  const { signature, vault } = await initializeVault(connection, admin, { report, expectedReserve, minRatioBps: MIN_RATIO_BPS, maxAgeS: MAX_AGE_S, mint });
  console.log(`${label}=${vault.toBase58()} · ${explorer(signature)}`);
}

// 4. Test tokens for the demo signer's deposits
console.log(`minted 100 test tokens to the demo signer: ${explorer(await mintTestTokens(connection, demoSigner, mint, demoSigner.publicKey, 100))}`);
