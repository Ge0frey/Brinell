# Brinell

For each Kamino lending collateral it tracks, Brinell shows what it would cost to fake the price the reserve reads, and what that fake price would let an attacker borrow. It gives the largest deposit cap that keeps the attack unprofitable, and publishes the verdict onchain so other programs can refuse unsafe deposits.

Lending markets set deposit caps in periodic reviews, and the liquidity behind a collateral's price can drain in between. Solend took $1.26M of bad debt in November 2022 when one thin pool set USDH's price. Brinell is for the curators who set Kamino caps. It traces each reserve's feed through Kamino's Scope oracle to the pool it reads, prices +10%, +25% and +50% pushes from that pool's exact depth and Coingecko's data on every other pool, and weighs the cost against what the push lets an attacker borrow.

**Built for** Long Tail, the Coingecko API hackathon on Solana · **Track:** Trading & Financial Markets with Coingecko Data · **Live app:** https://brinell.vercel.app · **Run it:** [Setup](#setup)

## What works
| Part | Status | Proof |
|---|---|---|
| Oracle path: reserve → Scope → source pool (Orca, Raydium CLMM, Meteora DLMM), with its guards | Works on mainnet data | `packages/collect/src/oracle-path.ts` |
| Attack-cost ladder: each push from the pool's exact depth, held against arbitrage and selling as long as the TWAP check demands; profit at today's LTV and caps; margin; safe cap | Works; the hold cost is a labeled estimate | `packages/engine/src/attack.ts`; `docs/depth-check.md` (10 of 10 pools within 1.09× of Jupiter); `test/attack.test.ts` |
| Reports onchain, one per market, reserve and scenario, keeper-written; `assert_safe` refuses with 6000–6003 | Works on devnet | `programs/brinell/src/instructions/`; one test per code in `programs/brinell/tests/guard.rs` |
| Two sample vaults whose deposit calls `assert_safe` | Works on devnet: Live accepts, What-if refuses 6001 (test tokens, no value) | `programs/brinell_vault/src/lib.rs`, `tests/deposit.rs`; Vault check |
| Keeper: recomputes each tracked reserve, retries a failure once then skips it, publishes changes | Works on devnet: scheduled every 15 min on GitHub Actions, and run by hand with `gh workflow run keeper.yml`; `/api/health` shows its last run | `apps/keeper/src/run.ts`, `test/run.test.ts`; `.github/workflows/keeper.yml` |
| Under review: a Live reserve that computes Unsafe is published with figures withheld; `assert_safe` refuses it | Tested with a forced Under review report; no live reserve is Unsafe today | `guard.rs` (`under_review_fails_closed_6001`); `apps/keeper/src/run.ts` |
| Solend USDH replay, rebuilt from the attack's mainnet transactions | Seeded from onchain history; each value links its transaction | `fixtures/replay/solend-usdh.json`; `pnpm --filter @brinell/cli verify-replay` re-reads all 24 |
| What-if check: any mint, priced from a pool Coingecko lists, at your LTV and cap | Works. A simulated listing, never published | `apps/web/lib/what-if.ts` |
| The What-if reserve: PST from its Orca pool alone, without Scope's clamp | Simulated settings on real pools, labeled "not live" | `packages/collect/src/scenarios.ts` |
| Recompute: re-hash a report's published inputs, re-run the engine, compare with the onchain figures | Works on reports under 24 h old | `packages/engine/src/verify.ts`, `test/verify.test.ts`; `pnpm recompute` |
| Attack bench: drag the push over the source pool's real depth and watch cost against gain; move the cap and watch the verdict turn at the safe cap | Works on every report with stored inputs and on the replay; the gain is the engine's own search re-run in the browser, and gives the published reading at today's cap | `apps/web/app/components/AttackBench.tsx`, `lib/bench.ts`, `lib/bench-math.ts`; `test/bench.test.ts` |
| The attack, played: the Solend USDH loss step by step, every swap, feed round and borrow, with Brinell's verdict pinned before the first swap | Rebuilt from the fixture's transactions; the swaps land on the recorded balances | `apps/web/app/(screens)/replay/ReplayTape.tsx`, `lib/replay.ts`; `test/replay-tape.test.ts` |
| Kamino map: every active Kamino collateral reserve (286 in 159 markets), sized at Coingecko's price, colored by what its price reads; the engine's verdict where a pool a push moves sets it | Works on mainnet data; scanned hourly by its own workflow, with a snapshot shipped with the app | `packages/collect/src/kamino-map.ts`, `apps/keeper/src/map.ts`, `/map`, `/api/map`; `test/treemap.test.ts` |

## Screens
| | |
|---|---|
| ![Landing](docs/screenshots/landing.png) | ![Markets overview](docs/screenshots/markets.png) |
| **Landing:** the claim, then the ladder pressed as you scroll | **Markets** |
| ![A What-if report](docs/screenshots/report.png) | ![Attack bench](docs/screenshots/bench.png) |
| **Report** (What-if, 13 Dec 2026) | **Attack bench:** drag the push, move the cap |
| ![Solend USDH replay](docs/screenshots/replay.png) | ![The attack, played](docs/screenshots/tape.png) |
| **Replay:** Solend USDH | **The attack, played:** Solend USDH, swap by swap, to the bad debt |
| ![Vault check](docs/screenshots/vault.png) | ![Kamino map](docs/screenshots/map.png) |
| **Vault check:** accepted, and refused by `assert_safe` | **Kamino map:** every collateral reserve, by what its price reads |

## How Coingecko API is used
Coingecko's onchain data for Solana (`packages/collect/src/coingecko.ts`) enters each computed cost:
- **`/onchain/networks/solana/tokens/{mint}/pools`, then `/pools/multi/{addresses}`:** the collateral's pools and balances. The source pool's record prices the token a push pays (`inputs.ts`). The other pools are what arbitrageurs drain during a steady hold. They also fill the pools table and the What-if check's choices.
- **`/onchain/networks/solana/tokens/{mint}/trades/range`:** 24 hours of trades: the outside selling a steady hold absorbs, anomalous trades left out and counted.
- **`/coins/{id}/ohlc/range` (hourly):** USDH's price path around the replayed attack.
- **`/onchain/simple/networks/solana/token_price/{addresses}`:** the Kamino map values every collateral reserve's deposits at Coingecko's onchain price, 30 mints a call. klend's own stored price can be any number in a test market, so a mint Coingecko doesn't price is counted, not sized.

The engine takes the cheaper of a steady hold and 30-second spikes, which Coingecko's data doesn't price; spikes won in the What-if report above. Results are cached an hour and kept 24 hours as a fallback, with the fetch time shown. "Powered by Coingecko" sits beside the data; Brinell's figures are labeled "Computed by Brinell, not a Coingecko field".

## How Solana is used
- **Mainnet reads** (`packages/collect/src`): every klend reserve for the Kamino map (`kamino-map.ts`), Kamino reserves and markets, Scope's configuration and prices (`kamino.ts`, `scope.ts`, `oracle-path.ts`), the source pool's ticks at the report's slot (Orca, Raydium CLMM: `pools.ts`), and Meteora DLMM bins in the What-if check (`meteora.ts`).
- **Two Anchor programs on devnet:** `brinell` (`BS8rjoTn8Xh6b2Uq1hVGWojejaiLJDHs5CiA28mgL56N`) stores reports (`publish_report`, keeper only) and checks them (`assert_safe`). `brinell_vault` (`EhfXYj7j9QmfM4baxYrjRHVHFADUVTmoosvDPHetppRi`) calls `assert_safe` by CPI before it accepts a deposit. [docs/integration.md](docs/integration.md): the call from your program, its errors, every devnet address.
- **Wallets:** a visitor's own devnet wallet (Solana Wallet Adapter) or the app's demo signer. Each publish and deposit links to the explorer.

## How it works
The keeper reads each reserve, its Scope chain and the pool that chain reads, plus Coingecko's other pools and trades, into one `ReportInputs` object. The engine prices the ladder and the gain, and hashes the inputs. The keeper publishes figures and hash to devnet and keeps the inputs 24 hours, so anyone can re-run the engine and check them against the hash.

Start here:
1. `packages/collect/src/oracle-path.ts`: which pool sets a reserve's price, behind which guards
2. `packages/collect/src/inputs.ts`: the inputs, from Kamino, the pool and Coingecko
3. `packages/engine/src/attack.ts`: cost, gain, verdict, safe cap (with `depth.ts`, `twap.ts`, `scope-guards.ts`)
4. `packages/engine/src/canonical.ts` and `verify.ts`: the inputs hash and Recompute
5. `programs/brinell/src/instructions/assert_safe.rs` and `programs/brinell_vault/src/lib.rs`: enforcement

## Code layout
| Folder | What's in it |
|---|---|
| `packages/engine` | Pure maths: pool depth (tick, bin, constant-product, StableSwap), TWAP holds, the report, the hash |
| `packages/collect` | Readers: Kamino, Scope, pools, Coingecko, Jupiter cross-check, devnet, the replay |
| `apps/web` | Next.js landing (`app/page.tsx`), screens (`app/(screens)`) and API routes |
| `apps/keeper` | Computes and publishes reports (`.github/workflows/keeper.yml`); scans Kamino for the map (`src/map.ts`, `.github/workflows/map.yml`) |
| `apps/cli` | `recompute`, `verify-replay` |
| `programs` | The `brinell` and `brinell_vault` Anchor programs, with LiteSVM tests |
| `fixtures/replay`, `docs` | The Solend USDH fixture; depth check; integration guide; screenshots |

Comments tag features F2–F15, screens SC1–SC7 (Markets, Report, What-if, Replay, Vault check, Method, Recompute CLI) and the model's assumptions A4, A5, A10 (listed on `/method`). The Kamino map is at `/map`.

## Judging criteria
| Criterion | What we built | Where to look |
|---|---|---|
| Usefulness: "a real problem for a specific user" | The largest Kamino deposit cap at which faking a collateral's price doesn't pay, and a map of which Kamino collateral a pool can move at all | Any report; the attack bench; `/map`; the replay |
| Coingecko data at work | Prices the token a push pays and the steady hold; lists the pools; OHLC for the replay; values every Kamino collateral reserve on the map | [How Coingecko API is used](#how-coingecko-api-is-used) |
| Execution: "a judge can run it from the README" | Live app, setup below, an offline recompute without keys | `pnpm recompute --fixture replay`; `pnpm test` |
| Solana integration | Mainnet reads, two devnet programs, a vault that refuses by CPI, wallet deposits | [How Solana is used](#how-solana-is-used) |
| Design and demo | Verdict first; every figure with its formula and source; drag the push and the cap on the attack bench; play the Solend attack swap by swap | The screens above |
| "Are the numbers right, and is the risk handled?" | Each figure shows its formula and inputs, recomputes to the onchain hash, and is a labeled estimate; the attack bench re-runs the engine in the browser and shows it matches the published reading | `verify.test.ts`; `bench.test.ts`; `docs/depth-check.md`; Recompute on any report |

## Tech stack
All written for the event (first commit 12 Dec 2026), with no template, starter kit or Builder Kit recipe.

| Part | Technology |
|---|---|
| Web | Next.js 16, React 19, TypeScript, on Vercel |
| Programs | Anchor 1.2.2, Rust, LiteSVM tests |
| Solana clients | @solana/kit, @solana/web3.js, klend-sdk, scope-sdk, Orca, Raydium and Meteora SDKs |
| Data | Coingecko API (Analyst), Helius RPC, Jupiter quote API |
| Fonts | Martian Mono, Hanken Grotesk (SIL Open Font License) |
| Store, keeper, tests | Upstash Redis, GitHub Actions, vitest 5.1 |

## Prerequisites
Node 22+ and pnpm 10 (`corepack enable`); for the program tests, Rust, the Solana CLI and Anchor 1.2.2. Tested on Linux, Node 23.11.

## Setup
```bash
git clone https://github.com/Ge0frey/Brinell.git && cd Brinell
pnpm install
cp .env.example .env
```

## Environment variables
Add the keys you have to `.env`. The app starts with none, and each screen says what it couldn't read.

| Variable | Needed for | Where to get it |
|---|---|---|
| `MAINNET_RPC_URL` | Kamino, Scope and pool reads; the map scan | Helius Free |
| `COINGECKO_API_KEY` | Keeper, What-if check, `recompute --reserve`, the map scan | Coingecko Analyst |
| `DEVNET_RPC_URL` | Optional (public devnet) | Helius Free |
| `UPSTASH_REDIS_REST_URL`, `_TOKEN` | Recompute on the web, keeper status, the latest map scan (without it `/map` shows the snapshot shipped with the app) | Upstash |
| `LIVE_VAULT`, `WHATIF_VAULT` | Vault check | Prefilled |
| `DEMO_SIGNER_KEYPAIR`, `KEEPER_KEYPAIR`, `TRACKED_MARKETS` | Demo signer, keeper | Your own keys |

Your own devnet setup (`pnpm --filter @brinell/keeper run setup-devnet`) shows fixed figures for a fresh devnet, labeled "Fixed figures, not yet computed", until the keeper's first run.

## Run
```bash
pnpm dev                          # http://localhost:3210
pnpm recompute --fixture replay   # offline, no keys
pnpm --filter @brinell/keeper map # rescan Kamino for /map (mainnet + Coingecko keys); --out apps/web/data/kamino-map.json refreshes the snapshot
```
The replay recompute prints the path, the ladder and `Unsafe 0.0082× = $1,289 ÷ $155,547 at +300%`. `pnpm recompute --reserve <address> [--scenario whatif]` rebuilds a live report with your keys and checks it against devnet. The "bigint: Failed to load bindings" warning is harmless.

## Tests
```bash
pnpm test             # 112 tests: depth maths, ladder, safe cap, hash, Recompute, keeper, clients, replay, bench, replay tape, map layout
pnpm test:programs    # anchor build, then 20 LiteSVM tests: every error code, the CPI's refusals
pnpm typecheck && pnpm lint
```

## Demo
1. Open `/replay` and press "Play the attack": Saber prints $86.78 for USDH, the feed reads $8.50, Solend lends. Brinell's Unsafe 0.0082× sits above it, computed before the first swap.
2. Open `/map`: every Kamino collateral reserve, and which ones a pool can move.
3. Open https://brinell.vercel.app, "Open the markets", and pick the thinnest margin.
4. Read the verdict; in the attack bench press "Run the push", then drag the cap down to the safe cap and watch the verdict turn. Recompute says "Match".
5. "Try it in a vault", "Use the demo signer", deposit into both: Live accepts, What-if refuses with UNSAFE (6001), each with its explorer link.

Then the rest of `/replay`. Offline, `pnpm recompute --fixture replay` reproduces the replay's verdict.
