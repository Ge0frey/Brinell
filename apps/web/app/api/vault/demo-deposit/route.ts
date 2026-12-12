import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { devnetConnection, fetchVault, mintTestTokens, sendDeposit, testTokenBalance } from "@brinell/collect";
import { demoSigner, depositsLeft, ONE_TOKEN, takeDeposit, tokensOf, visitorId } from "@/lib/demo-signer";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const VAULTS = { live: "LIVE_VAULT", whatif: "WHATIF_VAULT" } as const;
const REFILL_BELOW = 5n * ONE_TOKEN;
const REFILL_TOKENS = 100;

/** Deposit 1 test token into a sample vault, signed by the demo signer. Sent without preflight, so a refusal lands on devnet. */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { vault?: string };
  const key = body.vault === "live" || body.vault === "whatif" ? body.vault : null;
  if (!key) return NextResponse.json({ error: "Unknown vault." }, { status: 400 });
  const signer = demoSigner();
  const vaultAddr = process.env[VAULTS[key]];
  if (!signer || !vaultAddr) return NextResponse.json({ error: "The demo signer isn't configured on this server." }, { status: 503 });

  const visitor = await visitorId();
  if (!(await takeDeposit(visitor))) {
    return NextResponse.json({ error: "busy", left: 0 }, { status: 429 });
  }
  const connection = devnetConnection();
  try {
    const vault = await fetchVault(connection, new PublicKey(vaultAddr));
    if (!vault) return NextResponse.json({ error: "The vault account isn't on devnet." }, { status: 404 });
    const mint = new PublicKey(vault.mint);
    let balance = await testTokenBalance(connection, mint, signer.publicKey);
    if (balance < REFILL_BELOW) {
      await mintTestTokens(connection, signer, mint, signer.publicKey, REFILL_TOKENS);
      balance = await testTokenBalance(connection, mint, signer.publicKey);
    }
    const result = await sendDeposit(connection, signer, vault, ONE_TOKEN);
    const after = result.state === "accepted" ? await testTokenBalance(connection, mint, signer.publicKey) : balance;
    return NextResponse.json({ ...result, tokens: tokensOf(after), left: await depositsLeft(visitor) });
  } catch (e) {
    console.error("demo deposit failed:", (e as Error).message);
    return NextResponse.json({ error: "Devnet isn't responding. Nothing was sent.", left: await depositsLeft(visitor) }, { status: 502 });
  }
}
