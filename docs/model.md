# How the numbers are made

Brinell asks two questions of a collateral. What does it cost to make the reserve read a higher price? What would that price let someone borrow and keep? If any push earns more than it costs, the reserve is Unsafe.

The maths is in `packages/engine/src` as pure functions. The keeper, the web app and the command line all run the same code.

## 1. Trace the price
`packages/collect/src/oracle-path.ts` follows the reserve's feed through Kamino's Scope oracle to the pool at the bottom, and keeps each guard on the way:
- **Scope's guards:** a cap and floor that pin the price to another feed (a clamp), the largest divergence allowed between sources, a reference price with a tolerance.
- **klend's guards:** the heuristic upper bound, and the TWAP check (its period and its allowed divergence).

A push a guard refuses earns nothing. If no pool sits in the path, the reserve is Not pool-priced.

## 2. Price the push
Brinell tries every push from +1% to +300%, in 1% steps, or up to the heuristic bound when there is one. Each push costs:

```
cost(x) = round trip on the source pool + holding the price past the TWAP check
```

**Round trip** (`depth.ts`). The engine swaps through the pool's own liquidity until the reserve would read P0 × (1 + x), then swaps back. The loss is the fees and rounding both ways, in the token the push pays, valued at Coingecko's price for it. It supports tick, bin, constant-product and StableSwap pools.

**Hold** (`twap.ts`, `attack.ts`). Scope's TWAP is an EMA sampled at most every 30 seconds. The attacker has to move that average until klend accepts the pushed price. There are two ways to do it, and Brinell takes the cheaper:

| Way | What it costs | Where the figure comes from |
|---|---|---|
| Steady: keep the pool at the pushed price | Arbitrage from every other pool: the sum of `other side × (√(1+x) − 1)²`. Plus outside selling: `USD sold per second × seconds × x` | Coingecko's pools and balances, and its 24 hours of trades |
| Spikes: push for each sample, unwind at once | One round trip per sample | The source pool's liquidity, and Coingecko's price for the paid token |

With no TWAP check, the push, the borrow and the unwind fit in one bundle, and holding costs nothing.

## 3. Price the prize
The attacker deposits the collateral, borrows against the faked price, and keeps the loan:

```
gain(x) = borrowed − deposit × P0
```

Borrowing is limited by the LTV, each asset's borrow factor, its borrow limit and the liquidity left. The deposit is limited by the room under the cap. Brinell uses the deposit that gains the most (`bestGain` in `attack.ts`).

## 4. The verdict
- **Reading:** cost ÷ gain at the push that profits most. Below 1× the attack pays.
- **Safe cap:** the largest deposit cap at which no push pays, found by bisection. `packages/engine/test/attack.test.ts` checks that profit is zero or less at that cap and above zero just past it.
- **Under review:** a live reserve that computes Unsafe is published under this status so Kamino hears the figures first. `assert_safe` refuses it meanwhile.

## A worked example
PST in Kamino's Sentora Huma PST market, as a What-if: read straight from its Orca pool, without the Scope clamp the live reserve has. It keeps the 1 hour TWAP check, the 84% LTV and the 27.5M cap. [Published](https://explorer.solana.com/tx/4QZH6BSQUHb8V2NfCRpH4C8bASwrmtYepxDYCZGuNX5WbGUy8ovJE4cmEj7uFScV9ZMyia8oWDPHLKgiPaUUNjqk?cluster=devnet) on 15 December 2026 from mainnet slot 481,695,734. Later reports on the same page have newer figures.

The worst push is +300%, so the reserve would read $4.6114 instead of $1.1528.

| Step | Figures |
|---|---|
| Samples needed | The EMA must reach 4 ÷ 1.03 = 3.883 times P0. Each sample closes 2 ÷ 121 of the gap, so 195 samples, or 1 h 38 min |
| Steady hold | Arbitrage: (√4 − 1)² = 1, so all $3.79M on the other side of 15 pools. Selling: $0.6142 a second × 5,850 s × 3 = $10,779. Total about **$3.80M** |
| Spikes | 195 round trips of about $6.82 each: **$1,330** |
| Cost | $1,330 + one round trip of $7 = **$1,337** |
| Gain | Borrow $394,969 of PYUSD (all its borrow limit allows) against 102K PST that cost $117,550: **$277,419** |
| Reading | $1,337 ÷ $277,419 = **0.0048×**, Unsafe |
| Safe cap | 18.4M PST, about what is already deposited |

The steady hold is the way most people would price first, and here it costs more than 2,800 times as much as spikes. Pricing it needs Coingecko's view of every pool. Beating it needs the source pool's own liquidity. Brinell computes both.

Each input, its value and its source are listed on the report page under "How this was computed".

## Modeling choices
| Part | How it's modeled |
|---|---|
| No TWAP check | The push, the borrow and the unwind fit in one bundle, the cheapest case for the attacker |
| Pool fees | Each pool's base fee |
| Outside selling during a hold | Coingecko's last 24 hours of trades, anomalous ones left out |
| Arbitrage from other pools | Each pool is drained along a constant-product curve |
| Holding the price | The cheaper of a steady hold and spikes |

## How it has been checked
- **Against Jupiter:** the engine's +25% push on 10 live pools, next to Jupiter's quote pinned to the same pool. All 10 are within 1.09×, and 6 match exactly: [depth-check.md](depth-check.md).
- **Against a real attack:** on Solend's USDH pool as it stood before the 2 November 2022 push, the engine prices the worst push at $1,289. The attacker's wallet lost 1,282 USDC across the two transactions that pushed the pool and unwound it. The engine's figure is for a +300% push and an unwind in the same pool; the attacker pushed further, and unwound about a third of the USDH elsewhere.
- **Against the chain:** `pnpm --filter @brinell/cli verify-replay` re-reads all 24 facts behind that replay from mainnet.
- **Against itself:** the report carries the SHA-256 of its inputs. Recompute, on the report page or with `pnpm recompute`, hashes the published inputs again, re-runs the engine and compares every figure with the onchain report.
