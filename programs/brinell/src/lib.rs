pub mod constants;
pub mod error;
pub mod instructions;
pub mod state;

use anchor_lang::prelude::*;

pub use constants::*;
pub use instructions::*;
pub use state::*;

declare_id!("BS8rjoTn8Xh6b2Uq1hVGWojejaiLJDHs5CiA28mgL56N");

#[program]
pub mod brinell {
    use super::*;

    /// Creates the Config account naming the keeper.
    pub fn initialize(ctx: Context<Initialize>, keeper: Pubkey) -> Result<()> {
        instructions::initialize::handle_initialize(ctx, keeper)
    }

    /// Rotates the keeper. Admin only.
    pub fn set_keeper(ctx: Context<SetKeeper>, new_keeper: Pubkey) -> Result<()> {
        instructions::set_keeper::handle_set_keeper(ctx, new_keeper)
    }

    /// Writes (or replaces) the report for (market, reserve, scenario). Keeper only.
    pub fn publish_report(
        ctx: Context<PublishReport>,
        market: Pubkey,
        reserve: Pubkey,
        scenario: Scenario,
        figures: ReportFigures,
    ) -> Result<()> {
        instructions::publish_report::handle_publish_report(ctx, market, reserve, scenario, figures)
    }

    /// Read-only guard for other programs, called by CPI before accepting collateral.
    /// Fails with STALE, UNSAFE, UNTRUSTED_KEEPER or REPORT_MISMATCH.
    pub fn assert_safe(
        ctx: Context<AssertSafe>,
        expected_reserve: Pubkey,
        min_ratio_bps: u64,
        max_age_s: i64,
    ) -> Result<()> {
        instructions::assert_safe::handle_assert_safe(ctx, expected_reserve, min_ratio_bps, max_age_s)
    }
}
