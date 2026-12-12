// Meteora DLMM swap maths: bins of constant price (1 + binStep/10⁴)^id, Y per X in base units. Bins above the
// active one hold X, bins below hold Y, the active one both. A push that raises X's price buys every X up to the
// target bin; the fee is taken from the input. Prices are Q64.64 from a float power, amounts are integers.

const Q64 = 1n << 64n;
const FEE_DENOMINATOR = 1_000_000n;

export interface DlmmPool {
  binStep: number;
  activeId: number;
  /** id → balances, base units. */
  bins: Map<number, { x: bigint; y: bigint }>;
  /** Fee on the input, in millionths. */
  feeRate: number;
  coveredFrom: number;
  coveredTo: number;
}

export const binPriceQ64 = (binStep: number, id: number) => BigInt(Math.round((1 + binStep / 10_000) ** id * 2 ** 64));
export const binPrice = (binStep: number, id: number) => (1 + binStep / 10_000) ** id;

const divCeil = (a: bigint, b: bigint) => (a + b - 1n) / b;
const gross = (net: bigint, fee: number) => divCeil(net * FEE_DENOMINATOR, FEE_DENOMINATOR - BigInt(fee));

export interface DlmmPush {
  amountIn: bigint;
  amountOut: bigint;
  activeId: number;
  bins: Map<number, { x: bigint; y: bigint }>;
  outOfRange: boolean;
}

/**
 * Move the active bin by `steps` (positive: buy X with Y, raising X's price; negative: buy Y with X), taking every
 * unit of the bought token in the bins crossed.
 */
export function dlmmPushBins(pool: DlmmPool, steps: number): DlmmPush {
  const bins = new Map([...pool.bins].map(([id, b]) => [id, { ...b }]));
  const up = steps > 0;
  const target = pool.activeId + steps;
  let paidNet = 0n;
  let paid = 0n;
  let got = 0n;
  for (let id = pool.activeId; up ? id < target : id > target; id += up ? 1 : -1) {
    const b = bins.get(id);
    if (!b) continue;
    const p = binPriceQ64(pool.binStep, id);
    if (up && b.x > 0n) {
      const net = divCeil(b.x * p, Q64);
      paidNet += net;
      paid += gross(net, pool.feeRate);
      got += b.x;
      bins.set(id, { x: 0n, y: b.y + net });
    } else if (!up && b.y > 0n) {
      const net = divCeil(b.y * Q64, p);
      paidNet += net;
      paid += gross(net, pool.feeRate);
      got += b.y;
      bins.set(id, { x: b.x + net, y: 0n });
    }
  }
  const outOfRange = up ? target - 1 > pool.coveredTo : target + 1 < pool.coveredFrom;
  return { amountIn: paid, amountOut: got, activeId: target, bins, outOfRange };
}

/** Sell exactly `amountIn` (fee included) of X (`sellX`) or Y, walking bins from the active one. */
export function dlmmExactIn(pool: DlmmPool, sellX: boolean, amountIn: bigint): bigint {
  let remaining = (amountIn * (FEE_DENOMINATOR - BigInt(pool.feeRate))) / FEE_DENOMINATOR;
  let out = 0n;
  const step = sellX ? -1 : 1; // selling X lowers its price: walk down through bins holding Y
  for (let id = pool.activeId; remaining > 0n && id >= pool.coveredFrom - 1 && id <= pool.coveredTo + 1; id += step) {
    const b = pool.bins.get(id);
    if (!b) continue;
    const p = binPriceQ64(pool.binStep, id);
    if (sellX) {
      if (b.y === 0n) continue;
      const need = divCeil(b.y * Q64, p);
      if (remaining >= need) {
        out += b.y;
        remaining -= need;
      } else {
        out += (remaining * p) / Q64;
        remaining = 0n;
      }
    } else {
      if (b.x === 0n) continue;
      const need = divCeil(b.x * p, Q64);
      if (remaining >= need) {
        out += b.x;
        remaining -= need;
      } else {
        out += (remaining * Q64) / p;
        remaining = 0n;
      }
    }
  }
  return out;
}

/**
 * Move X's price (Y per X) by factor `k` (k > 1 raises it, k < 1 lowers it), then sell back everything received.
 * Returns the paid token lost, base units, fees both ways.
 */
export function dlmmRoundTrip(pool: DlmmPool, k: number) {
  const per = Math.log(1 + pool.binStep / 10_000);
  const steps = k >= 1 ? Math.max(1, Math.ceil(Math.log(k) / per - 1e-9)) : Math.min(-1, Math.floor(Math.log(k) / per + 1e-9));
  const push = dlmmPushBins(pool, steps);
  // The unwind sells back what the push bought, walking from the new active bin through the bins it filled.
  const back = dlmmExactIn({ ...pool, bins: push.bins, activeId: push.activeId }, steps > 0, push.amountOut);
  return { push, back, loss: push.amountIn - back, outOfRange: push.outOfRange };
}
