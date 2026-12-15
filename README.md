# Brinell

**The Cost of a Fake Price on Solana Lending Markets**

In 2022, an attacker made a one-dollar coin appear worth more than eight dollars, borrowed against it, and left Solend with [$1.26 million in bad debt](https://www.theblock.co/post/182055/solend-exploited-attack). Manipulating the price cost just $1,300. This happens when a lending market relies on a price from a pool with too little liquidity. An attacker buys enough tokens to push the price up, borrows against the inflated collateral, and keeps the loan. The cost depends on the pool, while the potential loss depends on the lender's deposit cap, loan-to-value ratio, and available liquidity.

Brinell measures both sides. For each collateral token, it simulates the cost of moving the pool's real liquidity and keeping the price inflated long enough for the lender to accept it. It then compares that cost with the maximum amount an attacker could borrow. The result is a clear Safe or Unsafe verdict and the highest deposit cap at which the attack is no longer profitable. The verdict is recorded on Solana alongside a hash of the inputs, allowing anyone to reproduce the result. Other programs can also use it to reject unsafe deposits. Brinell can test tokens before they are listed on a lending market or replay the Solend attack swap by swap.

## The problem
Solend's loss on 2 November 2022 took one thin pool. The attacker bought up USDH, a $1 coin, in a single Saber pool and sold most of it back three seconds later. The feed Solend reads had caught the spike, at $8.50, and Solend lent against it. Pushing the pool and unwinding it cost the attacker's wallet 1,282 USDC.

The deposit cap is the main defense of the curator who runs a lending market, because it limits how much an attacker can borrow against. But caps are reviewed now and then, while pool liquidity changes all the time. Chaos Labs' study of Uniswap v3 price manipulation advises protocols to [cap positions that could earn more than an attack costs](https://chaoslabs.xyz/posts/chaos-labs-uniswap-v3-twap-market-risk). Brinell computes that cap from live data.

It matters today. Brinell scanned Kamino, a lending protocol on Solana, on 14 December 2026. A third of its priced collateral, $325M of $997M, has a trading pool in its price. One kind of oracle guard, a Scope clamp, is what stops a push on those pools from raising it.

## How Coingecko API is used
Coingecko tells Brinell where a token trades, how much sits in each pool, who has been selling and what it's worth. The chain supplies the exact liquidity of the one pool the oracle reads. All calls run on the server with `x-cg-pro-api-key` (`packages/collect/src/coingecko.ts`).

| Endpoint | What Brinell gets from it | Code |
|---|---|---|
| `GET /onchain/networks/solana`<br>`/tokens/{mint}/pools`, then<br>`/pools/multi/{addresses}` | The token's top pools with both balances. They set the arbitrage an attacker faces while holding a fake price, the dollar price of the token each push pays, and the pools offered by the What-if check, which tests a token before it's listed | [`inputs.ts`](packages/collect/src/inputs.ts), [`whatif-check.ts`](packages/collect/src/whatif-check.ts) |
| `GET /onchain/networks/solana`<br>`/tokens/{mint}/trades/range` | 24 hours of trades: the outside selling an attacker has to absorb | [`inputs.ts`](packages/collect/src/inputs.ts) |
| `GET /onchain/simple/networks/solana`<br>`/token_price/{addresses}` | The dollar size of each reserve on the Kamino map, which covers every active collateral reserve; 30 tokens a call | [`kamino-map.ts`](packages/collect/src/kamino-map.ts) |
| `GET /coins/{id}/ohlc/range` | USDH's hourly market price during the 2022 attack: about $1.00 while Solend's feed read $8.50 | [`replay.ts`](apps/web/lib/replay.ts) |

- **What it changes:** take the What-if report on PST, a Kamino collateral simulated without its oracle's clamp. Holding the fake price against the 15 other pools Coingecko lists would cost about $3.8M. Spiking the price once per 30-second oracle sample costs $1,330, valued at Coingecko's USDC price. Brinell prices both and uses the cheaper: [worked example](docs/model.md#a-worked-example).
- **Why the map needs it:** Kamino's own stored price can be any number in a test market, so the map uses Coingecko's. In the 14 December scan it lists 286 reserves and sizes the 223 that Coingecko prices.
- **Clean data:** trades Coingecko flags as anomalous are left out of the selling, and counted on the page.
- **Fetching:** results are cached for an hour, with values up to 24 hours old as a labeled fallback, and requests retry with backoff.
- **Attribution:** "Powered by Coingecko" sits beside the data. Brinell's own figures are labeled "Computed by Brinell, not a Coingecko field".

## How Solana is used
- **Prices, read from mainnet:** every Kamino lending reserve and market, and the configuration and prices of Scope, Kamino's oracle (`packages/collect/src/kamino.ts`, `scope.ts`).
- **Pools, read from mainnet:** the source pool's own liquidity, ticks on Orca Whirlpool and Raydium CLMM (`packages/collect/src/pools.ts`), and bins on Meteora DLMM in the What-if check (`meteora.ts`).
- **Reports, on devnet:** the `brinell` program stores one report per market, reserve and scenario. Only the keeper, the service that computes the reports, can write one, and each new one must come from a later slot (`programs/brinell/src/instructions/publish_report.rs`).
- **The guard:** `assert_safe` refuses a report that is STALE, UNSAFE, from an UNTRUSTED_KEEPER, or a REPORT_MISMATCH. `brinell_vault` calls it by CPI before it moves any tokens. Your program adds the same check with one call:
  ```rust
  brinell::cpi::assert_safe(
      ctx,              // Brinell's config and the report
      expected_reserve, // the reserve you accept
      15_000,           // the attack must cost at least 1.50× its gain
      21_600,           // the report must be under 6 hours old
  )?;
  ```
  Accounts, error codes and addresses are in [docs/integration.md](docs/integration.md).
- **Wallets:** visitors deposit from their own devnet wallet through Solana Wallet Adapter, or with the demo signer.

## Demo
[Brinell on YouTube](https://youtu.be/7QsW9a0b81g) (2:50): the Solend attack replayed, the Kamino map, a What-if report on the attack bench, Recompute matching the onchain report, then one vault accepting a deposit and another refusing it.

## Screenshots
| The 2022 attack, played | Every Kamino collateral reserve | A vault refuses a deposit |
|---|---|---|
| ![The Solend attack played to the bad debt, with Brinell's verdict from before the first swap above it](docs/screenshots/tape.png) | ![Kamino map: $997M of collateral, 33% of it behind a Scope clamp](docs/screenshots/map.png) | ![One vault accepts the deposit, the other refuses it with UNSAFE (6001)](docs/screenshots/vault.png) |

![Attack bench: pushing PST's price up 300% costs $1,337 and returns $277,419](docs/screenshots/bench.png)
<sub>The attack bench on the PST What-if report, 15 December 2026: PST as it would be without its oracle's clamp. All screenshots are from production; the rest are in [docs/screens.md](docs/screens.md).</sub>

## What Brinell does
**The curator** sets deposit caps and loan-to-value limits:
1. The Kamino map shows every active collateral reserve and what its price reads: no pool, a pool behind a clamp, or a pool a push can move.
2. A report tries every push up to +300% on the pool's real liquidity. It adds the cost of holding the price past the time-weighted average (TWAP) check, and compares the total with the attacker's best borrow under today's cap and limits.
3. On the attack bench, the curator drags the push and the cap and sees where the attack stops paying.
4. Before listing a token, the What-if check runs the same analysis on any Solana token with an Orca, Raydium or Meteora pool. Nothing is published.

**The lending program or vault** adds one call:
1. Before it takes a deposit, it calls `assert_safe` with the reserve it expects, the lowest cost-to-gain ratio it accepts and the oldest report it accepts.
2. If the report is Unsafe, stale, from another keeper or for another reserve, the whole transaction is rejected with that reason.

**Anyone checking the numbers** can press Recompute on a report, or run it from the command line. It hashes the published inputs again, re-runs the engine, and compares every figure with the report onchain.

## Try it in two minutes, no wallet needed
1. Open the [replay](https://brinell.vercel.app/replay) and press **Play the attack**. The feed jumps to $8.50 and Solend lends against it. The verdict above, **Unsafe 0.0082×**, is the engine's reading of the pool before the first swap. It prices the worst push at $1,289; the attacker's wallet lost 1,282 USDC.
2. Open the [PST What-if report](https://brinell.vercel.app/reserves/GCYuMBJhtA6EgDddNfabBohT8Gif5ySJYrGmc2WKTmjj?scenario=whatif): the real token and pool, with the clamp taken away. On 15 December faking its price cost $1,337 and returned $277,419, a reading of **0.0048×**. Press **Run the push**, then drag the cap to just below the green safe cap mark, and the verdict turns Safe.
3. Press **Recompute** on the same page. It ends in **Match** when the inputs hash to the onchain hash and give the same figures.
4. Open [Vault check](https://brinell.vercel.app/vault), press **Use the demo signer**, and deposit into both vaults. The Live vault accepts, and the What-if vault refuses with **UNSAFE (6001)**. Each links its devnet transaction. Both vaults also require a report under 6 hours old, and answer an older one with STALE (6000).
5. Open the [Kamino map](https://brinell.vercel.app/map) and press **Only where a pool is in the price**: 11 reserves sit behind a clamp, and one has a pool a push can move and reads Safe.
6. Open [What-if](https://brinell.vercel.app/what-if) and paste any Solana token. With PST (`59obFNBzyTBGowrkif5uK7ojS58vsuWz3ZCvg6tfZAGw`), its Orca pool and the form's default settings, the attack cost $1,340 and returned $1.8M on 15 December.

## What works
Everything below runs on real mainnet and Coingecko data. What-if scenarios change a real reserve's settings and are labeled "What-if, not live". The programs and vaults run on devnet, with test tokens.

| Part | Status | Proof |
|---|---|---|
| Trace a reserve's price through Scope to its pool, with every guard | Works | `packages/collect/src/oracle-path.ts`, `packages/engine/test/scope-guards.test.ts` |
| Price each push on the pool's own ticks, bins or balances | Works: within 1.09× of Jupiter's quote on 10 of 10 live pools, and exact on 6 | `packages/engine/src/depth.ts`, [docs/depth-check.md](docs/depth-check.md) |
| Cost, gain, verdict and safe cap | Works | `packages/engine/src/attack.ts`, `packages/engine/test/attack.test.ts` |
| Kamino map: 286 collateral reserves in 159 markets | Works | `packages/collect/src/kamino-map.ts`, `apps/keeper/src/map.ts`, `apps/web/test/treemap.test.ts` |
| Attack bench: the engine's gain search, re-run in the browser | Works; at today's cap it gives the published reading | `apps/web/app/components/AttackBench.tsx`, `apps/web/test/bench.test.ts` |
| What-if check on any token with an Orca, Raydium or Meteora pool | Works | `apps/web/lib/what-if.ts`, `packages/collect/src/whatif-check.ts` |
| Solend replay, rebuilt from mainnet transactions | Works: 24 of 24 facts match mainnet | `fixtures/replay/solend-usdh.json`, `apps/cli/src/verify-replay.ts`, `apps/web/test/replay-tape.test.ts` |
| Recompute a report, on the web or from the command line | Works | `packages/engine/src/verify.ts`, `apps/cli/src/recompute.ts`, `packages/engine/test/verify.test.ts` |
| Reports onchain, and the `assert_safe` guard | Works on devnet | `programs/brinell/src/instructions/`, `programs/brinell/tests/guard.rs` |
| Sample vaults that ask the guard before a deposit | Works on devnet | `programs/brinell_vault/src/lib.rs`, `programs/brinell_vault/tests/deposit.rs` |
| Keeper: computes and publishes the reports for Kamino's Sentora Huma PST market | Works | `apps/keeper/src/run.ts`, `apps/keeper/test/run.test.ts` |
| Responsible disclosure: a live reserve that computes Unsafe is published as Under review, Kamino hears the figures first, and the guard refuses it meanwhile | Tested | `apps/keeper/src/run.ts`, `programs/brinell/tests/guard.rs` |

## Architecture
```mermaid
sequenceDiagram
    participant K as Keeper
    participant M as Solana mainnet
    participant CG as Coingecko API
    participant B as brinell program (devnet)
    participant A as Web app or CLI
    participant V as Vault program (devnet)
    K->>M: the reserve, its Scope price chain, the source pool's liquidity
    K->>CG: the token's other pools, 24 h of trades, prices
    Note over K: engine: cost, gain, verdict, safe cap, then SHA-256 of the inputs
    K->>B: publish the figures and the inputs hash
    K-->>A: the inputs, kept 24 h in Redis
    A->>B: read the report
    Note over A: Recompute: hash the inputs, re-run the engine, compare every figure
    A->>V: deposit
    V->>B: assert_safe, by CPI
    B-->>V: pass, or STALE, UNSAFE, UNTRUSTED_KEEPER, REPORT_MISMATCH
    V-->>A: tokens move, or the transaction is rejected
```

Decisions that shape it:
- **One engine everywhere.** The keeper, the web app, the browser bench and the command line run the same pure functions (`packages/engine`), so a figure is the same wherever it's computed.
- **The inputs are the record.** Everything a report is computed from goes into one object, written as canonical JSON (sorted keys, no whitespace). Its SHA-256 goes onchain (`packages/engine/src/canonical.ts`).
- **Swap amounts are integers.** The engine moves BigInt base units through a pool, as the chain does. That is how it matches Jupiter to the last unit on 6 of 10 pools.
- **The attacker gets the benefit of the doubt.** Brinell assumes they make every 30-second oracle sample, choose the cheaper way to hold the price, and make their best deposit.
- **A deposit needs a good report.** Stale, Unsafe and Under review reports are all refused onchain.
- **Each reserve runs on its own.** The keeper retries a reserve once, then carries on with the rest (`apps/keeper/test/run.test.ts`).

The formulas, a worked example and the modeling choices are in [docs/model.md](docs/model.md).

## Quick links

**Live app:** [https://brinell.vercel.app](https://brinell.vercel.app)

**Demo video (2:50):** [https://youtu.be/7QsW9a0b81g](https://youtu.be/7QsW9a0b81g)

**Watch the Solend attack, swap by swap:** [https://brinell.vercel.app/replay](https://brinell.vercel.app/replay)

**Map of every Kamino collateral reserve:** [https://brinell.vercel.app/map](https://brinell.vercel.app/map)

**Sample report, Unsafe (What-if, not live):** [https://brinell.vercel.app/reserves/GCYuMBJhtA6EgDddNfabBohT8Gif5ySJYrGmc2WKTmjj?scenario=whatif](https://brinell.vercel.app/reserves/GCYuMBJhtA6EgDddNfabBohT8Gif5ySJYrGmc2WKTmjj?scenario=whatif)

**Live report for the same token, Safe:** [https://brinell.vercel.app/reserves/5cuL2uZzVyGVh6yDXFaKFd1vBWMEPqskZsPwDMEgjtmk](https://brinell.vercel.app/reserves/5cuL2uZzVyGVh6yDXFaKFd1vBWMEPqskZsPwDMEgjtmk)

**Test any Solana token as collateral:** [https://brinell.vercel.app/what-if](https://brinell.vercel.app/what-if)

**See a vault refuse a deposit:** [https://brinell.vercel.app/vault](https://brinell.vercel.app/vault)

**Docs:** [How the numbers are made](docs/model.md) · [Use it in your program](docs/integration.md) · [Depth check against Jupiter](docs/depth-check.md) · [All screens](docs/screens.md)

**Setup:** [Run it locally](#run-it-locally)

**Source code:** [https://github.com/Ge0frey/Brinell](https://github.com/Ge0frey/Brinell)

### Onchain

**`brinell` program (devnet):** [BS8rjoTn8Xh6b2Uq1hVGWojejaiLJDHs5CiA28mgL56N](https://explorer.solana.com/address/BS8rjoTn8Xh6b2Uq1hVGWojejaiLJDHs5CiA28mgL56N?cluster=devnet), stores the reports and runs `assert_safe`

**`brinell_vault` program (devnet):** [EhfXYj7j9QmfM4baxYrjRHVHFADUVTmoosvDPHetppRi](https://explorer.solana.com/address/EhfXYj7j9QmfM4baxYrjRHVHFADUVTmoosvDPHetppRi?cluster=devnet), the sample vault that calls it

**Deposit accepted by the Live vault (devnet):** [3CSAwAYB1mNNqjvXcFLqmwyRyee8UxsALuyqkZFHCM9mtRb6fSW4dueiHFgLv3aLFmPEGiDVjz2zbL6HaUzEe9Zx](https://explorer.solana.com/tx/3CSAwAYB1mNNqjvXcFLqmwyRyee8UxsALuyqkZFHCM9mtRb6fSW4dueiHFgLv3aLFmPEGiDVjz2zbL6HaUzEe9Zx?cluster=devnet)

**Deposit refused by the What-if vault (devnet):** [5ecfz6GwPznG6pSmSbp2AHpHJQB5EVYxmV6cvgMFfjxyMyNFydQjC5dgkgxaYT4JW2NZodZsb98bsjdBaXMUuEDf](https://explorer.solana.com/tx/5ecfz6GwPznG6pSmSbp2AHpHJQB5EVYxmV6cvgMFfjxyMyNFydQjC5dgkgxaYT4JW2NZodZsb98bsjdBaXMUuEDf?cluster=devnet), failing with `6001` UNSAFE

**What-if report published (devnet):** [4QZH6BSQUHb8V2NfCRpH4C8bASwrmtYepxDYCZGuNX5WbGUy8ovJE4cmEj7uFScV9ZMyia8oWDPHLKgiPaUUNjqk](https://explorer.solana.com/tx/4QZH6BSQUHb8V2NfCRpH4C8bASwrmtYepxDYCZGuNX5WbGUy8ovJE4cmEj7uFScV9ZMyia8oWDPHLKgiPaUUNjqk?cluster=devnet)

**Report accounts (devnet):** Live [3QoseGnxPQhQd6sHjuVc5WRcKzRECT7wZwmuyr5grnVD](https://explorer.solana.com/address/3QoseGnxPQhQd6sHjuVc5WRcKzRECT7wZwmuyr5grnVD?cluster=devnet) · What-if [AACC9LVA2VpjG8ng5qwoSgAcJsgJY8ho8r1KPHr2H4Cc](https://explorer.solana.com/address/AACC9LVA2VpjG8ng5qwoSgAcJsgJY8ho8r1KPHr2H4Cc?cluster=devnet) · Solend replay [8ha8gYd5RioLbwWRkwqFqxqipEoEkpNewRUijNf666Vz](https://explorer.solana.com/address/8ha8gYd5RioLbwWRkwqFqxqipEoEkpNewRUijNf666Vz?cluster=devnet)

**Vaults (devnet):** Live [A7pes4TVjFUrQmRRF9wYptjWJnQihNHtDVQhHHVzfqLm](https://explorer.solana.com/address/A7pes4TVjFUrQmRRF9wYptjWJnQihNHtDVQhHHVzfqLm?cluster=devnet) · What-if [EaAGgeAou9LfHGBz34SVc1xUdRGjdg2tzezfexkhW4gm](https://explorer.solana.com/address/EaAGgeAou9LfHGBz34SVc1xUdRGjdg2tzezfexkhW4gm?cluster=devnet)

**Keeper that signs every report (devnet):** [5s55sGWoUFZZ4Vyt6GNW3qKDrUpCHi1ctrns7wYwdfUs](https://explorer.solana.com/address/5s55sGWoUFZZ4Vyt6GNW3qKDrUpCHi1ctrns7wYwdfUs?cluster=devnet)

**PST reserve on Kamino (mainnet):** [5cuL2uZzVyGVh6yDXFaKFd1vBWMEPqskZsPwDMEgjtmk](https://explorer.solana.com/address/5cuL2uZzVyGVh6yDXFaKFd1vBWMEPqskZsPwDMEgjtmk), the collateral in the sample reports

**Orca PST/USDC pool (mainnet):** [FCdB84kbytrT8JHsWLrWxPoquetmtcF1NZw7LYcgrQJE](https://explorer.solana.com/address/FCdB84kbytrT8JHsWLrWxPoquetmtcF1NZw7LYcgrQJE), the pool the What-if reads

**The 2022 Solend attack (mainnet):** push [54Q1vXxoKKbhAimsQV76MsiPciLLzhv3SdYL66mczV2kMmqj8baSj1Ym69HmwXmx7AQqwyu3mDnfKaKnh4hHNBaS](https://explorer.solana.com/tx/54Q1vXxoKKbhAimsQV76MsiPciLLzhv3SdYL66mczV2kMmqj8baSj1Ym69HmwXmx7AQqwyu3mDnfKaKnh4hHNBaS) · unwind [5MstzBttwP9xTJkfTDECErJTvwrTPQtFvxXsDQD9ukFHrX3tsrxGZtn67KPA86udP6UAEzBUmMGjkpt5EHe3peN2](https://explorer.solana.com/tx/5MstzBttwP9xTJkfTDECErJTvwrTPQtFvxXsDQD9ukFHrX3tsrxGZtn67KPA86udP6UAEzBUmMGjkpt5EHe3peN2)

---

## What a report proves
A published report establishes, from public data:
- **What sets the price:** the pool at the bottom of the reserve's oracle path, and each guard on the way.
- **That the figures follow from the inputs:** the published inputs hash to the onchain hash, and the engine gives the same figures again.
- **Who wrote it, and when:** only the configured keeper can publish, and the report carries its mainnet slot and its time.
- **That anyone can check it:** `pnpm recompute --reserve` rebuilds the inputs from mainnet and Coingecko with your own keys, then checks the published inputs against the onchain hash and figures.
- **Where the cap should be:** the report carries the safe cap beside the current cap, so a program can compare its own total with both.

## Run it locally
**Prerequisites:** Node.js 22 or later and pnpm 10 (`corepack enable`). The program tests also need Rust, the Solana CLI and Anchor 1.2.2. Tested on Linux with Node 23.11.

```bash
git clone https://github.com/Ge0frey/Brinell.git && cd Brinell
pnpm install
pnpm recompute --fixture replay   # works now, with no keys
cp .env.example .env              # then add the keys you have
pnpm dev                          # http://localhost:3210
```
The first command after the install prints `Unsafe 0.0082× = $1,289 ÷ $155,547 at +300%`. The app starts without any keys, with the replay, the map's saved scan, and the reports and vaults on devnet. Your keys add the live reads.

**Environment variables** (`.env.example` says where to get each):
- `MAINNET_RPC_URL`: live reserve details, the What-if check, the keeper and the map scan.
- `COINGECKO_API_KEY` (Analyst plan): the What-if check, the keeper, the map scan and the replay's price chart.
- `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`: Recompute and the bench on the web, rate limits, the latest map scan.
- `DEVNET_RPC_URL` (optional): public devnet is the default.
- `LIVE_VAULT`, `WHATIF_VAULT`: the sample vaults, already filled in.
- `DEMO_SIGNER_KEYPAIR` (optional): deposits without a wallet.
- `KEEPER_KEYPAIR`, `TRACKED_MARKETS`: only to publish reports, after your own `pnpm --filter @brinell/keeper run setup-devnet`.

**With the first two keys set:**
```bash
# rebuild the PST What-if report from live data and check it against the one onchain
pnpm recompute --reserve GCYuMBJhtA6EgDddNfabBohT8Gif5ySJYrGmc2WKTmjj --scenario whatif

# check the Solend replay against mainnet: 24 of 24 match
pnpm --filter @brinell/cli verify-replay

# rescan Kamino
pnpm --filter @brinell/keeper map
```

**Tests:**
```bash
pnpm test            # 112 unit tests in 19 files
pnpm test:programs   # 20 LiteSVM tests of the two programs
pnpm typecheck
pnpm lint
```
They cover the pool maths, the cost and gain of a push, the safe cap, the inputs hash, Recompute, the keeper, the Coingecko client, the replay, the bench, and every error code of both programs.

**Where to start reading:** `packages/collect/src/oracle-path.ts` → `packages/collect/src/inputs.ts` → `packages/engine/src/attack.ts` → `packages/engine/src/verify.ts` → `programs/brinell/src/instructions/assert_safe.rs` → `programs/brinell_vault/src/lib.rs`.

## Long Tail criteria: where to look
Built during Long Tail: Trading & Financial Markets with Coingecko Data (Superteam Earn), in December 2026. Brinell is a new project, first committed on 12 December.

| Criterion | What Brinell does | Where to look |
|---|---|---|
| Usefulness | Gives a Kamino curator the largest deposit cap at which faking a price doesn't pay, and a way to test a token before listing it | [Attack bench](https://brinell.vercel.app/reserves/GCYuMBJhtA6EgDddNfabBohT8Gif5ySJYrGmc2WKTmjj?scenario=whatif), [What-if](https://brinell.vercel.app/what-if), [map](https://brinell.vercel.app/map) |
| Coingecko data at work | Prices the arbitrage, the selling and the token a push pays; offers the What-if's pools; sizes the map | [How Coingecko API is used](#how-coingecko-api-is-used); `packages/collect/src/coingecko.ts` |
| Execution | Works end to end in production, starts with no keys, and recomputes a real attack offline | [Run it locally](#run-it-locally); `pnpm test` |
| Solana integration | Reads mainnet lending, oracle and pool accounts; two devnet programs; a vault that refuses a deposit by CPI | [How Solana is used](#how-solana-is-used); `programs/` |
| Design and demo | The verdict leads, and the push, the cap and the 2022 attack can be played with | [Demo video](https://youtu.be/7QsW9a0b81g); [docs/screens.md](docs/screens.md) |
| Are the numbers right, and is the risk handled? | Every figure shows its inputs and recomputes to the onchain hash; pushes are checked against Jupiter; unsafe and stale reports are refused | [docs/model.md](docs/model.md), [docs/depth-check.md](docs/depth-check.md); `packages/engine/test/` |

## Tech stack
Next.js 16, React 19, TypeScript on Vercel · Coingecko API (Analyst) · Rust, Anchor 1.2.2, LiteSVM · `@solana/kit`, `@solana/web3.js`, Solana Wallet Adapter · Kamino's klend and Scope SDKs, Orca, Raydium and Meteora SDKs · Helius RPC, Jupiter's quote API · Upstash Redis · GitHub Actions · Vitest.

## Credits and licenses
- **Fonts:** Martian Mono and Hanken Grotesk (SIL Open Font License), via Google Fonts.
- **Data:** pools, trades and prices from the [Coingecko API](https://www.coingecko.com/en/api); depth cross-checks from Jupiter's quote API.
- **Libraries:** Next.js, React, `@solana/kit`, `@solana/web3.js`, `klend-sdk`, `@upstash/redis`, Vitest (MIT); `scope-sdk`, `@solana/spl-token`, Solana Wallet Adapter (Apache-2.0); `@anchor-lang/core` (MIT or Apache-2.0); `@meteora-ag/dlmm` (ISC); `raydium-sdk-v2` (GPL-3.0); `@orca-so/whirlpools-client` (Orca's own license).
