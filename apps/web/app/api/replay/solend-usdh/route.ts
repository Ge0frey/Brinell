// GET /api/replay/solend-usdh: the fixture, the engine's verdict on it, the devnet replay report, and USDH's hourly
// price around the attack from Coingecko. Only the price path can fail: then it answers 502 with everything else.
import { Status } from "@brinell/engine";
import { FIXTURE, replayOnchain, replayPricePath, verdictJson } from "@/lib/replay";

export const dynamic = "force-dynamic";

export async function GET() {
  const [onchain, path] = await Promise.all([
    replayOnchain(),
    replayPricePath().then(
      (p) => ({ ok: true as const, p }),
      (e: Error) => ({ ok: false as const, error: e.message }),
    ),
  ]);
  const body = {
    fixture: FIXTURE,
    verdict: verdictJson(),
    onchain: onchain && { ...onchain, status: Status[onchain.status] },
  };
  if (!path.ok) {
    console.error("replay price path failed:", path.error);
    return Response.json({ ...body, error: "Price path unavailable", source: "coingecko" }, { status: 502 });
  }
  return Response.json({ ...body, pricePath: { ...path.p, coin: "usdh", interval: "hourly", source: "Coingecko" } });
}
