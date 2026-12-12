// Constant-product swap maths (x · y = k), in integers. The fee is taken from the input and leaves the pool, as in
// concentrated-liquidity pools, so a push and its unwind see the same curve.

export const CPMM_FEE_DENOMINATOR = 1_000_000n;

export interface CpmmPool {
  /** Balance of the token paid in, base units. */
  reserveIn: bigint;
  /** Balance of the token received, base units. */
  reserveOut: bigint;
  /** Fee on the input, in millionths. */
  feeRate: number;
}

export interface CpmmSwap {
  amountIn: bigint;
  amountOut: bigint;
  reserveIn: bigint;
  reserveOut: bigint;
}

const isqrt = (n: bigint): bigint => {
  if (n < 2n) return n;
  let x = BigInt(Math.floor(Math.sqrt(Number(n))));
  while (x * x > n) x--;
  while ((x + 1n) * (x + 1n) <= n) x++;
  return x;
};

const divCeil = (a: bigint, b: bigint) => (a + b - 1n) / b;

/** Spend exactly `amountIn` (fee included). */
export function cpmmExactIn(pool: CpmmPool, amountIn: bigint): CpmmSwap {
  const net = (amountIn * (CPMM_FEE_DENOMINATOR - BigInt(pool.feeRate))) / CPMM_FEE_DENOMINATOR;
  const amountOut = (pool.reserveOut * net) / (pool.reserveIn + net);
  return { amountIn, amountOut, reserveIn: pool.reserveIn + net, reserveOut: pool.reserveOut - amountOut };
}

/**
 * Swap until the received token's price, in the paid token, is `k` times what it is now (k > 1).
 * Net input reserveIn · (√k − 1), rounded up; the fee on top.
 */
export function cpmmPushTo(pool: CpmmPool, k: number): CpmmSwap {
  const SCALE = 10n ** 18n;
  const sqrtK = isqrt(BigInt(Math.round(k * 1e18)) * SCALE); // √k · 10^18
  const net = divCeil(pool.reserveIn * (sqrtK - SCALE), SCALE);
  const gross = divCeil(net * CPMM_FEE_DENOMINATOR, CPMM_FEE_DENOMINATOR - BigInt(pool.feeRate));
  return cpmmExactIn(pool, gross);
}

/** Push the price by k, then sell back everything received: the paid token lost, base units, fees both ways. */
export function cpmmRoundTrip(pool: CpmmPool, k: number) {
  const push = cpmmPushTo(pool, k);
  const unwind = cpmmExactIn(
    { reserveIn: push.reserveOut, reserveOut: push.reserveIn, feeRate: pool.feeRate },
    push.amountOut,
  );
  return { push, unwind, loss: push.amountIn - unwind.amountOut };
}

/**
 * The same round trip in closed form, in real numbers: net in R_in(√k − 1), gross net / (1 − f), out R_out(1 − 1/√k);
 * the unwind sells out · (1 − f) into (R_in√k, R_out/√k). The engine's integer result must match it to the cent.
 */
export function cpmmRoundTripClosedForm(reserveIn: number, reserveOut: number, feeRate: number, k: number): number {
  const f = feeRate / 1e6;
  const s = Math.sqrt(k);
  const gross = (reserveIn * (s - 1)) / (1 - f);
  const out = reserveOut * (1 - 1 / s);
  const net = out * (1 - f);
  const back = (reserveIn * s * net) / (reserveOut / s + net);
  return gross - back;
}

/**
 * What arbitrage drains from a constant-product pool while a price is held k times higher elsewhere: arbitrageurs buy
 * the token here along the curve and sell it into the held pool at the held price. In units of the other side:
 * otherSide · (√k − 1)².
 */
export const cpmmArbitrageLoss = (otherSide: number, k: number) => otherSide * (Math.sqrt(k) - 1) ** 2;
