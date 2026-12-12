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

Amounts are in whole tokens of the input and output mints. Fee is the pool's base fee in millionths.

## Pools Jupiter quoted through the same pool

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

**Why four differ:**
- **apyUSD/apxUSD and apxUSD/USDC (+6.7%, +8.5%)** sit in Orca's adaptive-fee tier (fee-tier index 1030, tick
  spacing 16): the fee rises with volatility as a swap crosses ticks. The engine charges the base fee only, so it
  understates the attacker's cost on these pools, which errs toward an Unsafe verdict.
- **FRONTIER/SOL (+1.3%)** has Raydium's dynamic fee switched on (`dynamicFeeControl` 2055) and takes its fee in
  token A (`feeOn` 1): the same direction of error.
- **OPENAI/USDC (+1.0%)**: a steady 1.0101 across three back-to-back re-quotes (slots 480,669,963–480,670,001),
  so not pool movement between read and quote. No transfer fee, no dynamic fee, fee taken on the input side.
  Cause not identified.

## Pools Jupiter would not quote through

| Pair | DEX | Pool | Jupiter's answer |
|---|---|---|---|
| ONyc/USDC | Orca | `7jhhyxPUKpu42hPGSYwgMXbR2dtVJHKhs8DW3sAAgAvX` | No routes found |
| EUROP/USDC | Orca | `FzG7qARL4Xnu7s55Jk7J3XJwP6NDCmttNEq62h4nYmLd` | No routes found |
| PRIME/PYUSD | Orca | `9R9nmGDRdLLwWjc9raRjaRoZZNXiXQBEPGFRj6SfSkPQ` | No routes found |
| AUTO/PRIME | Orca | `4D2MXM8H7sKpyeXMQ9T4eULc3qb2fWBBE8Un9P6eEx8W` | No routes found |
| STRCx/USDC | Raydium CLMM | `DU9dgBU6Yh2JjsYcjtRY21G14dhQxn6Xm5PT949Sa4tA` | No routes found |
| CTALS, first pool | Raydium CLMM | `5C9hnu7eVU1ifppiTSZiot5LQzcVvgnVsWD31HFB3pg5` | "The token … is not tradable" |
| CTALS, second pool | Raydium CLMM | `7CDd3NPGWCzT2PY69DUCFzwvNaYQCL2UDXvKJd6Fs2Zj` | No routes found (no initialized ticks in range) |
| JLP/USDC | Orca | `6NUiVmsNjsi4AfsMsEiaezsaV9N4N1ZrD4jEnuWNRvyb` | No routes found |
| ANT/USDC | Orca | `J7mEHdBtAKGUsfiGnk3bL9cRVxqqcqx4HTxXb4wNnrsk` | No routes found |
| EURC/USDC | Orca | `ArisQNcbjXPJD7RgPRvysatX3xcfHPTbcTkfD8kDoZ9i` | No routes found |
| JUP/SOL | Orca | `C1MgLojNLWBKADvu9BHdtgzz1oZX4dZ5zGdGcgvvW8Wz` | No routes found |
| JitoSOL/SOL | Raydium CLMM | `2uoKbPEidR7KAMYtY4x7xdkHXWqYib5k4CutJauSL3Mc` | No routes found |

The first seven are the pools Kamino's oracles reference; most of their tokens are permissioned real-world-asset
tokens that Jupiter does not route. Reports on these pools say "not cross-checked".

## Limits
- Base fees only: adaptive and dynamic fees make real pushes dearer than the engine's figure.
- Raydium limit orders resting in ticks would add depth the engine ignores: none sat in the ticks read for the quoted pools (one tick in JitoSOL/SOL held some).
- Meteora DLMM is not in this table: no Kamino oracle references a Meteora pool today.
