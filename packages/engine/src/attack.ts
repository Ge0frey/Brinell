// The attack cost, what it takes to make a reserve read a higher price, and the gain, what that price lets an attacker borrow and keep;
// then the verdict, the margin and the safe cap. Pure functions of ReportInputs.
import { cpmmArbitrageLoss } from "./cpmm.ts";
import { sourceRoundTrip, type RoundTrip } from "./depth.ts";
import { OracleKind, Status, U64_MAX, type ReportFigures, type ReportInputs, type StoredScopeEntry } from "./report.ts";
import { chainPrice, type GuardNode } from "./scope-guards.ts";
import { MIN_SAMPLE_GAP_S, TWAP_PERIOD_S, emaAfter, emaAlpha, samplesToReach } from "./twap.ts";

export const ENGINE_VERSION = 1;
/** Without a heuristic bound, moves are searched up to +300% and spikes up to 4× the price. */
export const UNBOUNDED_MAX_MOVE = 3;
/** The ladder's fixed pushes; the fourth row is the heuristic maximum. */
export const LADDER_PUSHES = [0.1, 0.25, 0.5];
/** Spike levels searched, geometric from P0 to the top of the search. */
const SPIKE_LEVELS = 60;
const EPS = 1e-9;

/**
 * Why a push can't make the reserve read its price: a Scope guard, klend's heuristic bound, or klend's TWAP check
 * against an average the pool doesn't feed.
 */
export type Refusal = "scope" | "heuristic" | "twap" | null;

/** How the attacker gets the TWAP to accept the pushed price. */
export interface Hold {
  path: "none" | "steady" | "spikes";
  /** Scope samples needed, one every 30 s. */
  samples: number;
  seconds: number;
  /** Spikes: the level each sample is pushed to, relative to P0. */
  spikeLevel: number | null;
  /** Steady: arbitrage drained from the other pools, and outside selling absorbed. */
  leakUsd: number;
  flowUsd: number;
  /** Spikes: one round trip to the spike level per sample. */
  spikesUsd: number;
  costUsd: number;
}

export interface Move {
  /** The push on the reserve's price: 0.25 is +25%. */
  x: number;
  /** The price the reserve reads, USD. */
  read: number;
  refused: Refusal;
  /** The source pool's round trip at the push. */
  srcUsd: number;
  pushUsd: number;
  outOfRange: boolean;
  hold: Hold;
  costUsd: number;
  /** The gain at the attacker's best deposit within the headroom. */
  gainUsd: number;
  depositTokens: number;
  borrowedUsd: number;
  profitUsd: number;
  pays: boolean;
}

export interface LadderEntry {
  label: string;
  note: "heuristic max" | "the worst move" | "no heuristic bound" | null;
  move: Move;
  worst: boolean;
}

export interface Computed {
  figures: ReportFigures;
  p0: number;
  headroomTokens: number;
  /** Every move searched: a 1% grid plus the ladder's pushes and the heuristic maximum. */
  moves: Move[];
  ladder: LadderEntry[];
  worst: Move | null;
  safeCapTokens: number | null;
  /** The largest push the heuristic bound allows, or null when none is set. */
  heuristicMaxX: number | null;
}

const NO_HOLD: Hold = { path: "none", samples: 0, seconds: 0, spikeLevel: null, leakUsd: 0, flowUsd: 0, spikesUsd: 0, costUsd: 0 };

interface Mode {
  ltv: number;
  /** Lowest borrow factor first: what can be borrowed (USD) and its borrow factor. */
  lines: { capUsd: number; bf: number }[];
}

export class Model {
  readonly p0: number;
  readonly chain: GuardNode[];
  readonly twapOn: boolean;
  readonly twapExternal: boolean;
  readonly alpha: number;
  readonly divergence: number;
  readonly heuristicMaxX: number | null;
  readonly maxX: number;
  readonly headroomTokens: number;
  readonly totalDeposits: bigint;
  private readonly modes: Mode[];
  private readonly spikeLevels: number[];
  private readonly rtCache = new Map<string, RoundTrip>();

  constructor(readonly inputs: ReportInputs) {
    if (!inputs.scope) throw new Error("the reserve reads no Scope chain");
    this.p0 = inputs.scope.priceNow;
    this.chain = inputs.scope.chain as GuardNode[];
    const ti = inputs.tokenInfo;
    this.twapOn = ti.twap !== "off" && ti.twap !== "external" && ti.maxTwapDivergenceBps > 0;
    this.twapExternal = ti.twap === "external" && ti.maxTwapDivergenceBps > 0;
    this.alpha = this.twapOn ? emaAlpha(TWAP_PERIOD_S[ti.twap as keyof typeof TWAP_PERIOD_S], MIN_SAMPLE_GAP_S) : 1;
    this.divergence = ti.maxTwapDivergenceBps / 10_000;
    this.heuristicMaxX = ti.heuristicUpper != null ? ti.heuristicUpper / this.p0 - 1 : null;
    this.maxX = this.heuristicMaxX != null ? Math.max(0, this.heuristicMaxX) : UNBOUNDED_MAX_MOVE;
    const r = inputs.reserve;
    const limit = BigInt(r.depositLimit);
    this.totalDeposits = BigInt(r.totalDeposits);
    const scale = 10 ** r.decimals;
    // klend refuses a deposit that takes the supply past the limit: 0 closes deposits, u64::MAX means no cap.
    this.headroomTokens = limit === U64_MAX ? Infinity : limit > this.totalDeposits ? Number(limit - this.totalDeposits) / scale : 0;
    this.modes = buildModes(inputs);
    const top = 1 + this.maxX;
    this.spikeLevels = Array.from({ length: SPIKE_LEVELS }, (_, i) => top ** ((i + 1) / SPIKE_LEVELS)).filter((l) => !this.refusal(l - 1));
  }

  /** The source pool's round trip at a factor k on the reserve's price, cached. */
  roundTrip(k: number): RoundTrip {
    const key = k.toFixed(8);
    let rt = this.rtCache.get(key);
    if (!rt) {
      if (!this.inputs.sourcePool) throw new Error("no source pool in the inputs");
      rt = sourceRoundTrip(this.inputs.sourcePool, k);
      this.rtCache.set(key, rt);
    }
    return rt;
  }

  /**
   * Whether the reserve can read P0·(1+x). Scope's guards act first, when the price is refreshed; klend's heuristic
   * bound only sees a price Scope let through.
   */
  refusal(x: number): Refusal {
    const base = chainPrice(this.chain, 1);
    const pushed = chainPrice(this.chain, 1 + x);
    if (base == null || pushed == null || pushed / base < (1 + x) * (1 - EPS)) return "scope";
    if (this.heuristicMaxX != null && x > this.heuristicMaxX + EPS) return "heuristic";
    // The TWAP is an average the pool doesn't feed: a price further from it than the limit is refused, however long held.
    if (this.twapExternal && x > this.divergence + EPS) return "twap";
    return null;
  }

  /** The cheapest way past the TWAP check (the cost's hold term): a steady hold at the pushed price, or 30 s spikes. */
  hold(x: number): Hold {
    if (!this.twapOn) return NO_HOLD;
    const d = this.divergence;
    const need = (1 + x) / (1 + d);
    if (need <= 1) return NO_HOLD;
    const a = this.alpha;
    // Steady: the pool sits at P0·(1+x) while arbitrage and outside sellers trade against it.
    const n = samplesToReach(1 + x, need, a);
    const seconds = n * MIN_SAMPLE_GAP_S;
    const leakUsd = this.inputs.otherPools.reduce((s, p) => s + cpmmArbitrageLoss(p.otherSideUsd, 1 + x), 0);
    const flowUsd = (this.inputs.flow?.sellUsdPerSecond ?? 0) * seconds * x;
    let best: Hold = { path: "steady", samples: n, seconds, spikeLevel: null, leakUsd, flowUsd, spikesUsd: 0, costUsd: leakUsd + flowUsd };
    // Spikes: each sample is pushed to a level inside one bundle and unwound, so nothing trades against it.
    for (const level of [1 + x, ...this.spikeLevels]) {
      if (level <= need) continue;
      const m = samplesToReach(level, need, a);
      if (!Number.isFinite(m) || emaAfter(level, m, a) > (1 + x) / (1 - d)) continue; // overshoots the band
      const cost = m * this.roundTrip(level).lossUsd;
      if (cost < best.costUsd) {
        best = { path: "spikes", samples: m, seconds: m * MIN_SAMPLE_GAP_S, spikeLevel: level, leakUsd: 0, flowUsd: 0, spikesUsd: cost, costUsd: cost };
      }
    }
    return best;
  }

  /** The gain at a deposit of D tokens: the best borrowing mode, minus what the tokens cost at P0. */
  gainAt(x: number, depositTokens: number): { gainUsd: number; borrowedUsd: number } {
    let borrowed = 0;
    for (const m of this.modes) borrowed = Math.max(borrowed, fill(m, depositTokens * this.p0 * (1 + x) * m.ltv));
    return { gainUsd: borrowed - depositTokens * this.p0, borrowedUsd: borrowed };
  }

  /** The attacker's best deposit up to `maxTokens`: gain is concave in D, so its maximum is at a breakpoint. */
  bestGain(x: number, maxTokens: number): { gainUsd: number; borrowedUsd: number; depositTokens: number } {
    const candidates = new Set<number>([0]);
    if (Number.isFinite(maxTokens)) candidates.add(maxTokens);
    for (const m of this.modes) {
      let room = 0;
      for (const l of m.lines) {
        room += l.capUsd * l.bf;
        const d = room / (this.p0 * (1 + x) * m.ltv);
        if (d <= maxTokens) candidates.add(d);
      }
    }
    let best = { gainUsd: 0, borrowedUsd: 0, depositTokens: 0 };
    for (const d of candidates) {
      const g = this.gainAt(x, d);
      if (g.gainUsd > best.gainUsd) best = { ...g, depositTokens: d };
    }
    return best;
  }

  move(x: number): Move {
    const read = this.p0 * (1 + x);
    const refused = this.refusal(x);
    if (refused) {
      return { x, read, refused, srcUsd: 0, pushUsd: 0, outOfRange: false, hold: NO_HOLD, costUsd: 0, gainUsd: 0, depositTokens: 0, borrowedUsd: 0, profitUsd: 0, pays: false };
    }
    const rt = this.roundTrip(1 + x);
    const hold = this.hold(x);
    const costUsd = rt.lossUsd + hold.costUsd;
    const g = this.bestGain(x, this.headroomTokens);
    const profitUsd = g.gainUsd - costUsd;
    return {
      x, read, refused, srcUsd: rt.lossUsd, pushUsd: rt.pushUsd, outOfRange: rt.outOfRange, hold, costUsd,
      gainUsd: g.gainUsd, depositTokens: g.depositTokens, borrowedUsd: g.borrowedUsd, profitUsd, pays: profitUsd > 0,
    };
  }

  /** The smallest extra deposit at which some feasible move pays, or null when none ever does (the safe cap). */
  smallestPayingDeposit(moves: Move[]): number | null {
    let best: number | null = null;
    for (const mv of moves) {
      if (mv.refused) continue;
      const peak = this.bestGain(mv.x, Infinity);
      if (peak.gainUsd <= mv.costUsd) continue;
      // Gain rises with D up to the peak: bisect for where it first exceeds the cost.
      let lo = 0;
      let hi = peak.depositTokens;
      for (let i = 0; i < 100; i++) {
        const mid = (lo + hi) / 2;
        if (this.gainAt(mv.x, mid).gainUsd > mv.costUsd) hi = mid;
        else lo = mid;
      }
      if (best == null || lo < best) best = lo;
    }
    return best;
  }
}

function buildModes(inputs: ReportInputs): Mode[] {
  const min = (...v: bigint[]) => v.reduce((a, b) => (b < a ? b : a));
  const lines = (rows: ReportInputs["borrowables"], cap: (r: ReportInputs["borrowables"][number]) => bigint, bf?: number) =>
    rows
      .map((b) => {
        const tokens = min(BigInt(b.available), BigInt(b.borrowLimitLeft), cap(b));
        return { capUsd: tokens > 0n ? (Number(tokens) / 10 ** b.decimals) * b.priceUsd : 0, bf: bf ?? b.borrowFactorPct / 100 };
      })
      .filter((l) => l.capUsd > 0 && l.bf > 0)
      .sort((a, b) => a.bf - b.bf);
  const modes: Mode[] = [];
  const r = inputs.reserve;
  if (r.collateralOutsideGroups && r.ltvPct > 0) modes.push({ ltv: r.ltvPct / 100, lines: lines(inputs.borrowables, (b) => BigInt(b.outsideGroupsLeft)) });
  for (const g of r.groups) {
    if (g.ltvPct <= 0) continue;
    const debt = inputs.borrowables.filter((b) => b.reserve === g.debtReserve);
    // Inside an elevation group klend counts debt at face value: borrow factor 100%.
    modes.push({ ltv: g.ltvPct / 100, lines: lines(debt, () => BigInt(g.borrowLimitAgainst), 1) });
  }
  return modes;
}

/** Greedy borrowing for `room` USD of borrowing power, lowest borrow factor first. */
function fill(m: Mode, room: number): number {
  let borrowed = 0;
  for (const l of m.lines) {
    if (room <= 0) break;
    const b = Math.min(l.capUsd, room / l.bf);
    borrowed += b;
    room -= b * l.bf;
  }
  return borrowed;
}

const micro = (usd: number) => BigInt(Math.round(usd * 1e6));
const clampU64 = (v: bigint) => (v > U64_MAX ? U64_MAX : v < 0n ? 0n : v);

/** The moves searched: every 1% up to the bound, the ladder's pushes, and the heuristic maximum. */
export function searchGrid(maxX: number, heuristicMaxX: number | null): number[] {
  const xs = new Set<number>();
  for (let p = 1; p / 100 <= maxX + EPS; p++) xs.add(p / 100);
  for (const x of LADDER_PUSHES) xs.add(x);
  if (heuristicMaxX != null && heuristicMaxX > 0) xs.add(heuristicMaxX);
  return [...xs].sort((a, b) => a - b);
}

export function oracleKindOf(inputs: ReportInputs, clamped: boolean): OracleKind {
  if (!inputs.scope || !inputs.scope.chain.some(hasPool)) return OracleKind.NotPoolPriced;
  if (clamped) return OracleKind.ScopePoolClamped;
  switch (inputs.sourcePool?.dex) {
    case "orca":
      return OracleKind.ScopeOrcaWhirlpool;
    case "raydium":
      return OracleKind.ScopeRaydiumClmm;
    case "meteora":
      return OracleKind.ScopeMeteoraDlmm;
    case "saber":
      return OracleKind.SwitchboardStableSwap;
    case "cpmm":
      return OracleKind.ScopeConstantProduct;
    default:
      throw new Error("a pool-priced chain needs its source pool in the inputs");
  }
}

const hasPool = (e: StoredScopeEntry): boolean => !!e.pool || e.sources.some(hasPool);

/** The cost, the gain and the verdict for one set of inputs. */
export function computeReport(inputs: ReportInputs, slot: bigint): Computed {
  const currentCap = BigInt(inputs.reserve.depositLimit);
  const unbounded = (status: Status, kind: OracleKind): Computed => ({
    figures: { status, oracleKind: kind, worstMoveBps: 0, costUsdMicro: 0n, gainUsdMicro: 0n, marginUsdMicro: 0n, ratioBps: U64_MAX, safeCap: U64_MAX, currentCap, slot, engineVersion: ENGINE_VERSION },
    p0: inputs.scope?.priceNow ?? 0, headroomTokens: 0, moves: [], ladder: [], worst: null, safeCapTokens: null, heuristicMaxX: null,
  });
  if (!inputs.scope || !inputs.scope.chain.some(hasPool)) return unbounded(Status.NotPoolPriced, OracleKind.NotPoolPriced);

  const model = new Model(inputs);
  const xs = searchGrid(model.maxX, model.heuristicMaxX);
  // Refused moves never touch the source pool, so a chain that refuses every push needs no depth.
  const moves = xs.map((x) => model.move(x));
  const feasible = moves.filter((m) => !m.refused);
  // Clamped: Scope's guards, not only the heuristic bound, stop every push.
  const clamped = feasible.length === 0 && moves.some((m) => m.refused === "scope");
  const kind = oracleKindOf(inputs, clamped);
  if (feasible.length === 0) {
    return { ...unbounded(Status.Safe, kind), p0: model.p0, headroomTokens: model.headroomTokens, moves, ladder: ladder(moves, null, model.heuristicMaxX), heuristicMaxX: model.heuristicMaxX };
  }
  const worst = feasible.reduce<Move | null>((w, m) => (w == null || m.profitUsd > w.profitUsd ? m : w), null);
  const safeD = model.smallestPayingDeposit(feasible);
  const scale = 10 ** inputs.reserve.decimals;
  const safeCap = safeD == null ? U64_MAX : clampU64(model.totalDeposits + BigInt(Math.floor(safeD * scale)));
  const gainMicro = worst ? micro(Math.max(0, worst.gainUsd)) : 0n;
  const figures: ReportFigures = worst
    ? {
        status: worst.pays ? Status.Unsafe : Status.Safe,
        oracleKind: kind,
        worstMoveBps: Math.round(worst.x * 10_000),
        costUsdMicro: micro(worst.costUsd),
        gainUsdMicro: gainMicro,
        marginUsdMicro: micro(-worst.profitUsd),
        // Cost over gain; when no push gains anything the ratio has nothing to divide by, as with no feasible push.
        ratioBps: gainMicro === 0n ? U64_MAX : clampU64((micro(worst.costUsd) * 10_000n) / gainMicro),
        safeCap,
        currentCap,
        slot,
        engineVersion: ENGINE_VERSION,
      }
    : unbounded(Status.Safe, kind).figures;

  return { figures, p0: model.p0, headroomTokens: model.headroomTokens, moves, ladder: ladder(moves, worst, model.heuristicMaxX), worst, safeCapTokens: safeD, heuristicMaxX: model.heuristicMaxX };
}

/** Four rows: +10%, +25%, +50%, then the heuristic maximum, or the worst move when no bound is set. */
function ladder(moves: Move[], worst: Move | null, heuristicMaxX: number | null): LadderEntry[] {
  const at = (x: number) => moves.find((m) => Math.abs(m.x - x) < EPS)!;
  const rows: LadderEntry[] = LADDER_PUSHES.map((x) => ({ label: `+${Math.round(x * 100)}%`, note: null, move: at(x), worst: false }));
  if (heuristicMaxX != null && heuristicMaxX > 0) {
    rows.push({ label: `+${(heuristicMaxX * 100).toFixed(1)}%`, note: "heuristic max", move: at(heuristicMaxX), worst: false });
  } else if (worst && !LADDER_PUSHES.some((x) => Math.abs(x - worst.x) < EPS)) {
    rows.push({ label: `+${Math.round(worst.x * 100)}%`, note: "the worst move", move: worst, worst: false });
  } else {
    const last = moves[moves.length - 1]!;
    rows.push({ label: `+${Math.round(last.x * 100)}%`, note: "no heuristic bound", move: last, worst: false });
  }
  rows.sort((a, b) => a.move.x - b.move.x);
  // The worst move is lit on the ladder when it is one of the rows.
  for (const r of rows) r.worst = !!worst && Math.abs(r.move.x - worst.x) < EPS;
  return rows;
}
