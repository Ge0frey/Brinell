// The sample vault's deposit instruction, built without Anchor or Node built-ins so a browser can build it
// for a wallet to sign (F9). The server's Anchor builder in devnet.ts produces the same bytes; a test holds them equal.
import { Buffer } from "buffer";
import { PublicKey, TransactionInstruction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { brinellIdl } from "./idl/brinell.ts";
import { vaultIdl } from "./idl/brinell_vault.ts";

export const VAULT_PROGRAM = new PublicKey(vaultIdl.address);
export const BRINELL_PROGRAM = new PublicKey(brinellIdl.address);

/** The vaults' test token: 6 decimals, minted by the demo signer. */
export const TEST_TOKEN_DECIMALS = 6;

const DEPOSIT = vaultIdl.instructions.find((i) => i.name === "deposit")!.discriminator;

/** Brinell's config account, which `assert_safe` reads for the trusted keeper. */
export const configAddress = () => PublicKey.findProgramAddressSync([new TextEncoder().encode("config")], BRINELL_PROGRAM)[0];

/** The vault fields a deposit needs, as the server reads them from devnet. */
export interface VaultAccounts {
  address: string;
  report: string;
  mint: string;
  tokenAccount: string;
}

/** Deposit `amount` base units of the vault's mint from the user's associated account. */
export function depositIx(v: VaultAccounts, user: PublicKey, amount: bigint): TransactionInstruction {
  const data = new Uint8Array(16);
  data.set(DEPOSIT, 0);
  new DataView(data.buffer).setBigUint64(8, amount, true);
  const userTokens = getAssociatedTokenAddressSync(new PublicKey(v.mint), user);
  return new TransactionInstruction({
    programId: VAULT_PROGRAM,
    keys: [
      { pubkey: new PublicKey(v.address), isSigner: false, isWritable: true },
      { pubkey: new PublicKey(v.report), isSigner: false, isWritable: false },
      { pubkey: configAddress(), isSigner: false, isWritable: false },
      { pubkey: BRINELL_PROGRAM, isSigner: false, isWritable: false },
      { pubkey: user, isSigner: true, isWritable: true },
      { pubkey: userTokens, isSigner: false, isWritable: true },
      { pubkey: new PublicKey(v.tokenAccount), isSigner: false, isWritable: true },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(data),
  });
}

/** brinell's guard errors, as a failed deposit's logs carry them. */
export const GUARD_ERRORS: Record<number, string> = {
  6000: "STALE",
  6001: "UNSAFE",
  6002: "UNTRUSTED_KEEPER",
  6003: "REPORT_MISMATCH",
};

/** The custom error number in a failed transaction's logs, if any. */
export function errorNumber(logs: readonly string[] | null | undefined): number | null {
  for (const line of logs ?? []) {
    const m = /Error Number: (\d+)/.exec(line) ?? /custom program error: 0x([0-9a-f]+)/i.exec(line);
    if (m?.[1]) return line.includes("0x") ? parseInt(m[1], 16) : Number(m[1]);
  }
  return null;
}
