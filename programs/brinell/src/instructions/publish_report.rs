use anchor_lang::prelude::*;

use crate::{
    constants::*,
    error::BrinellError,
    state::{Config, ReportFigures, ReportPublished, SafetyReport, Scenario, Status},
};

#[derive(Accounts)]
#[instruction(market: Pubkey, reserve: Pubkey, scenario: Scenario)]
pub struct PublishReport<'info> {
    #[account(
        seeds = [CONFIG_SEED],
        bump = config.bump,
        constraint = config.keeper == keeper.key() @ BrinellError::NotKeeper
    )]
    pub config: Account<'info, Config>,
    #[account(
        init_if_needed,
        payer = keeper,
        space = 8 + SafetyReport::INIT_SPACE,
        seeds = [REPORT_SEED, market.as_ref(), reserve.as_ref(), &[scenario.seed()]],
        bump
    )]
    pub report: Account<'info, SafetyReport>,
    #[account(mut)]
    pub keeper: Signer<'info>,
    pub system_program: Program<'info, System>,
}

pub fn handle_publish_report(
    ctx: Context<PublishReport>,
    market: Pubkey,
    reserve: Pubkey,
    scenario: Scenario,
    figures: ReportFigures,
) -> Result<()> {
    let report = &mut ctx.accounts.report;
    // A fresh account has slot 0, so the first publish needs any slot above 0.
    require!(figures.slot > report.slot, BrinellError::SlotNotIncreasing);
    // An Under review report withholds every figure Brinell computed.
    if figures.status == Status::UnderReview {
        require!(figures.figures_are_zero(), BrinellError::InvalidFigures);
    }

    let now = Clock::get()?.unix_timestamp;
    report.market = market;
    report.reserve = reserve;
    report.collateral_mint = figures.collateral_mint;
    report.scenario = scenario;
    report.status = figures.status;
    report.oracle_kind = figures.oracle_kind;
    report.worst_move_bps = figures.worst_move_bps;
    report.cost_usd_micro = figures.cost_usd_micro;
    report.gain_usd_micro = figures.gain_usd_micro;
    report.margin_usd_micro = figures.margin_usd_micro;
    report.ratio_bps = figures.ratio_bps;
    report.safe_cap = figures.safe_cap;
    report.current_cap = figures.current_cap;
    report.slot = figures.slot;
    report.published_at = now;
    report.inputs_hash = figures.inputs_hash;
    report.keeper = ctx.accounts.keeper.key();
    report.engine_version = figures.engine_version;
    report.bump = ctx.bumps.report;

    emit!(ReportPublished {
        report: report.key(),
        market,
        reserve,
        scenario,
        status: report.status,
        margin_usd_micro: report.margin_usd_micro,
        ratio_bps: report.ratio_bps,
        safe_cap: report.safe_cap,
        current_cap: report.current_cap,
        slot: report.slot,
        published_at: now,
        inputs_hash: report.inputs_hash,
    });
    Ok(())
}
