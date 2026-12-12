// Status is always a word as well as a color.
import { Status } from "@brinell/engine";
import { isUnbounded, ratio, tokens } from "@/lib/format";

export function StatusWord({ status, stale }: { status: Status; stale: boolean }) {
  if (stale) return <span className="status st-stale"><span className="mark mark-open" aria-hidden="true" />Stale</span>;
  switch (status) {
    case Status.Safe:
      return <span className="status st-safe"><span className="mark" aria-hidden="true" />Safe</span>;
    case Status.Unsafe:
      return <span className="status st-unsafe"><span className="mark" aria-hidden="true" />Unsafe</span>;
    case Status.UnderReview:
      return <span className="status st-review"><span className="mark" aria-hidden="true" />Under review</span>;
    default:
      return <span>Not pool-priced</span>;
  }
}

/** The reading: cost ÷ gain, in the status color. */
export function Reading({ status, stale, ratioBps, as: Tag = "p" }: { status: Status; stale: boolean; ratioBps: string; as?: "p" | "span" }) {
  if (status === Status.NotPoolPriced) return <Tag className="reading na">n/a</Tag>;
  if (status === Status.UnderReview) return <Tag className="reading na">withheld</Tag>;
  const cls = stale ? "reading is-stale" : status === Status.Unsafe ? "reading unsafe" : "reading";
  return <Tag className={cls}>{ratio(ratioBps)}</Tag>;
}

/** A 2 px track as wide as the larger of the safe cap and today's cap; the deposited fill, the cap tick and the safe cap's lit mark. */
export function CapScale({ safeCap, cap, deposited, decimals }: { safeCap: string; cap: string | null; deposited: string | null; decimals: number }) {
  if (isUnbounded(safeCap) || cap == null) return null;
  const s = Number(BigInt(safeCap));
  const c = Number(BigInt(cap));
  const d = deposited == null ? 0 : Number(BigInt(deposited));
  const full = Math.max(s, c, d, 1);
  const pc = (x: number) => `${((x / full) * 100).toFixed(1)}%`;
  const label = `Safe cap ${tokens(safeCap, decimals)}, cap ${tokens(cap, decimals)}${deposited == null ? "" : `, deposited ${tokens(deposited, decimals)}`}`;
  return (
    <div className="capscale" style={{ ["--dep" as string]: pc(d), ["--cap" as string]: `calc(${pc(c)} - 2px)` }} role="img" aria-label={label}>
      <span className="dep" />
      <span className="cap" />
      <span className="end" style={s < full ? { right: "auto", left: `calc(${pc(s)} - 2px)` } : undefined} />
    </div>
  );
}
