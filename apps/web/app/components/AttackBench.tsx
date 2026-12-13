"use client";
// The attack bench: drag the push on the price the reserve reads and watch the cost and the gain grow, then move the
// deposit cap and watch the verdict turn. The cost of each push is the engine's, from the report's inputs; the gain
// is re-run here with the engine's own search (Model.bestGain), so at today's cap the bench gives the report's figures.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Model } from "@brinell/engine/attack";
import type { BenchData } from "@/lib/bench";
import { U64_MAX, gainsAtCap, ratioBps, worstIndex } from "@/lib/bench-math";
import { price, ratio, usdCompact, usdWhole } from "@/lib/format";

/** Token amounts as the screens show them: "27.5M", "950K", "1,204". */
function tok(v: number): string {
  if (!Number.isFinite(v)) return "unbounded";
  if (v >= 1e9) return `${(v / 1e9).toFixed(1)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e4) return `${(v / 1e3).toFixed(0)}K`;
  return v.toLocaleString("en-US", { maximumFractionDigits: 0 });
}

const REFUSED_WORDS = { scope: "Scope refuses it", heuristic: "above the heuristic bound", twap: "too far from the TWAP" } as const;

// Geometry: the cost and gain panel above, the pool's depth below, one push axis.
const W = 1200;
const L = 96;
const R = 1160;
const T1 = 24;
const B1 = 236;
const T2 = 272;
const B2 = 372;
const H = 420;

export function AttackBench({ data, capLabel = "today's cap", replay = false }: { data: BenchData; capLabel?: string; replay?: boolean }) {
  const model = useMemo(() => new Model(data.kit), [data.kit]);
  const n = data.xs.length;
  const feasible = useMemo(() => data.xs.map((_, i) => !data.refused[i]), [data]);
  const anyFeasible = feasible.some(Boolean);
  const maxX = data.xs[n - 1]!;
  const todayCap = data.capTokens ?? Infinity;

  // The cap slider's range: past the larger of today's cap and the safe cap, so both marks sit inside it.
  const capMax = useMemo(() => {
    const marks = [data.depositsTokens, data.safeCapTokens ?? 0, Number.isFinite(todayCap) ? todayCap : 0].filter((v) => v > 0);
    const top = Math.max(...marks, 1);
    return top * 1.25;
  }, [data, todayCap]);
  const capMin = 0;

  const [cap, setCap] = useState<number>(Number.isFinite(todayCap) ? todayCap : capMax);
  const [unbounded, setUnbounded] = useState(!Number.isFinite(todayCap));
  const capNow = unbounded ? Infinity : cap;

  // The gain at every push, at this cap, and the worst push there: the engine's search, re-run.
  const gains = useMemo(() => gainsAtCap(model, data.xs, feasible, data.depositsTokens, capNow), [model, data.xs, feasible, data.depositsTokens, capNow]);
  const worstAtCap = useMemo(() => worstIndex(gains, data.costUsd, feasible), [gains, data.costUsd, feasible]);
  const worstIdxToday = useMemo(
    () => worstIndex(gainsAtCap(model, data.xs, feasible, data.depositsTokens, todayCap), data.costUsd, feasible),
    [model, data, feasible, todayCap],
  );

  const [idx, setIdx] = useState<number>(() => Math.max(0, worstIdxToday));
  const [playing, setPlaying] = useState(false);
  const raf = useRef<number | null>(null);

  const stop = useCallback(() => {
    if (raf.current != null) cancelAnimationFrame(raf.current);
    raf.current = null;
    setPlaying(false);
  }, []);
  useEffect(() => stop, [stop]);

  /** Sweep the push from nothing to the worst move at this cap (or to the top of the search). */
  const run = () => {
    stop();
    const target = worstAtCap >= 0 ? worstAtCap : n - 1;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      setIdx(target);
      return;
    }
    setPlaying(true);
    const t0 = performance.now();
    const dur = 3200;
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / dur);
      const e = 1 - Math.pow(1 - t, 3);
      setIdx(Math.round(e * target));
      if (t < 1) raf.current = requestAnimationFrame(step);
      else {
        raf.current = null;
        setPlaying(false);
      }
    };
    raf.current = requestAnimationFrame(step);
  };

  const x = data.xs[idx]!;
  const refused = data.refused[idx];
  const cost = data.costUsd[idx]!;
  const gain = gains[idx]!;
  const profit = gain.gainUsd - cost;
  const capWorst = worstAtCap >= 0 ? { i: worstAtCap, cost: data.costUsd[worstAtCap]!, gain: gains[worstAtCap]!.gainUsd } : null;
  const capBps = capWorst ? ratioBps(capWorst.cost, capWorst.gain) : U64_MAX;
  const capUnsafe = capWorst ? capWorst.gain - capWorst.cost > 0 : false;
  const atToday = !unbounded ? Math.abs(cap - todayCap) < 1e-9 : !Number.isFinite(todayCap);
  const matches = atToday && capWorst ? capBps.toString() === data.ratioBps : null;

  // Scales.
  const pctMax = maxX * 100;
  const X = (xv: number) => L + ((xv * 100) / pctMax) * (R - L);
  const top = Math.max(1, ...data.costUsd.filter((_, i) => feasible[i]), ...gains.map((g) => Math.max(0, g.gainUsd)));
  const yMax = niceMax(top);
  const Y = (v: number) => B1 - (Math.max(0, v) / yMax) * (B1 - T1);
  const linePts = (vals: number[]) =>
    data.xs
      .map((xv, i) => (feasible[i] ? `${X(xv).toFixed(1)} ${Y(vals[i]!).toFixed(1)}` : null))
      .filter(Boolean)
      .map((p, i) => `${i === 0 ? "M" : "L"} ${p}`)
      .join(" ");
  const costPath = linePts(data.costUsd);
  const gainPath = linePts(gains.map((g) => g.gainUsd));

  // The depth panel: USD to lift the price read through each 1% band, from the pool's own ticks or bins.
  const bands = useMemo(() => {
    if (!data.depthUsd) return null;
    const out: { x0: number; x1: number; usd: number; oor: boolean; i: number }[] = [];
    let prevX = 0;
    let prevD = 0;
    data.xs.forEach((xv, i) => {
      const d = data.depthUsd![i];
      if (d == null) return;
      if (Math.abs(xv * 100 - Math.round(xv * 100)) > 1e-6) return; // the 1% grid only
      out.push({ x0: prevX, x1: xv, usd: Math.max(0, d - prevD), oor: data.outOfRange[i]!, i });
      prevX = xv;
      prevD = d;
    });
    return out;
  }, [data]);
  const bandMax = bands ? Math.max(1, ...bands.map((b) => b.usd)) : 1;
  const depthHere = data.depthUsd?.[idx] ?? null;

  const refusedFrom = data.refused.findIndex((r) => r != null);
  const allRefused = !anyFeasible;
  const svgRef = useRef<SVGSVGElement>(null);
  const dragging = useRef(false);
  const fromPointer = (clientX: number) => {
    const el = svgRef.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    const vx = ((clientX - box.left) / box.width) * W;
    const want = ((vx - L) / (R - L)) * maxX;
    let best = 0;
    for (let i = 1; i < n; i++) if (Math.abs(data.xs[i]! - want) < Math.abs(data.xs[best]! - want)) best = i;
    setIdx(best);
  };

  const hx = X(x);
  const capPct = (v: number) => `${Math.min(100, Math.max(0, ((v - capMin) / (capMax - capMin)) * 100)).toFixed(2)}%`;
  const verdictWord = capWorst == null ? "Safe" : capUnsafe ? "Unsafe" : "Safe";
  const pushLabel = `+${(x * 100).toFixed(x * 100 < 10 && Math.round(x * 100) !== x * 100 ? 1 : 0)}%`;

  return (
    <section className="rep-sec bench" aria-labelledby="bench-h">
      <div className="band-head">
        <h2 id="bench-h">Attack bench</h2>
        <p>
          Drag the push, or run it; then move the cap. The cost of each push is the engine&apos;s, from this {replay ? "replay" : "report"}&apos;s inputs, and
          the gain is re-run in your browser with the same search, so at {capLabel} it gives the published reading.
        </p>
      </div>

      <div className="bench-top">
        <div className="bench-push">
          <p className="bench-k">At a push of</p>
          <p className="bench-x">{pushLabel}</p>
          <dl className="bench-vals">
            <dt>price read</dt>
            <dd>{refused === "scope" ? `${price(data.p0)}, unmoved` : price(data.p0 * (1 + x))}</dd>
            {refused ? (
              <>
                <dt>reserve</dt>
                <dd className="st-review">{REFUSED_WORDS[refused]}: nothing to gain</dd>
              </>
            ) : (
              <>
                <dt>cost</dt>
                <dd>
                  {usdWhole(cost)}
                  <span className="src">
                    round trip {usdWhole(data.srcUsd[idx]!)}
                    {data.holdPath[idx] !== "none" && ` + ${data.holdPath[idx] === "spikes" ? "spikes" : "hold"} ${usdWhole(data.holdUsd[idx]!)}`}
                  </span>
                </dd>
                <dt>gain</dt>
                <dd>
                  {usdWhole(Math.max(0, gain.gainUsd))}
                  <span className="src">borrow {usdCompact(gain.borrowedUsd)} against {tok(gain.depositTokens)} {data.token}</span>
                </dd>
                <dt>net</dt>
                <dd className={profit > 0 ? "st-unsafe" : undefined}>{usdWhole(profit)}{profit > 0 ? ": it pays" : ""}</dd>
              </>
            )}
            {depthHere != null && (
              <>
                <dt>paid into the pool</dt>
                <dd>{usdCompact(depthHere)}{data.outOfRange[idx] ? " or more" : ""}</dd>
              </>
            )}
          </dl>
          <div className="bench-meters" aria-hidden="true">
            <Meter label="cost" v={refused ? 0 : cost} max={Math.max(cost, gain.gainUsd, 1)} cls="m-cost" />
            <Meter label="gain" v={refused ? 0 : Math.max(0, gain.gainUsd)} max={Math.max(cost, gain.gainUsd, 1)} cls="m-gain" />
          </div>
        </div>

        <div className="bench-cap">
          <p className="bench-k">At this cap, the worst push</p>
          <p className={`reading bench-reading${capUnsafe ? " unsafe" : ""}`} aria-live="polite">{allRefused ? "∞" : ratio(capBps)}</p>
          <p className="bench-verdict">
            <span className={`status ${capUnsafe ? "st-unsafe" : "st-safe"}`}><span className="mark" aria-hidden="true" />{verdictWord}</span>
            {capWorst && !allRefused && (
              <>
                {" "}at +{Math.round(data.xs[capWorst.i]! * 100)}%: cost {usdCompact(capWorst.cost)} ÷ gain {usdCompact(Math.max(0, capWorst.gain))}
              </>
            )}
            {allRefused && " — no push the reserve accepts moves the price it reads"}
          </p>
          {matches != null && (
            <p className={`src ${matches ? "st-safe" : "st-unsafe"}`}>
              {matches ? `At ${capLabel}, the bench gives the published ${ratio(data.ratioBps)}.` : `At ${capLabel}, the bench differs from the published ${ratio(data.ratioBps)}.`}
            </p>
          )}
          <div className="bench-acts">
            <button type="button" className="btn btn-primary" onClick={playing ? stop : run}>
              {playing ? "Stop" : "Run the push"}
            </button>
            {capWorst && !allRefused && (
              <button type="button" className="btn btn-outline" onClick={() => setIdx(capWorst.i)}>Go to the worst push</button>
            )}
          </div>
        </div>
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="lic bench-svg"
        role="img"
        aria-label={`Cost and gain for every push to +${Math.round(pctMax)}%, with the source pool's depth below; the push is at ${pushLabel}`}
        onPointerDown={(e) => {
          stop();
          dragging.current = true;
          (e.target as Element).setPointerCapture?.(e.pointerId);
          fromPointer(e.clientX);
        }}
        onPointerMove={(e) => dragging.current && fromPointer(e.clientX)}
        onPointerUp={() => (dragging.current = false)}
        onPointerCancel={() => (dragging.current = false)}
      >
        {/* refused region */}
        {refusedFrom > 0 && (
          <>
            <rect className="refused" x={X(data.xs[refusedFrom]!)} y={T1} width={R - X(data.xs[refusedFrom]!)} height={B1 - T1} />
            <text x={X(data.xs[refusedFrom]!) + 10} y={T1 + 16}>refused above +{(data.xs[refusedFrom - 1]! * 100).toFixed(1)}%: {REFUSED_WORDS[data.refused[refusedFrom]!]}</text>
          </>
        )}
        {!allRefused && [0, 1, 2, 3].map((k) => (
          <g key={k}>
            <line className={k === 0 ? "axis" : "grid"} x1={L} x2={R} y1={Y((k * yMax) / 3)} y2={Y((k * yMax) / 3)} />
            <text x={L - 12} y={Y((k * yMax) / 3) + 4} textAnchor="end">{usdCompact((k * yMax) / 3)}</text>
          </g>
        ))}
        {allRefused ? (
          <>
            <line className="bench-pool" x1={X(0)} y1={B1 - 10} x2={X(maxX)} y2={T1 + 10} />
            <line className="cost" x1={X(0)} y1={B1 - 10} x2={X(maxX)} y2={B1 - 10} />
            <text className="lbl-strong" x={X(maxX) - 10} y={T1 + 30} textAnchor="end">the pool&apos;s price, pushed</text>
            <text className="lbl-strong" x={X(maxX) - 10} y={B1 - 18} textAnchor="end">the price the reserve reads: {price(data.p0)}, unmoved</text>
          </>
        ) : (
          <>
            <path className="cost" d={costPath} />
            <path className="gain" d={gainPath} />
            {capWorst && (
              <rect className="dot-danger" x={X(data.xs[capWorst.i]!) - 4} y={Y(capWorst.gain) - 4} width={8} height={8} />
            )}
            <text className="lbl-strong" x={R - 6} y={Y(data.costUsd.filter((_, i) => feasible[i]).at(-1) ?? 0) - 10} textAnchor="end">cost to make and hold</text>
            <text x={R - 6} y={Math.min(B1 - 6, Y(gains.filter((_, i) => feasible[i]).at(-1)?.gainUsd ?? 0) + 22)} textAnchor="end">gain at this cap</text>
          </>
        )}

        {/* depth panel */}
        <line className="axis" x1={L} x2={R} y1={B2} y2={B2} />
        {bands ? (
          <>
            <text x={L - 12} y={T2 + 10} textAnchor="end">depth</text>
            <text x={L - 12} y={T2 + 26} textAnchor="end">{usdCompact(bandMax)}</text>
            {bands.map((b) => {
              const h = Math.sqrt(b.usd / bandMax) * (B2 - T2);
              const eaten = b.x1 <= x + 1e-9;
              return (
                <rect
                  key={b.i}
                  className={`band${eaten ? " eaten" : ""}${b.oor ? " oor" : ""}`}
                  x={X(b.x0) + 0.5}
                  y={B2 - h}
                  width={Math.max(0.5, X(b.x1) - X(b.x0) - 1)}
                  height={h}
                />
              );
            })}
          </>
        ) : (
          <text x={L} y={T2 + 40}>The source pool&apos;s depth wasn&apos;t read: {allRefused ? "a clamped chain refuses every push, so the keeper doesn't need it" : "no pool in the inputs"}.</text>
        )}
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <text key={f} x={X(f * maxX)} y={B2 + 22} textAnchor={f === 0 ? "start" : f === 1 ? "end" : "middle"}>{f === 0 ? "0" : `+${Math.round(f * pctMax)}%`}</text>
        ))}
        <text x={R} y={B2 + 44} textAnchor="end">push on the price the reserve reads →</text>
        {bands && <text x={L} y={B2 + 44}>bars: USD it takes to lift the price through each 1%, from the pool&apos;s ticks</text>}

        {/* the handle */}
        <line className="bench-handle" x1={hx} x2={hx} y1={T1 - 8} y2={B2} />
        <rect className="bench-knob" x={hx - 7} y={T1 - 16} width={14} height={14} />
        <text className="lbl-strong" x={hx + (hx > (L + R) / 2 ? -12 : 12)} y={T1 - 4} textAnchor={hx > (L + R) / 2 ? "end" : "start"}>{pushLabel}</text>
      </svg>
      <label className="bench-range">
        <span className="sr-only">Push on the price the reserve reads</span>
        <input type="range" min={0} max={n - 1} step={1} value={idx} onChange={(e) => { stop(); setIdx(Number(e.target.value)); }} aria-valuetext={pushLabel} />
      </label>

      <div className="bench-capbar">
        <div className="bench-caphead">
          <p><span className="bench-k">Deposit cap</span> <b className="mono">{unbounded ? "none" : `${tok(cap)} ${data.token}`}</b></p>
          <div className="bench-capbtns">
            {Number.isFinite(todayCap) && <button type="button" className="btn btn-outline" onClick={() => { setUnbounded(false); setCap(todayCap); }}>{capLabel[0]!.toUpperCase() + capLabel.slice(1)}</button>}
            {data.safeCapTokens != null && <button type="button" className="btn btn-outline" onClick={() => { setUnbounded(false); setCap(data.safeCapTokens!); }}>Safe cap</button>}
          </div>
        </div>
        <div className="bench-track">
          <input
            type="range"
            min={capMin}
            max={capMax}
            step={(capMax - capMin) / 1000}
            value={unbounded ? capMax : cap}
            onChange={(e) => { setUnbounded(false); setCap(Number(e.target.value)); }}
            aria-label="Deposit cap"
            aria-valuetext={`${tok(cap)} ${data.token}`}
          />
          <div className="bench-marks" aria-hidden="true">
            <span className="mk mk-dep" style={{ left: capPct(data.depositsTokens) }}><i />deposited {tok(data.depositsTokens)}</span>
            {data.safeCapTokens != null && <span className="mk mk-safe" style={{ left: capPct(data.safeCapTokens) }}><i />safe cap {tok(data.safeCapTokens)}</span>}
            {Number.isFinite(todayCap) && <span className="mk mk-cap" style={{ left: capPct(todayCap) }}><i />{capLabel} {tok(todayCap)}</span>}
          </div>
        </div>
        <p className="src">
          {data.safeCapTokens == null
            ? "No cap makes a push pay: the gain never passes the cost."
            : `Below ${tok(data.safeCapTokens)} ${data.token} no push pays; above it, the worst push does. Computed by Brinell, not a Coingecko field.`}
        </p>
      </div>
    </section>
  );
}

function Meter({ label, v, max, cls }: { label: string; v: number; max: number; cls: string }) {
  return (
    <div className={`meter ${cls}`}>
      <span className="meter-l">{label}</span>
      <span className="meter-track"><span className="meter-fill" style={{ width: `${((v / max) * 100).toFixed(2)}%` }} /></span>
    </div>
  );
}

function niceMax(v: number): number {
  const unit = 10 ** Math.floor(Math.log10(v / 3));
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((s) => s * unit).find((s) => s * 3 >= v) ?? 10 * unit;
  return step * 3;
}
