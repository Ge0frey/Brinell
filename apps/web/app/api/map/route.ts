// GET /api/map: the latest Kamino map scan, from the store or the snapshot shipped with the app.
import { loadMapData } from "@/lib/kamino-map";

export const dynamic = "force-dynamic";

export async function GET() {
  const { map, source, tracked } = await loadMapData();
  return Response.json({ ...map, source, tracked, valuedWith: "Coingecko onchain token price", computedBy: "Brinell" });
}
