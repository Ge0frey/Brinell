import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { devnetConnection, fetchVault, mintTestTokens, testTokenBalance } from "@brinell/collect";
import { demoSigner, MINTS_PER_HOUR, mintsLeft, takeMint, TOKENS_PER_MINT, tokensOf, visitorId } from "@/lib/demo-signer";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function walletKey(value: unknown): PublicKey | null {
  if (typeof value !== "string") return null;
  try {
    const key = new PublicKey(value);
    return PublicKey.isOnCurve(key.toBytes()) ? key : null;
  } catch {
    return null;
  }
}

/**
 * Mint 10 test tokens to a wallet's associated account on devnet, creating it if needed. The demo signer is the
 * mint authority and pays; the wallet signs nothing. 3 mints an hour per visitor and per wallet, 60 for everyone.
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { wallet?: unknown };
  const owner = walletKey(body.wallet);
  if (!owner) return NextResponse.json({ error: "Not a wallet address." }, { status: 400 });
  const signer = demoSigner();
  const vaultAddr = process.env.LIVE_VAULT;
  if (!signer || !vaultAddr) return NextResponse.json({ error: "Test tokens aren't available on this server." }, { status: 503 });

  const visitor = await visitorId();
  const wallet = owner.toBase58();
  if (!(await takeMint(visitor, wallet))) {
    return NextResponse.json({ error: "limited", limit: MINTS_PER_HOUR, left: 0 }, { status: 429 });
  }
  const connection = devnetConnection();
  try {
    const vault = await fetchVault(connection, new PublicKey(vaultAddr));
    if (!vault) return NextResponse.json({ error: "The vault account isn't on devnet." }, { status: 404 });
    const mint = new PublicKey(vault.mint);
    const signature = await mintTestTokens(connection, signer, mint, owner, TOKENS_PER_MINT);
    const tokens = tokensOf(await testTokenBalance(connection, mint, owner));
    return NextResponse.json({ signature, minted: TOKENS_PER_MINT, tokens, left: await mintsLeft(visitor, wallet) });
  } catch (e) {
    console.error("test-token mint failed:", (e as Error).message);
    return NextResponse.json({ error: "Devnet isn't responding. No tokens were minted.", left: await mintsLeft(visitor, wallet) }, { status: 502 });
  }
}
