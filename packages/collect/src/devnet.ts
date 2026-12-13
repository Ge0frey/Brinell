// The devnet side: Brinell's report program and the sample vault. Server-side only (keypairs, keyed RPC).
import { createHash } from "node:crypto";
import * as anchorModule from "@anchor-lang/core";
import { Connection, Keypair, PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { createMint, getAccount, getAssociatedTokenAddressSync, getOrCreateAssociatedTokenAccount, mintTo } from "@solana/spl-token";
import { OracleKind, Scenario, Status, U64_MAX, type ReportFigures } from "@brinell/engine";
import { brinellIdl, type Brinell } from "./idl/brinell.ts";
import { vaultIdl, type BrinellVault } from "./idl/brinell_vault.ts";
import { errorNumber, TEST_TOKEN_DECIMALS } from "./vault-ix.ts";

// Under Node's ESM loader this package resolves to its CommonJS build, whose BN and Wallet sit on the default
// export only; bundlers load its ESM build, which names them. Take whichever object carries them.
const anchor = ((anchorModule as { default?: typeof anchorModule }).default ?? anchorModule) as typeof anchorModule;
const { AnchorProvider, BN, Program, Wallet } = anchor;
type AnchorProvider = anchorModule.AnchorProvider;

export const BRINELL_PROGRAM_ID = new PublicKey(brinellIdl.address);
export const VAULT_PROGRAM_ID = new PublicKey(vaultIdl.address);
export const PUBLIC_DEVNET_URL = "https://api.devnet.solana.com";

export function devnetConnection(url = process.env.DEVNET_RPC_URL || PUBLIC_DEVNET_URL): Connection {
  return new Connection(url, "confirmed");
}

/** A keypair from an env var holding the JSON array `solana-keygen` writes. */
export function keypairFromEnv(name: string): Keypair {
  const raw = process.env[name];
  if (!raw) throw new Error(`${name} is not set`);
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw) as number[]));
}

function provider(connection: Connection, signer?: Keypair): AnchorProvider {
  return new AnchorProvider(connection, new Wallet(signer ?? Keypair.generate()), { commitment: "confirmed" });
}

export const brinellProgram = (connection: Connection, signer?: Keypair) => new Program<Brinell>(brinellIdl, provider(connection, signer));
export const vaultProgram = (connection: Connection, signer?: Keypair) => new Program<BrinellVault>(vaultIdl, provider(connection, signer));

export const configPda = () => PublicKey.findProgramAddressSync([Buffer.from("config")], BRINELL_PROGRAM_ID)[0];
export const reportPda = (market: PublicKey, reserve: PublicKey, scenario: Scenario) =>
  PublicKey.findProgramAddressSync([Buffer.from("report"), market.toBuffer(), reserve.toBuffer(), Buffer.from([scenario])], BRINELL_PROGRAM_ID)[0];
export const vaultPda = (report: PublicKey) => PublicKey.findProgramAddressSync([Buffer.from("vault"), report.toBuffer()], VAULT_PROGRAM_ID)[0];
export const vaultTokensPda = (vault: PublicKey) => PublicKey.findProgramAddressSync([Buffer.from("vault_tokens"), vault.toBuffer()], VAULT_PROGRAM_ID)[0];

/** A What-if report's reserve: a pseudo-address from the scenario's name, so it never collides with a real reserve. */
export function whatIfReserve(name: string): PublicKey {
  return new PublicKey(createHash("sha256").update(`brinell what-if:${name}`).digest());
}

const SCENARIOS = ["live", "whatIf", "replay"] as const;
const STATUSES = ["safe", "unsafe", "underReview", "notPoolPriced"] as const;
const enumIndex = <T extends string>(names: readonly T[], value: object): number => names.indexOf(Object.keys(value)[0] as T);
const enumArg = <T extends string>(names: readonly T[], index: number) => ({ [names[index] as T]: {} }) as never;
const big = (x: { toString(): string }) => BigInt(x.toString());

export interface OnchainReport {
  address: string;
  market: string;
  reserve: string;
  collateralMint: string;
  scenario: Scenario;
  status: Status;
  oracleKind: OracleKind;
  worstMoveBps: number;
  costUsdMicro: bigint;
  gainUsdMicro: bigint;
  marginUsdMicro: bigint;
  ratioBps: bigint;
  safeCap: bigint;
  currentCap: bigint;
  slot: bigint;
  publishedAt: number;
  inputsHash: string;
  keeper: string;
  engineVersion: number;
}

type RawReport = Awaited<ReturnType<ReturnType<typeof brinellProgram>["account"]["safetyReport"]["fetch"]>>;

function decodeReport(address: PublicKey, a: RawReport): OnchainReport {
  return {
    address: address.toBase58(),
    market: a.market.toBase58(),
    reserve: a.reserve.toBase58(),
    collateralMint: a.collateralMint.toBase58(),
    scenario: enumIndex(SCENARIOS, a.scenario) as Scenario,
    status: enumIndex(STATUSES, a.status) as Status,
    oracleKind: a.oracleKind as OracleKind,
    worstMoveBps: a.worstMoveBps,
    costUsdMicro: big(a.costUsdMicro),
    gainUsdMicro: big(a.gainUsdMicro),
    marginUsdMicro: big(a.marginUsdMicro),
    ratioBps: big(a.ratioBps),
    safeCap: big(a.safeCap),
    currentCap: big(a.currentCap),
    slot: big(a.slot),
    publishedAt: Number(a.publishedAt.toString()),
    inputsHash: Buffer.from(a.inputsHash).toString("hex"),
    keeper: a.keeper.toBase58(),
    engineVersion: a.engineVersion,
  };
}

export async function fetchReports(connection: Connection): Promise<OnchainReport[]> {
  const all = await brinellProgram(connection).account.safetyReport.all();
  return all.map((r) => decodeReport(r.publicKey, r.account));
}

export async function fetchReport(connection: Connection, address: PublicKey): Promise<OnchainReport | null> {
  const a = await brinellProgram(connection).account.safetyReport.fetchNullable(address);
  return a ? decodeReport(address, a) : null;
}

export async function fetchConfig(connection: Connection) {
  const c = await brinellProgram(connection).account.config.fetchNullable(configPda());
  return c ? { admin: c.admin.toBase58(), keeper: c.keeper.toBase58(), version: c.version } : null;
}

export interface OnchainVault {
  address: string;
  admin: string;
  report: string;
  expectedReserve: string;
  minRatioBps: bigint;
  maxAgeS: number;
  mint: string;
  tokenAccount: string;
  totalDeposited: bigint;
}

export async function fetchVault(connection: Connection, address: PublicKey): Promise<OnchainVault | null> {
  const v = await vaultProgram(connection).account.vault.fetchNullable(address);
  if (!v) return null;
  return {
    address: address.toBase58(),
    admin: v.admin.toBase58(),
    report: v.report.toBase58(),
    expectedReserve: v.expectedReserve.toBase58(),
    minRatioBps: big(v.minRatioBps),
    maxAgeS: Number(v.maxAgeS.toString()),
    mint: v.mint.toBase58(),
    tokenAccount: v.tokenAccount.toBase58(),
    totalDeposited: big(v.totalDeposited),
  };
}

export async function initializeConfig(connection: Connection, admin: Keypair, keeper: PublicKey): Promise<string> {
  return brinellProgram(connection, admin).methods.initialize(keeper).accounts({ admin: admin.publicKey }).rpc();
}

export interface PublishArgs {
  market: PublicKey;
  reserve: PublicKey;
  scenario: Scenario;
  collateralMint: PublicKey;
  figures: ReportFigures;
  inputsHash: Uint8Array;
}

export async function publishReport(connection: Connection, keeper: Keypair, a: PublishArgs): Promise<{ signature: string; report: PublicKey }> {
  const report = reportPda(a.market, a.reserve, a.scenario);
  const f = a.figures;
  const signature = await brinellProgram(connection, keeper)
    .methods.publishReport(a.market, a.reserve, enumArg(SCENARIOS, a.scenario), {
      collateralMint: a.collateralMint,
      status: enumArg(STATUSES, f.status),
      oracleKind: f.oracleKind,
      worstMoveBps: f.worstMoveBps,
      costUsdMicro: new BN(f.costUsdMicro.toString()),
      gainUsdMicro: new BN(f.gainUsdMicro.toString()),
      marginUsdMicro: new BN(f.marginUsdMicro.toString()),
      ratioBps: new BN(f.ratioBps.toString()),
      safeCap: new BN(f.safeCap.toString()),
      currentCap: new BN(f.currentCap.toString()),
      slot: new BN(f.slot.toString()),
      inputsHash: Array.from(a.inputsHash),
      engineVersion: f.engineVersion,
    })
    .accountsPartial({ config: configPda(), report, keeper: keeper.publicKey })
    .rpc();
  return { signature, report };
}

export async function initializeVault(
  connection: Connection,
  admin: Keypair,
  a: { report: PublicKey; expectedReserve: PublicKey; minRatioBps: bigint; maxAgeS: number; mint: PublicKey },
): Promise<{ signature: string; vault: PublicKey }> {
  const vault = vaultPda(a.report);
  const signature = await vaultProgram(connection, admin)
    .methods.initializeVault(a.expectedReserve, new BN(a.minRatioBps.toString()), new BN(a.maxAgeS))
    .accountsPartial({ vault, report: a.report, mint: a.mint, vaultTokens: vaultTokensPda(vault), admin: admin.publicKey })
    .rpc();
  return { signature, vault };
}

/** The vault's deposit instruction: the vault asks brinell's `assert_safe` first, and only then moves the tokens. */
export async function depositInstruction(
  connection: Connection,
  v: OnchainVault,
  user: PublicKey,
  userTokens: PublicKey,
  amount: bigint,
): Promise<TransactionInstruction> {
  return vaultProgram(connection)
    .methods.deposit(new BN(amount.toString()))
    .accountsPartial({
      vault: new PublicKey(v.address),
      report: new PublicKey(v.report),
      config: configPda(),
      brinellProgram: BRINELL_PROGRAM_ID,
      user,
      userTokens,
      vaultTokens: new PublicKey(v.tokenAccount),
    })
    .instruction();
}

export { TEST_TOKEN_DECIMALS };

export async function createTestMint(connection: Connection, payer: Keypair, mintAuthority: PublicKey): Promise<PublicKey> {
  return createMint(connection, payer, mintAuthority, null, TEST_TOKEN_DECIMALS);
}

/** Mints whole test tokens to the owner's associated account, creating it if needed. */
export async function mintTestTokens(connection: Connection, authority: Keypair, mint: PublicKey, owner: PublicKey, tokens: number): Promise<string> {
  const account = await getOrCreateAssociatedTokenAccount(connection, authority, mint, owner);
  return mintTo(connection, authority, mint, account.address, authority, BigInt(tokens) * 10n ** BigInt(TEST_TOKEN_DECIMALS));
}

export const testTokenAccount = (mint: PublicKey, owner: PublicKey) => getAssociatedTokenAddressSync(mint, owner);

/** The owner's test-token balance in base units; 0 when the account doesn't exist yet. */
export async function testTokenBalance(connection: Connection, mint: PublicKey, owner: PublicKey): Promise<bigint> {
  try {
    return (await getAccount(connection, testTokenAccount(mint, owner))).amount;
  } catch {
    return 0n;
  }
}

export interface DepositResult {
  signature: string;
  /** confirmed: landed (accepted or refused); pending: sent, not confirmed within the wait. */
  state: "accepted" | "refused" | "pending";
  errorCode: number | null;
}

/**
 * Signs and sends one deposit without preflight, so a refusal by the guard is recorded on devnet,
 * then waits up to `waitMs` for confirmation.
 */
export async function sendDeposit(connection: Connection, signer: Keypair, v: OnchainVault, amount: bigint, waitMs = 25_000): Promise<DepositResult> {
  const userTokens = testTokenAccount(new PublicKey(v.mint), signer.publicKey);
  const ix = await depositInstruction(connection, v, signer.publicKey, userTokens, amount);
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: signer.publicKey, blockhash, lastValidBlockHeight }).add(ix);
  tx.sign(signer);
  return sendAndWatch(connection, tx.serialize(), waitMs);
}

type SendConnection = Pick<Connection, "sendRawTransaction" | "getSignatureStatuses" | "getTransaction">;

/**
 * Sends a signed transaction and watches it until it is confirmed or `waitMs` passes. Devnet nodes sometimes drop a
 * transaction, so the same signed bytes go out again every `resendMs`: one signature, so it lands at most once.
 */
export async function sendAndWatch(connection: SendConnection, raw: Buffer | Uint8Array, waitMs = 25_000, resendMs = 2_000, pollMs = 1_000): Promise<DepositResult> {
  const signature = await connection.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 3 });
  const deadline = Date.now() + waitMs;
  let resendAt = Date.now() + resendMs;
  while (Date.now() < deadline) {
    const { value } = await connection.getSignatureStatuses([signature]);
    const st = value[0];
    if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) {
      if (!st.err) return { signature, state: "accepted", errorCode: null };
      const t = await connection.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
      return { signature, state: "refused", errorCode: errorNumber(t?.meta?.logMessages) };
    }
    if (!st && Date.now() >= resendAt) {
      resendAt = Date.now() + resendMs;
      await connection.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => {});
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
  return { signature, state: "pending", errorCode: null };
}

export { GUARD_ERRORS, errorNumber } from "./vault-ix.ts";

export { U64_MAX };

/**
 * The last transaction that published to a report. A report account also appears, read-only, in every deposit
 * the guard checks, so the publish is found by its instruction log rather than taken as the latest signature.
 */
export async function lastPublishSignature(connection: Connection, report: PublicKey, scan = 40): Promise<string | null> {
  const sigs = (await connection.getSignaturesForAddress(report, { limit: scan })).filter((s) => !s.err).map((s) => s.signature);
  for (let i = 0; i < sigs.length; i += 10) {
    const batch = sigs.slice(i, i + 10);
    const txs = await connection.getTransactions(batch, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    const hit = txs.findIndex((t) => t?.meta?.logMessages?.some((l) => l === "Program log: Instruction: PublishReport"));
    if (hit >= 0) return batch[hit]!;
  }
  return null;
}
