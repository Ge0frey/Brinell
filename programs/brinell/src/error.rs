use anchor_lang::prelude::*;

/// Codes start at 6000. assert_safe's four outcomes come first so integrators
/// can match them as 6000–6003.
#[error_code]
pub enum BrinellError {
    #[msg("STALE: the report is older than the caller's max age")]
    Stale,
    #[msg("UNSAFE: the report is not Safe, or its cost-to-gain ratio is below the caller's minimum")]
    Unsafe,
    #[msg("UNTRUSTED_KEEPER: the report was not written by the configured keeper")]
    UntrustedKeeper,
    #[msg("REPORT_MISMATCH: the report is for a different reserve than the caller expects")]
    ReportMismatch,
    #[msg("NOT_KEEPER: only the configured keeper may publish reports")]
    NotKeeper,
    #[msg("SLOT_NOT_INCREASING: a report may only be replaced by one computed at a later slot")]
    SlotNotIncreasing,
    #[msg("INVALID_FIGURES: an Under review report must carry zero figures")]
    InvalidFigures,
}
