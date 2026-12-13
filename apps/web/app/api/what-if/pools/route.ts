// SC3 (F13): Coingecko's Solana pools for a mint, each marked with whether Brinell can read its depth.
import { NextResponse } from "next/server";
import { looksLikeMint } from "@brinell/collect";
import { visitorId } from "@/lib/demo-signer";
import { takeLookup, whatIfError, whatIfPools } from "@/lib/what-if";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const mint = new URL(req.url).searchParams.get("mint")?.trim() ?? "";
  if (!looksLikeMint(mint)) return NextResponse.json({ error: "That isn't a token mint.", code: "not-mint" }, { status: 400 });
  if (!(await takeLookup(await visitorId()))) {
    return NextResponse.json({ error: "You've looked up many tokens this hour. Try again later.", code: "limited" }, { status: 429 });
  }
  try {
    return NextResponse.json(await whatIfPools(mint));
  } catch (e) {
    const out = whatIfError(e);
    if (out.status >= 500) console.error("what-if pools failed:", (e as Error).message);
    return NextResponse.json({ error: out.error, code: out.code }, { status: out.status });
  }
}
