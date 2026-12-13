// The Kamino map: every active collateral reserve on Kamino, what its price reads, and where a pool sets it. A scan by
// the keeper's map script, read from the store, or the snapshot shipped with the app.
import type { Metadata } from "next";
import Link from "next/link";
import { loadMapData } from "@/lib/kamino-map";
import { usdBig as usdCompact, utcDay } from "@/lib/format";
import { KaminoMapView } from "./KaminoMapView";
import { PageHead } from "@/app/components/PageHead";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Kamino map · Brinell" };

const pctOf = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : "0%");

export default async function MapPage() {
  const { map, source, tracked } = await loadMapData();
  const sum = (f: (r: (typeof map.reserves)[number]) => boolean) => map.reserves.filter(f).reduce((s, r) => s + r.depositsUsd, 0);
  const count = (f: (r: (typeof map.reserves)[number]) => boolean) => map.reserves.filter(f).length;
  const total = sum(() => true);
  const off = sum((r) => r.feed === "off-pool");
  const clamped = sum((r) => r.feed === "clamped");
  const pool = sum((r) => r.feed === "pool");
  const nClamped = count((r) => r.feed === "clamped");
  const nPool = count((r) => r.feed === "pool");
  const poolSafe = count((r) => r.feed === "pool" && r.verdict?.status === "Safe");
  return (
    <div className="frame">
      <PageHead
        eyebrow="Monitor"
        title="Kamino map"
        sub={
          <>
            Every active collateral reserve on Kamino, sized by its deposits at Coingecko&apos;s onchain price and colored by what its price reads.
            Scanned from mainnet {utcDay(map.scannedAt)}{source === "snapshot" ? ", the snapshot shipped with the app" : ""}.
          </>
        }
      />

      <dl className="kmap-stats">
        <div><dt>Collateral, priced</dt><dd className="reading">{usdCompact(total)}</dd><dd className="src">{map.reserves.length} reserves in {map.markets.length} markets</dd></div>
        <div><dt>Reads no pool</dt><dd className="reading">{pctOf(off, total)}</dd><dd className="src">{usdCompact(off)}: Pyth, Chainlink, stake rates, fixed prices</dd></div>
        <div><dt>A pool, behind a clamp</dt><dd className="reading kmap-c">{pctOf(clamped, total)}</dd><dd className="src">{usdCompact(clamped)} in {nClamped} reserves: the pool can&apos;t raise the price read</dd></div>
        <div><dt>A pool a push moves</dt><dd className="reading">{nPool}</dd><dd className="src">{usdCompact(pool)} · {poolSafe} of {nPool} Safe at today&apos;s cap</dd></div>
      </dl>

      <KaminoMapView map={map} tracked={tracked} />

      <section className="notes kmap-notes" aria-labelledby="kmap-notes-h">
        <h2 id="kmap-notes-h">How the map is made</h2>
        <ul>
          <li>Every klend reserve on mainnet that is active, counts as collateral (LTV above 0) and holds deposits: {map.reserves.length} of them.</li>
          <li>Each reserve&apos;s price chain is traced through Scope, the same trace a report shows, to find whether a pool sits in it and whether a guard pins it.</li>
          <li>Where a pool a push moves sets the price, the engine computes the reading from the same inputs a keeper report uses. A Live reserve that computes Unsafe is shown Under review, its figures withheld.</li>
          <li>
            Deposits are valued at Coingecko&apos;s onchain token price, read {utcDay(map.pricedAt)}: klend&apos;s stored price is whatever its oracle last read, and
            a test market&apos;s can be any number. {map.unpriced} reserves Coingecko doesn&apos;t price are counted, not sized. <a href="https://www.coingecko.com/en/api">Powered by Coingecko</a>
          </li>
          <li>Run it yourself: <code>pnpm --filter @brinell/keeper map</code>; the raw scan is at <a href="/api/map">/api/map</a>.</li>
        </ul>
        <p className="acts"><Link className="go" href="/markets">The reserves Brinell publishes reports for →</Link></p>
      </section>
    </div>
  );
}
