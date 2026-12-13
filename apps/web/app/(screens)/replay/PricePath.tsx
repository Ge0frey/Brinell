"use client";
// The price path: USDH's hourly price from Coingecko around the attack, with the feed's readings marked. The market
// held $1 while the oracle read the pushed pool. Loads after the page, which never waits on it.
import { useEffect, useState } from "react";

interface Candle {
  t: number;
  open: number;
  high: number;
  low: number;
  close: number;
}
interface Path {
  candles: Candle[];
  fetchedAt: number;
  fromFallback: boolean;
}
export interface FeedMark {
  t: number;
  price: number;
  label: string;
}

type Geometry = { w: number; h: number; L: number; R: number; T: number; B: number; className: string; narrow: boolean };
const WIDE: Geometry = { w: 720, h: 320, L: 56, R: 700, T: 20, B: 262, className: "lic lic-wide", narrow: false };
const NARROW: Geometry = { w: 360, h: 300, L: 44, R: 348, T: 20, B: 246, className: "lic lic-narrow", narrow: true };

const hhmm = (t: number) => new Date(t * 1000).toISOString().slice(11, 16);
const money = (v: number) => `$${v.toFixed(2)}`;

function Plot({ g, path, marks, from, to, label }: { g: Geometry; path: Path; marks: FeedMark[]; from: number; to: number; label: string }) {
  const { L, R, T, B } = g;
  const yMax = Math.ceil(Math.max(...marks.map((m) => m.price), 1) / 2) * 2 + 2;
  const X = (t: number) => L + ((t - from) / (to - from)) * (R - L);
  const Y = (v: number) => B - (v / yMax) * (B - T);
  const line = "M " + path.candles.map((c) => `${X(c.t).toFixed(1)} ${Y(c.close).toFixed(1)}`).join(" L ");
  const yTicks = [0, 1, ...Array.from({ length: Math.floor(yMax / 4) }, (_, i) => (i + 1) * 4)].filter((v) => v <= yMax);
  const xStep = g.narrow ? 4 * 3600 : 2 * 3600;
  const xTicks = Array.from({ length: Math.floor((to - from) / xStep) + 1 }, (_, i) => from + i * xStep);
  return (
    <svg viewBox={`0 0 ${g.w} ${g.h}`} className={g.className} role="img" aria-label={label}>
      {yTicks.map((v) => (
        <g key={v}>
          <line className={v === 0 ? "axis" : "grid"} x1={L} x2={R} y1={Y(v)} y2={Y(v)} />
          {/* $0 is the axis itself: unlabeled, so it can't crowd the $1 line just above it */}
          {v > 0 && <text x={L - 8} y={Y(v) + 4} textAnchor="end">{`$${v}`}</text>}
        </g>
      ))}
      {xTicks.map((t, i) => (
        <text key={t} x={X(t)} y={B + 22} textAnchor={i === 0 ? "start" : i === xTicks.length - 1 ? "end" : "middle"}>{hhmm(t)}</text>
      ))}
      <text x={R} y={B + 44} textAnchor="end">{g.narrow ? "UTC, 1–2 Nov 2022 →" : "UTC, from the evening of 1 Nov 2022 →"}</text>
      {marks.map((m) => (
        <line key={`e${m.t}`} className="event" x1={X(m.t)} x2={X(m.t)} y1={Y(m.price)} y2={B} />
      ))}
      <path className="price" d={line} />
      <text x={X(path.candles.at(-1)!.t) - 4} y={Y(1) - 8} textAnchor="end">{g.narrow ? "market ≈ $1" : "Coingecko's price ≈ $1.00"}</text>
      {marks.map((m) => {
        const right = X(m.t) > (L + R) / 2;
        return (
          <g key={`m${m.t}`}>
            <rect className="dot-danger" x={X(m.t) - 4} y={Y(m.price) - 4} width={8} height={8} />
            <text className="lbl-strong" x={right ? X(m.t) + 10 : X(m.t) - 10} y={Y(m.price) + 4} textAnchor={right ? "start" : "end"}>
              {g.narrow ? money(m.price) : `${m.label}: ${money(m.price)}`}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function PricePath({ marks, from, to }: { marks: FeedMark[]; from: number; to: number }) {
  const [state, setState] = useState<{ kind: "loading" } | { kind: "error" } | { kind: "ok"; path: Path }>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    fetch("/api/replay/solend-usdh", { cache: "no-store" })
      .then(async (res) => {
        const body = (await res.json()) as { pricePath?: Path };
        if (!res.ok || !body.pricePath || body.pricePath.candles.length === 0) throw new Error("no price path");
        return body.pricePath;
      })
      .then(
        (path) => current && setState({ kind: "ok", path }),
        () => current && setState({ kind: "error" }),
      );
    return () => {
      current = false;
    };
  }, [attempt]);
  const retry = () => {
    setState({ kind: "loading" });
    setAttempt((n) => n + 1);
  };

  if (state.kind === "loading") {
    return (
      <p className="state-note" role="status">
        <span>The rebuilt pool and the reading are shown; loading the price path from Coingecko…</span>
      </p>
    );
  }
  if (state.kind === "error") {
    return (
      <p className="state-note" role="alert">
        <span><strong>Price path unavailable.</strong> Coingecko&apos;s price history didn&apos;t load. The reading above doesn&apos;t depend on it.</span>{" "}
        <button className="btn btn-outline" type="button" onClick={retry}>Retry</button>
      </p>
    );
  }
  const { path } = state;
  const lo = Math.min(...path.candles.map((c) => c.low));
  const hi = Math.max(...path.candles.map((c) => c.high));
  const label = `USDH's hourly price from Coingecko stayed between ${money(lo)} and ${money(hi)} from ${hhmm(from)} on 1 November to ${hhmm(to)} on 2 November 2022 UTC, while the feed read ${marks.map((m) => `${money(m.price)} at ${hhmm(m.t)}`).join(" and ")}.`;
  return (
    <figure className="chart-fig path-fig">
      <Plot g={WIDE} path={path} marks={marks} from={from} to={to} label={label} />
      <Plot g={NARROW} path={path} marks={marks} from={from} to={to} label={label} />
      <figcaption>
        USDH, hourly: Coingecko&apos;s price across its markets, low {money(lo)}, high {money(hi)}. The feed&apos;s readings are its onchain rounds.{" "}
        {path.fromFallback ? `Coingecko didn't answer; its last answer, fetched ${hhmm(path.fetchedAt)} UTC. ` : ""}
        <a href="https://www.coingecko.com/en/api">Powered by Coingecko</a>
      </figcaption>
    </figure>
  );
}
