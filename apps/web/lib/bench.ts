// The attack bench's data (SC2, SC4): every push the engine searched, with its cost, and the source pool's depth at
// each push. The gain depends on the cap, so it isn't precomputed: the bench re-runs the engine's own gain search in
// the browser on `kit`, the inputs with the pool and Coingecko data taken out (the gain never reads them).
import { Model, U64_MAX, type Computed, type ReportInputs } from "@brinell/engine";

export interface BenchData {
  token: string;
  decimals: number;
  p0: number;
  /** Every push searched, as a fraction: 0.25 is +25%. */
  xs: number[];
  refused: ("scope" | "heuristic" | "twap" | null)[];
  costUsd: number[];
  srcUsd: number[];
  holdUsd: number[];
  holdPath: ("none" | "steady" | "spikes")[];
  /** USD paid into the source pool to lift the price read to each push; null where it couldn't be read. */
  depthUsd: (number | null)[] | null;
  /** The push ran past the ticks or bins read from chain: its depth is a lower bound. */
  outOfRange: boolean[];
  depositsTokens: number;
  /** Today's cap in tokens; null when the reserve has no cap. */
  capTokens: number | null;
  /** The largest cap at which no push pays, in tokens; null when none ever does. */
  safeCapTokens: number | null;
  heuristicMaxX: number | null;
  /** The published reading, for the "matches the report" check at today's cap. */
  ratioBps: string;
  /** What the gain search reads: the reserve, its guards, its price chain and what can be borrowed. */
  kit: ReportInputs;
}

const cache = new Map<string, BenchData>();

/** The bench for one report's inputs and the engine's result on them; null when there is no push to draw. */
export function benchData(key: string, inputs: ReportInputs, computed: Computed): BenchData | null {
  const hit = cache.get(key);
  if (hit) return hit;
  if (!inputs.scope || computed.moves.length === 0) return null;
  const moves = computed.moves;
  const scale = 10 ** inputs.reserve.decimals;
  const deposits = Number(BigInt(inputs.reserve.totalDeposits)) / scale;
  const limit = BigInt(inputs.reserve.depositLimit);
  let depthUsd: (number | null)[] | null = null;
  const outOfRange = moves.map((m) => m.outOfRange);
  if (inputs.sourcePool) {
    const model = new Model(inputs);
    depthUsd = moves.map((m, i) => {
      if (!m.refused) return m.pushUsd;
      // A push the reserve refuses still has a depth: what it takes to move the pool that far.
      try {
        const rt = model.roundTrip(1 + m.x);
        outOfRange[i] = rt.outOfRange;
        return rt.pushUsd;
      } catch {
        return null;
      }
    });
  }
  const data: BenchData = {
    token: inputs.reserve.symbol,
    decimals: inputs.reserve.decimals,
    p0: computed.p0,
    xs: moves.map((m) => m.x),
    refused: moves.map((m) => m.refused),
    costUsd: moves.map((m) => m.costUsd),
    srcUsd: moves.map((m) => m.srcUsd),
    holdUsd: moves.map((m) => m.hold.costUsd),
    holdPath: moves.map((m) => m.hold.path),
    depthUsd,
    outOfRange,
    depositsTokens: deposits,
    capTokens: limit === U64_MAX ? null : Number(limit) / scale,
    safeCapTokens: computed.safeCapTokens == null ? null : deposits + computed.safeCapTokens,
    heuristicMaxX: computed.heuristicMaxX,
    ratioBps: computed.figures.ratioBps.toString(),
    kit: { ...inputs, sourcePool: null, otherPools: [], flow: null },
  };
  cache.set(key, data);
  if (cache.size > 50) cache.delete(cache.keys().next().value!);
  return data;
}
