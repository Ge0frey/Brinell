// Two-coin StableSwap (Curve's invariant, as in Saber): integer maths on raw amounts.
// The trade fee is taken from the output amount.

const N = 2n;

export interface StableSwapPool {
  amp: bigint;
  reserveIn: bigint;
  reserveOut: bigint;
  /** Trade fee as a fraction: numerator / denominator, taken from the output. */
  feeNumerator: bigint;
  feeDenominator: bigint;
}

/** The invariant D for balances x and y. */
export function computeD(amp: bigint, x: bigint, y: bigint): bigint {
  const sum = x + y;
  if (sum === 0n) return 0n;
  const ann = amp * N;
  let d = sum;
  for (let i = 0; i < 256; i++) {
    let dp = d;
    dp = (dp * d) / (x * N);
    dp = (dp * d) / (y * N);
    const prev = d;
    d = (d * (dp * N + sum * ann)) / (d * (ann - 1n) + dp * (N + 1n));
    if ((d > prev ? d - prev : prev - d) <= 1n) return d;
  }
  throw new Error("StableSwap D did not converge");
}

/** The other balance that keeps the invariant at D when one balance is x. */
export function computeY(amp: bigint, x: bigint, d: bigint): bigint {
  const ann = amp * N;
  let c = (d * d) / (x * N);
  c = (c * d) / (ann * N);
  const b = x + d / ann;
  let y = d;
  for (let i = 0; i < 256; i++) {
    const prev = y;
    y = (y * y + c) / (2n * y + b - d);
    if ((y > prev ? y - prev : prev - y) <= 1n) return y;
  }
  throw new Error("StableSwap y did not converge");
}

export interface StableSwapResult {
  amountOut: bigint;
  fee: bigint;
  reserveIn: bigint;
  reserveOut: bigint;
}

/** Swap `amountIn` of the input coin; returns the output after the trade fee and the new balances. */
export function stableSwapExactIn(pool: StableSwapPool, amountIn: bigint): StableSwapResult {
  const d = computeD(pool.amp, pool.reserveIn, pool.reserveOut);
  const y = computeY(pool.amp, pool.reserveIn + amountIn, d);
  const dy = pool.reserveOut - y;
  const fee = (dy * pool.feeNumerator) / pool.feeDenominator;
  const amountOut = dy - fee;
  return { amountOut, fee, reserveIn: pool.reserveIn + amountIn, reserveOut: pool.reserveOut - amountOut };
}

/**
 * Marginal price of the output coin in the input coin (how much input one more unit of output costs),
 * before fees: the ratio over a swap of one millionth of the input reserve.
 */
export function stableSwapSpotPrice(pool: StableSwapPool): number {
  const probe = pool.reserveIn / 1_000_000n || 1n;
  const d = computeD(pool.amp, pool.reserveIn, pool.reserveOut);
  const dy = pool.reserveOut - computeY(pool.amp, pool.reserveIn + probe, d);
  return Number(probe) / Number(dy);
}

/** Swap the reverse way: the pool seen from the other coin. */
export const reversed = (p: StableSwapPool): StableSwapPool => ({ ...p, reserveIn: p.reserveOut, reserveOut: p.reserveIn });
