// Number and time formats from the design system: "$412,000", "−$316,000", "4.29×", "18.4M", "4 min ago".

const MINUS = "−";
const U64_MAX = (1n << 64n) - 1n;

export const isUnbounded = (x: string | bigint) => BigInt(x) === U64_MAX;

/** Money from micro-USD. Under a million in full dollars; above, in millions to two decimals. */
export function usd(microUsd: string | bigint): string {
  const v = Number(BigInt(microUsd)) / 1e6;
  const sign = v < 0 ? MINUS : "";
  const a = Math.abs(v);
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(2)}M`;
  return `${sign}$${Math.round(a).toLocaleString("en-US")}`;
}

/** Whole dollars, as the ladder shows them. */
export function usdWhole(v: number): string {
  const sign = v < 0 ? MINUS : "";
  const a = Math.abs(v);
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(2)}M`;
  return `${sign}$${Math.round(a).toLocaleString("en-US")}`;
}

/** Axis and chart labels: "$1.33M", "$90K", "$1,526". `signed` keeps a minus sign for negative values. */
export function usdCompact(v: number, signed = false): string {
  const sign = signed && v < 0 ? MINUS : "";
  const a = Math.abs(v);
  if (a >= 1e6) return `${sign}$${+(a / 1e6).toFixed(2)}M`;
  if (a >= 1e4) return `${sign}$${Math.round(a / 1e3)}K`;
  return `${sign}$${Math.round(a).toLocaleString("en-US")}`;
}

/** Cost ÷ gain from basis points: "4.29×"; u64::MAX (no feasible move) reads "∞". */
export function ratio(bps: string | bigint): string {
  if (isUnbounded(bps)) return "∞";
  const v = Number(BigInt(bps)) / 10_000;
  // Below 0.01× two decimals would read 0.00×: keep two significant figures instead.
  if (v > 0 && v < 0.01) return `${v.toPrecision(2)}×`;
  return `${v >= 10 ? v.toFixed(1) : v.toFixed(2)}×`;
}

/** Token amounts from base units, compact: "27.5M", "950K", "1,204". u64::MAX reads "unbounded". */
export function tokens(base: string | bigint, decimals: number): string {
  if (isUnbounded(base)) return "unbounded";
  const v = Number(BigInt(base)) / 10 ** decimals;
  if (v >= 1e9) return `${(v / 1e9).toFixed(1)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e4) return `${(v / 1e3).toFixed(0)}K`;
  return v.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

export const slot = (s: string | bigint | number) => Number(s).toLocaleString("en-US");

/** "4 min ago", "7 h 12 min ago", "just now". */
export function age(seconds: number): string {
  if (seconds < 60) return "just now";
  const m = Math.floor(seconds / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} h ${String(m % 60).padStart(2, "0")} min ago`;
  return `${Math.floor(h / 24)} days ago`;
}

/** "1 h 55 min" for a hold time. */
export function duration(seconds: number): string {
  const m = Math.round(seconds / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}

export const price = (p: number) => `$${p >= 1 ? p.toFixed(4) : p.toPrecision(4)}`;
export const pct = (bps: number) => `${(bps / 100).toFixed(2)}%`;
/** A time of day in UTC: "14:01 UTC". */
export const utc = (t: number) => new Date(t * 1000).toISOString().slice(11, 16) + " UTC";
/** "13 Dec, 14:02 UTC" */
export const utcDay = (t: number) => `${new Date(t * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}, ${utc(t)}`;
export const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
export const explorerTx = (sig: string, cluster: "devnet" | "mainnet" = "devnet") =>
  `https://explorer.solana.com/tx/${sig}${cluster === "devnet" ? "?cluster=devnet" : ""}`;
export const explorerAddress = (a: string, cluster: "devnet" | "mainnet" = "devnet") =>
  `https://explorer.solana.com/address/${a}${cluster === "devnet" ? "?cluster=devnet" : ""}`;

/** Like usdCompact, with billions: "$1.01B". */
export const usdBig = (v: number, signed = false): string => (Math.abs(v) >= 1e9 ? `${signed && v < 0 ? MINUS : ""}$${(Math.abs(v) / 1e9).toFixed(2)}B` : usdCompact(v, signed));
