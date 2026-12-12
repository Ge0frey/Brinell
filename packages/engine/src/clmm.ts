// Concentrated-liquidity swap maths (Orca Whirlpool, Raydium CLMM): Q64.64 square-root prices,
// ticks at 1.0001^i, fees taken from the input. Integer maths throughout, so every run is exact
// and reproducible.

export const Q64 = 1n << 64n;
const MAX_U256 = (1n << 256n) - 1n;
export const MIN_TICK = -443636;
export const MAX_TICK = 443636;
export const FEE_DENOMINATOR = 1_000_000n;

/** A pool's state as read from chain, with the initialized ticks over the range a swap may reach. */
export interface ClmmPool {
  sqrtPriceX64: bigint;
  liquidity: bigint;
  tickCurrent: number;
  /** Fee on the input, in millionths (Orca feeRate, Raydium tradeFeeRate). */
  feeRate: number;
  /** Initialized ticks, sorted ascending. */
  ticks: { index: number; liquidityNet: bigint }[];
  /** The tick range the ticks above cover; a swap past it is reported as out of range. */
  coveredFrom: number;
  coveredTo: number;
}

// Tick → √price, the Uniswap v3 bit decomposition in Q128, returned in Q64.64 (rounded up).
const TICK_FACTORS: [number, bigint][] = [
  [0x2, 0xfff97272373d413259a46990580e213an],
  [0x4, 0xfff2e50f5f656932ef12357cf3c7fdccn],
  [0x8, 0xffe5caca7e10e4e61c3624eaa0941cd0n],
  [0x10, 0xffcb9843d60f6159c9db58835c926644n],
  [0x20, 0xff973b41fa98c081472e6896dfb254c0n],
  [0x40, 0xff2ea16466c96a3843ec78b326b52861n],
  [0x80, 0xfe5dee046a99a2a811c461f1969c3053n],
  [0x100, 0xfcbe86c7900a88aedcffc83b479aa3a4n],
  [0x200, 0xf987a7253ac413176f2b074cf7815e54n],
  [0x400, 0xf3392b0822b70005940c7a398e4b70f3n],
  [0x800, 0xe7159475a2c29b7443b29c7fa6e889d9n],
  [0x1000, 0xd097f3bdfd2022b8845ad8f792aa5825n],
  [0x2000, 0xa9f746462d870fdf8a65dc1f90e061e5n],
  [0x4000, 0x70d869a156d2a1b890bb3df62baf32f7n],
  [0x8000, 0x31be135f97d08fd981231505542fcfa6n],
  [0x10000, 0x9aa508b5b7a84e1c677de54f3e99bc9n],
  [0x20000, 0x5d6af8dedb81196699c329225ee604n],
  [0x40000, 0x2216e584f5fa1ea926041bedfe98n],
  [0x80000, 0x48a170391f7dc42444e8fa2n],
];

export function sqrtPriceAtTick(tick: number): bigint {
  if (!Number.isInteger(tick) || tick < MIN_TICK || tick > MAX_TICK) throw new RangeError(`tick ${tick} out of range`);
  const abs = Math.abs(tick);
  let ratio = abs & 0x1 ? 0xfffcb933bd6fad37aa2d162d1a594001n : 1n << 128n;
  for (const [bit, f] of TICK_FACTORS) if (abs & bit) ratio = (ratio * f) >> 128n;
  if (tick > 0) ratio = MAX_U256 / ratio;
  return (ratio >> 64n) + (ratio % Q64 === 0n ? 0n : 1n);
}

/** Largest tick whose √price is at or below `sqrtPriceX64`. */
export function tickAtSqrtPrice(sqrtPriceX64: bigint): number {
  let lo = MIN_TICK;
  let hi = MAX_TICK;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (sqrtPriceAtTick(mid) <= sqrtPriceX64) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Price of token A in token B, in raw base units, from a Q64.64 √price. */
export function priceFromSqrt(sqrtPriceX64: bigint): number {
  const s = Number(sqrtPriceX64) / Number(Q64);
  return s * s;
}

/** Q64.64 √price for a raw price (B per A), rounded down. */
export function sqrtFromPrice(price: number): bigint {
  return BigInt(Math.floor(Math.sqrt(price) * Number(Q64)));
}

const divCeil = (a: bigint, b: bigint) => (a + b - 1n) / b;

// Token amounts between two √prices at liquidity L (lower < upper).
const amountA = (L: bigint, lower: bigint, upper: bigint, roundUp: boolean) => {
  const num = L * (upper - lower) * Q64;
  const den = upper * lower;
  return roundUp ? divCeil(num, den) : num / den;
};
const amountB = (L: bigint, lower: bigint, upper: bigint, roundUp: boolean) => {
  const num = L * (upper - lower);
  return roundUp ? divCeil(num, Q64) : num / Q64;
};

export type Direction = "BtoA" | "AtoB"; // BtoA pays B and receives A, so the price (B per A) rises

export interface SwapResult {
  /** Input paid, fees included. */
  amountIn: bigint;
  amountOut: bigint;
  fee: bigint;
  sqrtPriceX64: bigint;
  liquidity: bigint;
  ticksCrossed: number;
  /** True when the swap ran past the ticks read from chain; the result is then a lower bound. */
  outOfRange: boolean;
}

interface Limit {
  targetSqrt?: bigint; // stop at this √price
  amountIn?: bigint; // or spend exactly this input (fees included)
}

function swap(pool: ClmmPool, dir: Direction, limit: Limit): SwapResult {
  const up = dir === "BtoA";
  const fee = BigInt(pool.feeRate);
  const ticks = pool.ticks;
  let s = pool.sqrtPriceX64;
  let L = pool.liquidity;
  let paid = 0n;
  let got = 0n;
  let feePaid = 0n;
  let crossed = 0;
  let remaining = limit.amountIn;
  const done = (outOfRange: boolean): SwapResult => ({
    amountIn: paid, amountOut: got, fee: feePaid, sqrtPriceX64: s, liquidity: L, ticksCrossed: crossed, outOfRange,
  });
  // The next initialized tick in the direction of travel.
  let i = up ? ticks.findIndex((t) => t.index > pool.tickCurrent) : findLastIndex(ticks, (t) => t.index <= pool.tickCurrent);
  if (up && i === -1) i = ticks.length;
  const edge = sqrtPriceAtTick(up ? pool.coveredTo : pool.coveredFrom);

  for (;;) {
    const hasTick = up ? i < ticks.length : i >= 0;
    const boundary = hasTick ? sqrtPriceAtTick(ticks[i]!.index) : edge;
    const t = limit.targetSqrt;
    const limited = t !== undefined && (up ? t < boundary : t > boundary);
    const target = limited ? t! : boundary;
    const lower = up ? s : target;
    const upper = up ? target : s;
    let inNet = 0n;
    let out = 0n;
    if (L > 0n && upper > lower) {
      inNet = up ? amountB(L, lower, upper, true) : amountA(L, lower, upper, true);
      out = up ? amountA(L, lower, upper, false) : amountB(L, lower, upper, false);
    }
    if (remaining !== undefined) {
      const remNet = (remaining * (FEE_DENOMINATOR - fee)) / FEE_DENOMINATOR;
      if (remNet < inNet) {
        // The input runs out inside this step.
        const next = up ? s + (remNet * Q64) / L : divCeil(L * s * Q64, L * Q64 + remNet * s);
        const lo = up ? s : next;
        const hi = up ? next : s;
        got += up ? amountA(L, lo, hi, false) : amountB(L, lo, hi, false);
        paid += remaining;
        feePaid += remaining - remNet;
        s = next;
        return done(false);
      }
    }
    const stepFee = inNet === 0n ? 0n : divCeil(inNet * fee, FEE_DENOMINATOR - fee);
    paid += inNet + stepFee;
    feePaid += stepFee;
    got += out;
    if (remaining !== undefined) remaining -= inNet + stepFee;
    s = target;
    if (limited) return done(false);
    if (!hasTick) return done(true);
    const net = ticks[i]!.liquidityNet;
    L = up ? L + net : L - net;
    if (L < 0n) throw new Error("liquidity went negative: tick data is inconsistent");
    crossed++;
    i = up ? i + 1 : i - 1;
    if (remaining === 0n) return done(false);
  }
}

function findLastIndex<T>(arr: T[], pred: (t: T) => boolean): number {
  for (let k = arr.length - 1; k >= 0; k--) if (pred(arr[k]!)) return k;
  return -1;
}

/** Swap until the pool's √price reaches `targetSqrtPriceX64`. */
export function swapToSqrtPrice(pool: ClmmPool, targetSqrtPriceX64: bigint): SwapResult {
  const dir: Direction = targetSqrtPriceX64 > pool.sqrtPriceX64 ? "BtoA" : "AtoB";
  return swap(pool, dir, { targetSqrt: targetSqrtPriceX64 });
}

/** Spend exactly `amountIn` (fees included) in direction `dir`. */
export function swapExactIn(pool: ClmmPool, dir: Direction, amountIn: bigint): SwapResult {
  return swap(pool, dir, { amountIn });
}

/** The pool after a swap: same ticks, new √price, tick and liquidity. */
export function afterSwap(pool: ClmmPool, r: SwapResult): ClmmPool {
  return { ...pool, sqrtPriceX64: r.sqrtPriceX64, liquidity: r.liquidity, tickCurrent: tickAtSqrtPrice(r.sqrtPriceX64) };
}

/**
 * Round trip: move the price of A (in B) by factor (1 + x), then sell back everything received.
 * Returns the input token lost, in the input token's raw units, with both legs' fees.
 */
export function roundTrip(pool: ClmmPool, x: number) {
  const target = sqrtFromPrice(priceFromSqrt(pool.sqrtPriceX64) * (1 + x));
  const push = swapToSqrtPrice(pool, target);
  const dir: Direction = target > pool.sqrtPriceX64 ? "AtoB" : "BtoA"; // the unwind sells back what the push bought
  const unwind = swapExactIn(afterSwap(pool, push), dir, push.amountOut);
  return { push, unwind, loss: push.amountIn - unwind.amountOut, outOfRange: push.outOfRange || unwind.outOfRange };
}
