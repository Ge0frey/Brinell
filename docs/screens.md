# Screens

Every image is the live app at https://brinell.vercel.app. Figures move with the market, so the app may show newer ones.

## Kamino map
[/map](https://brinell.vercel.app/map) · Every active Kamino collateral reserve, sized by its deposits at Coingecko's price and colored by what its price reads. Scan of 14 December 2026.

![Kamino map: a treemap of 286 collateral reserves, with those behind a Scope clamp in green](screenshots/map.png)

## Markets
[/markets](https://brinell.vercel.app/markets) · The reserves with published reports, thinnest margin first. 15 December 2026.

![Markets overview with the tracked reserves and their readings](screenshots/markets.png)

## Reserve report
The verdict, then everything behind it: the ladder of pushes, Coingecko's pools, the oracle path, each input with its source, and Recompute. This one is the PST What-if, 15 December 2026.

![A What-if report reading 0.0048×, Unsafe](screenshots/report.png)

## Attack bench
On the reports and on the replay. Drag the push and watch cost against gain; drag the cap and watch the verdict turn.

![Attack bench at a +300% push, with the deposit cap slider below](screenshots/bench.png)

## Replay
[/replay](https://brinell.vercel.app/replay) · Solend's USDH loss of 2 November 2022, rebuilt from its mainnet transactions.

![The Solend USDH replay page](screenshots/replay.png)

The same attack, played swap by swap, with the feed's readings and the borrows:

![The attack played to its end, with Brinell's verdict from before the first swap above it](screenshots/tape.png)

## Vault check
[/vault](https://brinell.vercel.app/vault) · Two devnet vaults that ask `assert_safe` before they take a deposit. 15 December 2026.

![One vault accepts a deposit and the other refuses it with UNSAFE (6001)](screenshots/vault.png)

## Landing
[brinell.vercel.app](https://brinell.vercel.app)

![Brinell's landing page](screenshots/landing.png)
