// Load against indentation: what each push costs to make and hold, against what it pays, over every push searched.
// Drawn twice: the full-width chart, and a narrow one for phones so its 12 px labels stay legible.
import type { Computed } from "@brinell/engine";
import { ratio, usdCompact } from "@/lib/format";

type Geometry = { w: number; h: number; L: number; R: number; T: number; B: number; className: string };
const WIDE: Geometry = { w: 1200, h: 420, L: 96, R: 1160, T: 28, B: 352, className: "lic lic-wide" };
const NARROW: Geometry = { w: 360, h: 320, L: 50, R: 348, T: 20, B: 252, className: "lic lic-narrow" };

type Pt = { p: number; cost: number; gain: number };

function Plot({ g, pts, computed, ratioBps, label }: { g: Geometry; pts: Pt[]; computed: Computed; ratioBps: string; label: string }) {
  const { L, R, T, B } = g;
  const narrow = g === NARROW;
  const heuristicPct = computed.heuristicMaxX != null ? computed.heuristicMaxX * 100 : null;
  const maxPush = Math.max(50, ...computed.moves.map((m) => m.x * 100));
  const ladderPs = computed.ladder.map((r) => r.move.x * 100);
  const top = Math.max(...pts.map((q) => Math.max(q.cost, q.gain)), 1);
  const unit = top >= 2e6 ? 1e6 : top >= 2e3 ? 1e3 : 1;
  const stepRaw = top / 3 / unit;
  const step = [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500].find((s) => s >= stepRaw) ?? 1000;
  const yMax = step * 3 * unit;
  const X = (p: number) => L + (p / maxPush) * (R - L);
  const Y = (v: number) => B - (v / yMax) * (B - T);
  const line = (k: "cost" | "gain") => "M " + pts.map((q) => `${X(q.p).toFixed(1)} ${Y(q[k]).toFixed(1)}`).join(" L ");
  const worstX = computed.worst ? computed.worst.x * 100 : null;
  const worst = worstX == null ? null : pts.find((q) => Math.abs(q.p - worstX) < 1e-6) ?? null;
  const xTick = maxPush > 150 ? (narrow ? 100 : 50) : narrow ? 25 : 10;
  const ticks = Array.from({ length: Math.floor(maxPush / xTick) + 1 }, (_, i) => i * xTick);
  const margin = worst ? worst.cost - worst.gain : 0;
  const last = pts.at(-1)!;
  const hx = heuristicPct != null ? X(heuristicPct) : 0;
  const worstRight = worst != null && worst.p > maxPush * 0.7;
  return (
    <svg viewBox={`0 0 ${g.w} ${g.h}`} className={g.className} role="img" aria-label={label}>
      {heuristicPct != null && heuristicPct < maxPush && (
        <>
          <rect className="refused" x={hx} y={T} width={X(maxPush) - hx} height={B - T} />
          <line className="bound" x1={hx} x2={hx} y1={T} y2={B} />
          <text x={hx > g.w / 2 ? hx - 8 : hx + 12} y={T + 18} textAnchor={hx > g.w / 2 ? "end" : "start"}>
            {narrow ? `refused above +${heuristicPct.toFixed(1)}%` : `refused above +${heuristicPct.toFixed(1)}%: the heuristic bound`}
          </text>
        </>
      )}
      {[0, 1, 2, 3].map((i) => (
        <g key={i}>
          <line className={i === 0 ? "axis" : "grid"} x1={L} x2={R} y1={Y(i * step * unit)} y2={Y(i * step * unit)} />
          <text x={L - (narrow ? 6 : 14)} y={Y(i * step * unit) + 4} textAnchor="end">{usdCompact(i * step * unit)}</text>
        </g>
      ))}
      {ticks.map((p) => (
        <text key={p} x={X(p)} y={B + 22} textAnchor={narrow && p === ticks.at(-1) && X(p) > R - 20 ? "end" : "middle"}>{p === 0 ? "0" : `+${p}%`}</text>
      ))}
      <text x={R} y={B + (narrow ? 44 : 50)} textAnchor="end">{narrow ? "push on the price read →" : "push on the price the reserve reads →"}</text>
      <path className="cost" d={line("cost")} />
      <path className="gain" d={line("gain")} />
      {pts.filter((q) => ladderPs.some((p) => Math.abs(p - q.p) < 1e-6)).map((q) => (
        <rect key={q.p} className="dot" x={X(q.p) - 4} y={Y(q.cost) - 4} width={8} height={8} />
      ))}
      {worst && (
        <>
          <line className="gap" x1={X(worst.p)} x2={X(worst.p)} y1={Math.min(Y(worst.cost), Y(worst.gain)) + 8} y2={Math.max(Y(worst.cost), Y(worst.gain)) - 8} />
          {narrow ? (
            <text className="lbl-strong" x={L + 8} y={T + (heuristicPct != null && heuristicPct < maxPush ? 40 : 14)}>
              {ratio(ratioBps)} at +{Math.round(worst.p)}%: margin {usdCompact(margin, true)}
            </text>
          ) : (
            <text className="lbl-strong" x={X(worst.p) + (worstRight ? -12 : 12)} y={(Y(worst.cost) + Y(worst.gain)) / 2} textAnchor={worstRight ? "end" : "start"}>
              {ratio(ratioBps)} at +{Math.round(worst.p)}%: margin {usdCompact(margin, true)}
            </text>
          )}
        </>
      )}
      <text className="lbl-strong" x={X(last.p) - 10} y={Y(last.cost) - 12} textAnchor="end">{narrow ? "cost" : "cost to make and hold"}</text>
      <text x={X(last.p) - 10} y={Y(last.gain) + (last.gain >= last.cost ? 26 : 34)} textAnchor="end">gain</text>
    </svg>
  );
}

export function LoadChart({ computed, ratioBps }: { computed: Computed; ratioBps: string }) {
  const feasible = computed.moves.filter((m) => !m.refused);
  if (feasible.length === 0) return null;
  const pts = feasible.map((m) => ({ p: m.x * 100, cost: m.costUsd, gain: Math.max(0, m.gainUsd) }));
  const maxPush = Math.max(50, ...computed.moves.map((m) => m.x * 100));
  const worst = computed.worst;
  const label = worst
    ? `Cost against gain for each push from +1% to +${Math.round(maxPush)}%; the worst ratio is ${ratio(ratioBps)} at +${Math.round(worst.x * 100)}%, where the push costs ${usdCompact(worst.costUsd)} and pays ${usdCompact(Math.max(0, worst.gainUsd))}`
    : "Cost against gain for each push";
  return (
    <figure className="chart-fig">
      <Plot g={WIDE} pts={pts} computed={computed} ratioBps={ratioBps} label={label} />
      <Plot g={NARROW} pts={pts} computed={computed} ratioBps={ratioBps} label={label} />
      <figcaption>Load against indentation: the cost to make and hold each push, against what it pays · computed by Brinell</figcaption>
    </figure>
  );
}
