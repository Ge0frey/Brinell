// Load against indentation: what each push costs to hold, against what it pays.
import type { LadderRow } from "@brinell/collect";
import { ratio, usdWhole } from "@/lib/format";

const L = 96, R = 1160, T = 28, B = 352;

export function LoadChart({ rows, ratioBps, heuristicPct }: { rows: LadderRow[]; ratioBps: string; heuristicPct: number | null }) {
  const maxPush = Math.max(50, ...rows.map((r) => r.pushPct));
  const pts = rows.map((r) => ({ p: r.pushPct, cost: r.spotCostUsd + r.holdCostUsd, gain: r.gainUsd, worst: r.worst }));
  const top = Math.max(...pts.map((q) => Math.max(q.cost, q.gain)));
  const unit = top > 2e6 ? 1e6 : 1e3;
  const stepRaw = top / 3 / unit;
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500].find((s) => s >= stepRaw) ?? 1000;
  const yMax = step * 3 * unit;
  const X = (p: number) => L + (p / maxPush) * (R - L);
  const Y = (v: number) => B - (v / yMax) * (B - T);
  const path = (k: "cost" | "gain") => "M " + [{ p: 0, cost: 0, gain: 0 }, ...pts].map((q) => `${X(q.p).toFixed(1)} ${Y(q[k]).toFixed(1)}`).join(" L ");
  const worst = pts.find((q) => q.worst);
  const fmtAxis = (v: number) => (v === 0 ? "$0" : `$${v / unit}${unit === 1e6 ? "M" : "K"}`);
  const label = worst
    ? `Cost against gain for each push; the worst ratio is ${ratio(ratioBps)} at +${worst.p}%, where the push costs ${usdWhole(worst.cost)} and pays ${usdWhole(worst.gain)}`
    : "Cost against gain for each push";
  const marginK = worst ? `${worst.cost - worst.gain < 0 ? "−" : ""}$${Math.round(Math.abs(worst.cost - worst.gain) / 1000)}K` : "";
  return (
    <figure className="chart-fig">
      <svg viewBox="0 0 1200 420" className="lic" role="img" aria-label={label}>
        {heuristicPct != null && heuristicPct < maxPush && (
          <>
            <rect className="refused" x={X(heuristicPct)} y={T} width={X(maxPush) - X(heuristicPct)} height={B - T} />
            <line className="bound" x1={X(heuristicPct)} x2={X(heuristicPct)} y1={T} y2={B} />
            <text x={X(heuristicPct) + 12} y={T + 18}>refused above +{heuristicPct}%: the heuristic bound</text>
          </>
        )}
        {[0, 1, 2, 3].map((i) => (
          <g key={i}>
            <line className={i === 0 ? "axis" : "grid"} x1={L} x2={R} y1={Y(i * step * unit)} y2={Y(i * step * unit)} />
            <text x={L - 14} y={Y(i * step * unit) + 4} textAnchor="end">{fmtAxis(i * step * unit)}</text>
          </g>
        ))}
        {[0, 10, 20, 30, 40, 50].filter((p) => p <= maxPush).map((p) => (
          <text key={p} x={X(p)} y={B + 26} textAnchor="middle">{p === 0 ? "0" : `+${p}%`}</text>
        ))}
        <text x={R} y={B + 50} textAnchor="end">push on the price the reserve reads →</text>
        <path className="cost" d={path("cost")} />
        <path className="gain" d={path("gain")} />
        {pts.map((q) => <rect key={q.p} className="dot" x={X(q.p) - 4} y={Y(q.cost) - 4} width={8} height={8} />)}
        {worst && (
          <>
            <line className="gap" x1={X(worst.p)} x2={X(worst.p)} y1={Math.min(Y(worst.cost), Y(worst.gain)) + 8} y2={Math.max(Y(worst.cost), Y(worst.gain)) - 8} />
            <text className="lbl-strong" x={X(worst.p) + 12} y={(Y(worst.cost) + Y(worst.gain)) / 2}>{ratio(ratioBps)} at +{worst.p}%: margin {marginK}</text>
          </>
        )}
        {pts.length > 0 && (
          <>
            <text className="lbl-strong" x={X(pts.at(-1)!.p) - 10} y={Y(pts.at(-1)!.cost) + (pts.at(-1)!.cost > pts.at(-1)!.gain ? -12 : 34)} textAnchor="end">cost to hold</text>
            <text x={X(pts.at(-1)!.p) - 10} y={Y(pts.at(-1)!.gain) + (pts.at(-1)!.gain >= pts.at(-1)!.cost ? -12 : 34)} textAnchor="end">gain</text>
          </>
        )}
      </svg>
      <figcaption>Load against indentation: the cost to hold each push, against what it pays</figcaption>
    </figure>
  );
}
