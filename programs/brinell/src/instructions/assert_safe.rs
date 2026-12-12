use anchor_lang::prelude::*;

use crate::{
    constants::*,
    error::BrinellError,
    state::{Config, SafetyReport, Status},
};

#[derive(Accounts)]
pub struct AssertSafe<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    /// Must be Brinell's own PDA for the report's (market, reserve, scenario):
    /// a look-alike account owned by another program fails here.
    #[account(
        seeds = [REPORT_SEED, report.market.as_ref(), report.reserve.as_ref(), &[report.scenario.seed()]],
        bump = report.bump
    )]
    pub report: Account<'info, SafetyReport>,
}

/// The guard, in order: the report is for the expected reserve, written by the
/// configured keeper, no older than max_age_s, and Safe with a cost-to-gain ratio
/// of at least min_ratio_bps. Not pool-priced passes: pool trades can't move it.
/// Unsafe and Under review fail closed.
pub fn handle_assert_safe(
    ctx: Context<AssertSafe>,
    expected_reserve: Pubkey,
    min_ratio_bps: u64,
    max_age_s: i64,
) -> Result<()> {
    let report = &ctx.accounts.report;
    require_keys_eq!(report.reserve, expected_reserve, BrinellError::ReportMismatch);
    require_keys_eq!(report.keeper, ctx.accounts.config.keeper, BrinellError::UntrustedKeeper);

    let now = Clock::get()?.unix_timestamp;
    let age = now.saturating_sub(report.published_at);
    require!(age <= max_age_s, BrinellError::Stale);

    match report.status {
        Status::NotPoolPriced => Ok(()),
        Status::Safe if report.ratio_bps >= min_ratio_bps => Ok(()),
        _ => err!(BrinellError::Unsafe),
    }
}
