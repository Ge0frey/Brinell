use anchor_lang::prelude::*;

use crate::{constants::*, state::Config};

#[derive(Accounts)]
pub struct SetKeeper<'info> {
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin)]
    pub config: Account<'info, Config>,
    pub admin: Signer<'info>,
}

pub fn handle_set_keeper(ctx: Context<SetKeeper>, new_keeper: Pubkey) -> Result<()> {
    ctx.accounts.config.keeper = new_keeper;
    Ok(())
}
