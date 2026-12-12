use anchor_lang::prelude::*;

/// Who may publish reports. One per program, at PDA ["config"].
#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub keeper: Pubkey,
    pub version: u16,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace, Debug)]
pub enum Scenario {
    Live,
    WhatIf,
    Replay,
}

impl Scenario {
    pub fn seed(self) -> u8 {
        match self {
            Scenario::Live => 0,
            Scenario::WhatIf => 1,
            Scenario::Replay => 2,
        }
    }
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace, Debug)]
pub enum Status {
    Safe,
    Unsafe,
    UnderReview,
    NotPoolPriced,
}

/// Brinell's verdict on one (market, reserve, scenario), at PDA
/// ["report", market, reserve, [scenario]]. Money in micro-USD, caps in the
/// collateral's base units (u64::MAX means unbounded). Only the keeper writes it.
#[account]
#[derive(InitSpace)]
pub struct SafetyReport {
    pub market: Pubkey,
    pub reserve: Pubkey,
    pub collateral_mint: Pubkey,
    pub scenario: Scenario,
    pub status: Status,
    pub oracle_kind: u8,
    pub worst_move_bps: u32,
    pub cost_usd_micro: u64,
    pub gain_usd_micro: u64,
    pub margin_usd_micro: i64,
    pub ratio_bps: u64,
    pub safe_cap: u64,
    pub current_cap: u64,
    pub slot: u64,
    pub published_at: i64,
    pub inputs_hash: [u8; 32],
    pub keeper: Pubkey,
    pub engine_version: u16,
    pub bump: u8,
}

/// The figures a keeper publishes. Under review carries zero figures.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, PartialEq, Eq, Debug)]
pub struct ReportFigures {
    pub collateral_mint: Pubkey,
    pub status: Status,
    pub oracle_kind: u8,
    pub worst_move_bps: u32,
    pub cost_usd_micro: u64,
    pub gain_usd_micro: u64,
    pub margin_usd_micro: i64,
    pub ratio_bps: u64,
    pub safe_cap: u64,
    pub current_cap: u64,
    pub slot: u64,
    pub inputs_hash: [u8; 32],
    pub engine_version: u16,
}

impl ReportFigures {
    pub fn figures_are_zero(&self) -> bool {
        self.worst_move_bps == 0
            && self.cost_usd_micro == 0
            && self.gain_usd_micro == 0
            && self.margin_usd_micro == 0
            && self.ratio_bps == 0
            && self.safe_cap == 0
    }
}

#[event]
pub struct ReportPublished {
    pub report: Pubkey,
    pub market: Pubkey,
    pub reserve: Pubkey,
    pub scenario: Scenario,
    pub status: Status,
    pub margin_usd_micro: i64,
    pub ratio_bps: u64,
    pub safe_cap: u64,
    pub current_cap: u64,
    pub slot: u64,
    pub published_at: i64,
    pub inputs_hash: [u8; 32],
}
