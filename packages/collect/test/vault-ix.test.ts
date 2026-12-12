// F9: the browser's deposit instruction is the one Anchor builds from the vault's IDL, byte for byte.
import { describe, expect, it } from "vitest";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { configPda, depositInstruction, testTokenAccount, type OnchainVault } from "../src/devnet.ts";
import { configAddress, depositIx, errorNumber } from "../src/vault-ix.ts";

const key = () => Keypair.generate().publicKey.toBase58();
const vault: OnchainVault = {
  address: key(),
  admin: key(),
  report: key(),
  expectedReserve: key(),
  minRatioBps: 10_000n,
  maxAgeS: 21_600,
  mint: key(),
  tokenAccount: key(),
  totalDeposited: 0n,
};

describe("depositIx", () => {
  it("matches Anchor's deposit instruction: program, accounts with their flags, and data", async () => {
    const user = Keypair.generate().publicKey;
    const amount = 1_000_000n;
    const anchor = await depositInstruction(new Connection("http://127.0.0.1:1"), vault, user, testTokenAccount(new PublicKey(vault.mint), user), amount);
    const ours = depositIx(vault, user, amount);
    expect(ours.programId.toBase58()).toBe(anchor.programId.toBase58());
    const flat = (ix: typeof ours) => ix.keys.map((k) => [k.pubkey.toBase58(), k.isSigner, k.isWritable]);
    expect(flat(ours)).toEqual(flat(anchor));
    expect(Buffer.from(ours.data).toString("hex")).toBe(Buffer.from(anchor.data).toString("hex"));
  });

  it("derives the same config account as the server", () => {
    expect(configAddress().toBase58()).toBe(configPda().toBase58());
  });

  it("encodes the amount as a little-endian u64 after the discriminator", () => {
    const ix = depositIx(vault, Keypair.generate().publicKey, 0x0102030405060708n);
    expect([...ix.data.subarray(8)]).toEqual([8, 7, 6, 5, 4, 3, 2, 1]);
  });
});

describe("errorNumber", () => {
  it("reads Anchor's error number, or a custom program error in hex", () => {
    expect(errorNumber(["Program log: AnchorError … Error Code: Unsafe. Error Number: 6001. Error Message: …"])).toBe(6001);
    expect(errorNumber(["Program x failed: custom program error: 0x1770"])).toBe(6000);
    expect(errorNumber(["Program x success"])).toBeNull();
  });
});
