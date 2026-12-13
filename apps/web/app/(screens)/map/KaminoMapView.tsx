"use client";
// The Kamino map: every active collateral reserve as a tile, sized by its deposits at Coingecko's price and grouped by
// market, colored by what its price reads. Select a tile for what that means and where to go next.
import Link from "next/link";
import { useMemo, useState } from "react";
import type { KaminoMap, MapReserve } from "@brinell/collect";
import { explorerAddress, ratio, short, usdBig as usdCompact } from "@/lib/format";
import { squarify } from "@/lib/treemap";

const W = 860;
const H = 560;
const HEAD = 18;

const FEED_WORDS: Record<MapReserve["feed"], string> = {
  "off-pool": "No pool in its price",
  clamped: "A pool, behind a Scope clamp",
  pool: "A pool a push moves",
};

function tileClass(r: MapReserve): string {
  if (r.feed === "off-pool") return "t-off";
  if (r.feed === "clamped") return "t-clamped";
  if (!r.verdict) return "t-pool t-unknown";
  return r.verdict.status === "Safe" ? "t-pool t-safe" : "t-pool t-review";
}

export function KaminoMapView({ map, tracked }: { map: KaminoMap; tracked: string[] }) {
  const [sel, setSel] = useState<string | null>(() => map.reserves.find((r) => r.feed !== "off-pool" && r.depositsUsd > 0)?.reserve ?? map.reserves[0]?.reserve ?? null);
  const [focusPools, setFocusPools] = useState(false);
  const trackedSet = useMemo(() => new Set(tracked), [tracked]);
  const names = useMemo(() => new Map(map.markets.map((m) => [m.address, m.name])), [map.markets]);

  const layout = useMemo(() => {
    const total = map.markets.reduce((s, m) => s + m.depositsUsd, 0);
    // Markets under 0.5% of the total share one block, so every labeled block can be read.
    const big = map.markets.filter((m) => m.depositsUsd >= total * 0.005);
    const small = map.markets.filter((m) => m.depositsUsd > 0 && m.depositsUsd < total * 0.005);
    const groups = [
      ...big.map((m) => ({ key: m.address, name: m.name, v: m.depositsUsd, members: new Set([m.address]) })),
      ...(small.length ? [{ key: "other", name: `${small.length} smaller markets`, v: small.reduce((s, m) => s + m.depositsUsd, 0), members: new Set(small.map((m) => m.address)) }] : []),
    ];
    const blocks = squarify(groups.map((g) => ({ v: g.v, d: g })), { x: 0, y: 0, w: W, h: H });
    return blocks.map((b) => {
      const inner = { x: b.r.x + 2, y: b.r.y + HEAD, w: Math.max(0, b.r.w - 4), h: Math.max(0, b.r.h - HEAD - 2) };
      const rs = map.reserves.filter((r) => b.d.members.has(r.market) && r.depositsUsd > 0);
      return { g: b.d, r: b.r, tiles: squarify(rs.map((r) => ({ v: r.depositsUsd, d: r })), inner) };
    });
  }, [map]);

  const r = map.reserves.find((x) => x.reserve === sel) ?? null;
  let k = 0;

  return (
    <div className="kmap">
      <div className="kmap-legend" role="group" aria-label="Legend">
        <span className="lg"><i className="t-off" />{FEED_WORDS["off-pool"]}</span>
        <span className="lg"><i className="t-clamped" />{FEED_WORDS.clamped}</span>
        <span className="lg"><i className="t-pool t-safe" />A pool a push moves: Safe</span>
        <span className="lg"><i className="t-pool t-review" />Under review</span>
        <button type="button" className={`btn btn-outline kmap-toggle${focusPools ? " on" : ""}`} aria-pressed={focusPools} onClick={() => setFocusPools((v) => !v)}>
          {focusPools ? "Show every reserve" : "Only where a pool is in the price"}
        </button>
      </div>

      <div className="kmap-body">
        <svg viewBox={`0 0 ${W} ${H}`} className={`kmap-svg${focusPools ? " focus" : ""}`} role="group" aria-label="Kamino collateral, by market, sized by deposits">
          {layout.map(({ g, r: br, tiles }) => (
            <g key={g.key}>
              <rect className="kmap-market" x={br.x} y={br.y} width={br.w} height={br.h} />
              {br.w > 70 && (
                <text className="kmap-mlabel" x={br.x + 6} y={br.y + 13}>
                  {fit(`${g.name} · ${usdCompact(g.v)}`, br.w - 10, 6.6)}
                </text>
              )}
              {tiles.map(({ d, r: t }) => {
                const i = k++;
                const on = d.reserve === sel;
                return (
                  <g
                    key={d.reserve}
                    className={`kt ${tileClass(d)}${on ? " sel" : ""}`}
                    style={{ animationDelay: `${Math.min(i, 80) * 12}ms` }}
                    tabIndex={0}
                    role="button"
                    aria-pressed={on}
                    aria-label={`${d.symbol}, ${names.get(d.market) ?? ""}, ${usdCompact(d.depositsUsd)}: ${FEED_WORDS[d.feed]}`}
                    onClick={() => setSel(d.reserve)}
                    onMouseEnter={() => setSel(d.reserve)}
                    onFocus={() => setSel(d.reserve)}
                    onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setSel(d.reserve)}
                  >
                    <rect x={t.x + 1} y={t.y + 1} width={Math.max(0, t.w - 2)} height={Math.max(0, t.h - 2)} />
                    {t.w > 46 && t.h > 30 && (
                      <>
                        <text className="kt-sym" x={t.x + 6} y={t.y + 16}>{fit(d.symbol, t.w - 10, 7.4)}</text>
                        {t.h > 44 && <text className="kt-usd" x={t.x + 6} y={t.y + 31}>{fit(usdCompact(d.depositsUsd), t.w - 10, 6.8)}</text>}
                      </>
                    )}
                    {trackedSet.has(d.reserve) && <rect className="kt-tracked" x={t.x + t.w - 10} y={t.y + 4} width={6} height={6} />}
                  </g>
                );
              })}
            </g>
          ))}
        </svg>

        <aside className="kmap-panel" aria-live="polite">
          {r ? <Detail r={r} market={names.get(r.market) ?? short(r.market)} tracked={trackedSet.has(r.reserve)} /> : <p className="src">Select a tile.</p>}
        </aside>
      </div>
    </div>
  );
}

function Detail({ r, market, tracked }: { r: MapReserve; market: string; tracked: boolean }) {
  const v = r.verdict;
  return (
    <div className="settle" key={r.reserve}>
      <p className="kmap-k">{market}</p>
      <p className="kmap-sym">{r.symbol}</p>
      <dl className="kmap-vals">
        <dt>deposits</dt>
        <dd>{r.priceUsd == null ? "not priced by Coingecko" : `${usdCompact(r.depositsUsd)} at $${r.priceUsd < 1 ? r.priceUsd.toPrecision(4) : r.priceUsd.toFixed(2)}`}</dd>
        <dt>LTV</dt>
        <dd>{r.ltvPct}%</dd>
        <dt>price reads</dt>
        <dd>{r.reads}</dd>
      </dl>
      <p className="kmap-feed"><i className={tileClass(r)} />{FEED_WORDS[r.feed]}</p>
      <p className="kmap-why">
        {r.feed === "off-pool" &&
          "No pool sits in its price chain, so pool trades can't move what this reserve reads. Brinell has no push to price here."}
        {r.feed === "clamped" &&
          "A pool sits in its Scope chain, but a cap and floor pin the reading to another feed: a push can make the refresh fail, never raise the price. Brinell traced the clamp from mainnet."}
        {r.feed === "pool" && !v && `A pool sets its price, but the engine couldn't compute it in this scan${r.note ? ` (${r.note.replace(/^not computed: /, "")})` : ""}.`}
        {r.feed === "pool" && v?.status === "Safe" &&
          `A pool sets its price. The engine's reading: ${v.ratioBps ? ratio(v.ratioBps) : "∞"}${v.worstMovePct ? ` at +${v.worstMovePct}%` : ""}; no push it accepts pays at today's cap.`}
        {r.feed === "pool" && v && v.status !== "Safe" &&
          "A pool sets its price and a push may pay at today's cap. Brinell withholds the figures until the protocol has been told."}
      </p>
      <p className="kmap-acts">
        {tracked && <Link className="go" href={`/reserves/${r.reserve}`}>Open its report →</Link>}
        {r.feed !== "off-pool" && <Link className="go" href={`/what-if?mint=${r.mint}`}>Check it as a what-if →</Link>}
      </p>
      <p className="src"><a href={explorerAddress(r.reserve, "mainnet")}>Reserve {short(r.reserve)} on the explorer</a>{r.pool && <> · <a href={explorerAddress(r.pool.address, "mainnet")}>its pool</a></>}</p>
    </div>
  );
}

/** Cut a label to fit `w` px at about `cw` px a character. */
function fit(s: string, w: number, cw: number): string {
  const n = Math.floor(w / cw);
  return s.length <= n ? s : n <= 1 ? "" : s.slice(0, n - 1) + "…";
}
