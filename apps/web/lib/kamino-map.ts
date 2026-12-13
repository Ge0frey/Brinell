// The Kamino map's data: the latest scan from the store, or the snapshot committed with the app when the store can't
// be read. Joined with the reserves Brinell publishes reports for, so a tile can open its report.
import { devnetConnection, fetchReports, loadKaminoMap, type KaminoMap } from "@brinell/collect";
import { Scenario } from "@brinell/engine";
import snapshot from "@/data/kamino-map.json";
import { listed, withTimeout } from "./data";

export interface MapData {
  map: KaminoMap;
  /** Where the scan came from: the store (the latest scan) or the snapshot shipped with the app. */
  source: "store" | "snapshot";
  /** Reserves with a Live report on devnet: their tiles link to it. */
  tracked: string[];
}

export async function loadMapData(): Promise<MapData> {
  const [stored, tracked] = await Promise.all([
    withTimeout(loadKaminoMap(), 4_000, "map store").catch(() => null),
    withTimeout(fetchReports(devnetConnection()), 6_000, "devnet reports")
      .then((rs) => rs.filter((r) => listed(r) && r.scenario === Scenario.Live).map((r) => r.reserve))
      .catch(() => [] as string[]),
  ]);
  const snap = snapshot as unknown as KaminoMap;
  // The newer of the two: a store that missed a scan never hides a fresher snapshot.
  const map = stored && stored.scannedAt >= snap.scannedAt ? stored : snap;
  return { map, source: map === stored ? "store" : "snapshot", tracked };
}
