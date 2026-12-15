# Depth check: engine vs Jupiter, +25% push

Brinell prices an oracle push by simulating swaps against the source pool's own ticks
(`packages/engine/src/clmm.ts`). This check compares that simulation with an independent one:
Jupiter's quote engine, pinned to the same pool.

**Method** (run 2026-12-12 against mainnet):
1. Read the pool and every initialized tick within a 60% move (`packages/collect/src/pools.ts`).
2. Engine: the input needed to move the pool's price 25% in the direction that raises the
   oracle's reading, and the output it yields.
3. Jupiter v1 `/quote`, ExactIn of that same input, `dexes` set to the pool's DEX and
   `onlyDirectRoutes=true`. A quote counts only if every `routePlan` step's `ammKey` is the pool.
4. Ratio = engine output ÷ Jupiter output. 1.0000 means the two simulations agree to the raw unit.

Amounts are in whole tokens of the input and output mints. Fee is the pool's base fee in millionths, which is the fee the engine charges.

## Results
Of the 22 pools read, these are the 10 that Jupiter quotes directly.

| Pair | DEX | Pool | Slot | Fee | Ticks read | Input | Engine output | Jupiter output | Ratio |
|---|---|---|---|---|---|---|---|---|---|
| PST/USDC | Orca | `FCdB84kbytrT8JHsWLrWxPoquetmtcF1NZw7LYcgrQJE` | 480,669,255 | 100 | 10 | 39,124.8566 | 33,819.7032 | 33,819.7032 | 1.0000 |
| oTFY/USDC | Raydium CLMM | `7GzGBjKG8Y326tpiNQ83CA5oePy8qZqfXgz2dLBn7qyq` | 480,669,289 | 100 | 2 | 0.6430 | 0.6221 | 0.6221 | 1.0000 |
| ZEC/SOL | Orca | `2TAgfogn8JRwwTnsGKUa6WUT5Xdv1iMEzfEDMor68X9C` | 480,669,367 | 1600 | 403 | 1,251.9641 | 14,833.1149 | 14,833.1149 | 1.0000 |
| PUMP/SOL | Orca | `BofA2ViUSudPBTUms2KRuG6AHNeMawjNfwqTJDgx5BKW` | 480,669,456 | 1600 | 514 | 228,548,024.27 | 8,393.2079 | 8,393.2079 | 1.0000 |
| ANT/USDC | Raydium CLMM | `4v6geaGFiFfQP9HbrxSLdwFKsda8V7jr99ADYq9NtJV1` | 480,669,492 | 2500 | 112 | 1,238,166.4668 | 9,189.8732 | 9,189.8732 | 1.0000 |
| SPCX/USDC | Raydium CLMM | `FjuBy7jjf9DXj9d3R7cHpvcnoFW2iQxf7F7P3vqx4Jza` | 480,669,505 | 2500 | 147 | 873,763.5899 | 5,496.2725 | 5,496.2725 | 1.0000 |
| OPENAI/USDC | Raydium CLMM | `7Hvt1uyg9c6N7oUMujfpmenswfM25zmZPLPe2XGFpAct` | 480,669,525 | 2500 | 13 | 98,446.8327 | 57.2594 | 56.6868 | 1.0101 |
| FRONTIER/SOL | Raydium CLMM | `FCiJLAZd28MNbSFTCqkBR1iFWcngutemqePio8wqFE44` | 480,669,544 | 6000 | 34 | 48,800.16 | 659.2532 | 650.5272 | 1.0134 |
| apyUSD/apxUSD | Orca | `GfjgwQRMhBof7RC1Wtx32WkBjffYUUv93DXiCAoQaJzr` | 480,669,306 | 1600 | 3 | 3,280,355.9785 | 2,156,701.7635 | 2,020,810.8618 | 1.0672 |
| apxUSD/USDC | Orca | `4iWtYHe5oWbXFk1zxRaKQSFrwmnwQWSfL3w2eQ9HiF2o` | 480,669,318 | 1600 | 5 | 824,278.2335 | 828,398.2245 | 763,189.1801 | 1.0854 |

**Result:** 10 of 10 within 1.09× (the acceptance bar is 2× on at least 7 of 10). Six agree exactly.
