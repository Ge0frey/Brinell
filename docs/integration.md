# Call `assert_safe` from your program

Before your program accepts a collateral, it can ask Brinell whether faking that collateral's price would pay. It takes one CPI, reads one account, and fails your transaction if the answer is no.

The `brinell` program on devnet keeps one `SafetyReport` per Kamino market, reserve and scenario, written only by the keeper. `programs/brinell_vault` is a complete caller, with tests in `programs/brinell_vault/tests/deposit.rs`.

**See it on devnet (15 December 2026):** the Live vault [accepted a deposit](https://explorer.solana.com/tx/3CSAwAYB1mNNqjvXcFLqmwyRyee8UxsALuyqkZFHCM9mtRb6fSW4dueiHFgLv3aLFmPEGiDVjz2zbL6HaUzEe9Zx?cluster=devnet), and the What-if vault [refused one](https://explorer.solana.com/tx/5ecfz6GwPznG6pSmSbp2AHpHJQB5EVYxmV6cvgMFfjxyMyNFydQjC5dgkgxaYT4JW2NZodZsb98bsjdBaXMUuEDf?cluster=devnet) with 6001, UNSAFE. Try both at https://brinell.vercel.app/vault.

## Add the dependency
From your own repository (Anchor 1.2.2):
```toml
brinell = { git = "https://github.com/Ge0frey/Brinell", features = ["cpi"] }
```
The sample vault, in this workspace, uses `{ path = "../brinell", features = ["cpi"] }`.

## The call
```rust
brinell::cpi::assert_safe(
    CpiContext::new(
        ctx.accounts.brinell_program.key(),
        brinell::cpi::accounts::AssertSafe {
            config: ctx.accounts.config.to_account_info(), // PDA ["config"]
            report: ctx.accounts.report.to_account_info(), // PDA ["report", market, reserve, scenario]
        },
    ),
    expected_reserve, // the reserve you mean to accept
    15_000,           // min_ratio_bps: the cost must be at least 1.50× the gain
    21_600,           // max_age_s: refuse reports older than 6 h
)?;
```
The sample vaults store `min_ratio_bps` and `max_age_s` in their own account and pass them here (`programs/brinell_vault/src/lib.rs`).

## Accounts and arguments
| Name | Type | What it is |
|---|---|---|
| `config` | account | Brinell's Config PDA, seeds `["config"]`: it holds the keeper's key |
| `report` | account | The report PDA, seeds `["report", market, reserve, [scenario]]` (scenario 0 Live, 1 What-if, 2 Replay) |
| `expected_reserve` | `Pubkey` | The reserve you mean to accept; a report for any other fails with 6003 |
| `min_ratio_bps` | `u64` | The lowest cost-to-gain ratio you accept, in basis points (15,000 = 1.50×) |
| `max_age_s` | `i64` | The oldest report you accept, in seconds |

## Outcomes
The checks run in this order (`programs/brinell/src/instructions/assert_safe.rs`):
| Code | Name | When |
|---|---|---|
| 6003 | REPORT_MISMATCH | The report is for another reserve |
| 6002 | UNTRUSTED_KEEPER | The report wasn't written by the configured keeper |
| 6000 | STALE | The report is older than `max_age_s` |
| 6001 | UNSAFE | The report is Unsafe or Under review, or Safe with a ratio below `min_ratio_bps` |
| — | passes | Safe at or above the minimum, or Not pool-priced (no pool trade moves its price) |

Codes 6004–6006 (NOT_KEEPER, SLOT_NOT_INCREASING, INVALID_FIGURES) come only from publishing. A copy of a report held by another program fails Anchor's owner check with 3007 (AccountOwnedByWrongProgram). Each case has a test in `programs/brinell/tests/guard.rs`.

## Set it up for your program
- **Check your own total too.** The report carries `safe_cap` and `current_cap` in the collateral's base units (`programs/brinell/src/state.rs`), so your program can compare its deposits with them.
- **Choose `max_age_s`.** It sets how recent a report must be for a deposit to pass. The sample vaults use 6 hours.
- **Check a report yourself.** Reports are signed by the keeper in Brinell's Config, and anyone can [recompute](model.md#how-it-has-been-checked) one from its published inputs.

## Devnet addresses
| What | Address |
|---|---|
| `brinell` program | `BS8rjoTn8Xh6b2Uq1hVGWojejaiLJDHs5CiA28mgL56N` |
| `brinell_vault` program | `EhfXYj7j9QmfM4baxYrjRHVHFADUVTmoosvDPHetppRi` |
| Config | `Aov3sy8pFcxjEjPj6QXFuxUuqcULDzkNYAx61s2FfjVi` |
| Keeper | `5s55sGWoUFZZ4Vyt6GNW3qKDrUpCHi1ctrns7wYwdfUs` |
| Live vault | `A7pes4TVjFUrQmRRF9wYptjWJnQihNHtDVQhHHVzfqLm` |
| Its report: PST, Live, Sentora Huma PST market | `3QoseGnxPQhQd6sHjuVc5WRcKzRECT7wZwmuyr5grnVD` |
| What-if vault | `EaAGgeAou9LfHGBz34SVc1xUdRGjdg2tzezfexkhW4gm` |
| Its report: PST, What-if | `AACC9LVA2VpjG8ng5qwoSgAcJsgJY8ho8r1KPHr2H4Cc` |

The full report layout, field by field, is at https://brinell.vercel.app/method.
