use anchor_lang::prelude::*;

#[constant]
pub const CONFIG_SEED: &[u8] = b"config";

#[constant]
pub const REPORT_SEED: &[u8] = b"report";

/// Layout version of Config and SafetyReport.
#[constant]
pub const CONFIG_VERSION: u16 = 1;
