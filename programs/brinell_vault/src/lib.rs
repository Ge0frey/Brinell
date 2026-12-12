use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};
use brinell::{program::Brinell, state::Config, state::SafetyReport};

declare_id!("EhfXYj7j9QmfM4baxYrjRHVHFADUVTmoosvDPHetppRi");

#[constant]
pub const VAULT_SEED: &[u8] = b"vault";

#[constant]
pub const VAULT_TOKENS_SEED: &[u8] = b"vault_tokens";

/// A sample vault: one per guarded report, at PDA ["vault", report].
#[account]
#[derive(InitSpace)]
pub struct Vault {
    pub admin: Pubkey,
    pub report: Pubkey,
    pub expected_reserve: Pubkey,
    pub min_ratio_bps: u64,
    pub max_age_s: i64,
    pub mint: Pubkey,
    pub token_account: Pubkey,
    pub total_deposited: u64,
    pub bump: u8,
}

/// Offset 7000 keeps these apart from brinell's 6000–6006, which reach the
/// caller unchanged when assert_safe refuses inside the CPI.
#[error_code(offset = 7000)]
pub enum VaultError {
    #[msg("The deposit amount must be above zero")]
    ZeroAmount,
    #[msg("This is not the report the vault guards")]
    WrongReport,
}

#[program]
pub mod brinell_vault {
    use super::*;

    pub fn initialize_vault(
        ctx: Context<InitializeVault>,
        expected_reserve: Pubkey,
        min_ratio_bps: u64,
        max_age_s: i64,
    ) -> Result<()> {
        let vault = &mut ctx.accounts.vault;
        vault.admin = ctx.accounts.admin.key();
        vault.report = ctx.accounts.report.key();
        vault.expected_reserve = expected_reserve;
        vault.min_ratio_bps = min_ratio_bps;
        vault.max_age_s = max_age_s;
        vault.mint = ctx.accounts.mint.key();
        vault.token_account = ctx.accounts.vault_tokens.key();
        vault.total_deposited = 0;
        vault.bump = ctx.bumps.vault;
        Ok(())
    }

    /// Asks brinell whether the guarded report is safe, and only then moves the tokens.
    /// A refusal fails the whole transaction with brinell's error code.
    pub fn deposit(ctx: Context<Deposit>, amount: u64) -> Result<()> {
        require!(amount > 0, VaultError::ZeroAmount);
        let vault = &ctx.accounts.vault;

        brinell::cpi::assert_safe(
            CpiContext::new(
                ctx.accounts.brinell_program.key(),
                brinell::cpi::accounts::AssertSafe {
                    config: ctx.accounts.config.to_account_info(),
                    report: ctx.accounts.report.to_account_info(),
                },
            ),
            vault.expected_reserve,
            vault.min_ratio_bps,
            vault.max_age_s,
        )?;

        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.user_tokens.to_account_info(),
                    to: ctx.accounts.vault_tokens.to_account_info(),
                    authority: ctx.accounts.user.to_account_info(),
                },
            ),
            amount,
        )?;

        let vault = &mut ctx.accounts.vault;
        vault.total_deposited = vault.total_deposited.saturating_add(amount);
        Ok(())
    }
}

#[derive(Accounts)]
pub struct InitializeVault<'info> {
    #[account(
        init,
        payer = admin,
        space = 8 + Vault::INIT_SPACE,
        seeds = [VAULT_SEED, report.key().as_ref()],
        bump
    )]
    pub vault: Account<'info, Vault>,
    pub report: Account<'info, SafetyReport>,
    pub mint: Account<'info, Mint>,
    #[account(
        init,
        payer = admin,
        seeds = [VAULT_TOKENS_SEED, vault.key().as_ref()],
        bump,
        token::mint = mint,
        token::authority = vault
    )]
    pub vault_tokens: Account<'info, TokenAccount>,
    #[account(mut)]
    pub admin: Signer<'info>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Deposit<'info> {
    #[account(mut, seeds = [VAULT_SEED, vault.report.as_ref()], bump = vault.bump)]
    pub vault: Account<'info, Vault>,
    /// CHECK: must be the vault's own report; brinell checks the rest in assert_safe.
    #[account(address = vault.report @ VaultError::WrongReport)]
    pub report: UncheckedAccount<'info>,
    pub config: Account<'info, Config>,
    pub brinell_program: Program<'info, Brinell>,
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(mut, token::mint = vault.mint, token::authority = user)]
    pub user_tokens: Account<'info, TokenAccount>,
    #[account(mut, address = vault.token_account)]
    pub vault_tokens: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}
