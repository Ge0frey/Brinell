// The Kamino map scan: every active collateral reserve on mainnet, traced and, where a pool a push moves sets its
// price, computed. Saves the map to the store for the web app's /map screen, and with --out to a JSON snapshot the app
// falls back to when the store can't be read. Reads mainnet and Coingecko only: it publishes nothing to devnet.
import { writeFileSync } from "node:fs";
import { mainnetRpc, saveKaminoMap, scanKamino } from "@brinell/collect";

const outAt = process.argv.indexOf("--out");
const out = outAt > 0 ? process.argv[outAt + 1] : null;

const t0 = Date.now();
const map = await scanKamino(mainnetRpc(), { log: (l) => console.log(`map: ${l}`) });
const counts = { "off-pool": 0, clamped: 0, pool: 0 } as Record<string, number>;
for (const r of map.reserves) counts[r.feed] = (counts[r.feed] ?? 0) + 1;
console.log(
  `map: ${map.reserves.length} reserves in ${map.markets.length} markets · off-pool ${counts["off-pool"]} · clamped ${counts.clamped} · pool ${counts.pool} · untraced ${map.untraced} · ${Math.round((Date.now() - t0) / 1000)} s`,
);
const saved = await saveKaminoMap(map).catch((e: Error) => {
  console.error(`map: the store couldn't be written: ${e.message}`);
  return false;
});
console.log(saved ? "map: saved to the store" : "map: not saved to the store");
if (out) {
  writeFileSync(out, JSON.stringify(map, null, 1) + "\n");
  console.log(`map: written to ${out}`);
}
