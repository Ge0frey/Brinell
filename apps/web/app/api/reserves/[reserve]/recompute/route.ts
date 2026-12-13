import { NextResponse } from "next/server";
import { StoreUnavailable } from "@brinell/collect";
import { recompute } from "@/lib/recompute";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Recompute a report from the inputs stored under its onchain hash: the hash again, then the engine at the report's
 * slot, compared field by field with the report on devnet. 409 once the inputs have expired (kept 24 hours).
 */
export async function POST(req: Request, ctx: RouteContext<"/api/reserves/[reserve]/recompute">) {
  const { reserve } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as { scenario?: string };
  const scenario = body.scenario === "whatif" ? "whatif" : "live";
  try {
    const out = await recompute(reserve, scenario);
    if (out.kind === "untracked") return NextResponse.json({ error: "Brinell doesn't track this reserve." }, { status: 404 });
    if (out.kind === "no-inputs") {
      const error = out.reason === "expired"
        ? "The inputs behind this report have expired: Coingecko's caching terms let Brinell keep them 24 hours."
        : "This report was published with fixed figures, so there are no inputs to recompute.";
      return NextResponse.json({ error, reason: out.reason }, { status: 409 });
    }
    return NextResponse.json({ ...out, kind: undefined });
  } catch (e) {
    if (e instanceof StoreUnavailable) return NextResponse.json({ error: "The input store isn't configured on this server.", source: "store" }, { status: 503 });
    console.error("recompute failed:", (e as Error).message);
    return NextResponse.json({ error: "Devnet or the input store didn't answer. Nothing was recomputed." }, { status: 502 });
  }
}
