import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { devnetConnection, fetchVault, testTokenBalance } from "@brinell/collect";
import { demoSigner, depositsLeft, tokensOf, visitorId } from "@/lib/demo-signer";

export const dynamic = "force-dynamic";

/** The demo signer's address, its test-token balance and the visitor's deposits left this hour. */
export async function GET() {
  const signer = demoSigner();
  const vaultAddr = process.env.LIVE_VAULT;
  if (!signer || !vaultAddr) return NextResponse.json({ error: "The demo signer isn't configured on this server." }, { status: 503 });
  const visitor = await visitorId();
  try {
    const connection = devnetConnection();
    const vault = await fetchVault(connection, new PublicKey(vaultAddr));
    if (!vault) return NextResponse.json({ error: "The vault account isn't on devnet." }, { status: 404 });
    const balance = await testTokenBalance(connection, new PublicKey(vault.mint), signer.publicKey);
    return NextResponse.json({ address: signer.publicKey.toBase58(), tokens: tokensOf(balance), left: await depositsLeft(visitor) });
  } catch (e) {
    console.error("demo signer read failed:", (e as Error).message);
    return NextResponse.json({ error: "Devnet isn't responding." }, { status: 502 });
  }
}
