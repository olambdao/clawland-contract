use anchor_lang::prelude::*;
use anchor_lang::system_program;
use anchor_spl::token::{self, Burn, Mint, MintTo, Token, TokenAccount};

declare_id!("8ZLf8qAnRpUdujKnQNYSphgurdswGrRu4vRWXNofM19Q");

/// 1 SOL = 10_000 GEM (GEM has 6 decimals)
const GEMS_PER_SOL: u64 = 10_000_000_000; // 10000 * 10^6
const SOL_DECIMALS: u64 = 1_000_000_000; // lamports per SOL
const REDEEM_FEE_BPS: u64 = 500; // 5% = 500 basis points
const BPS_DENOMINATOR: u64 = 10_000;

#[program]
pub mod gem_playground {
    use super::*;

    /// Initialize the playground: create GEM mint, vault, and game state.
    pub fn initialize(ctx: Context<Initialize>) -> Result<()> {
        let state = &mut ctx.accounts.game_state;
        state.admin = ctx.accounts.admin.key();
        state.treasury = ctx.accounts.treasury.key();
        state.gem_mint = ctx.accounts.gem_mint.key();
        state.vault_bump = ctx.bumps.vault;
        state.state_bump = ctx.bumps.game_state;
        state.mint_bump = ctx.bumps.gem_mint;
        state.redeem_enabled = true;
        state.total_games_played = 0;
        state.total_gems_minted = 0;
        state.total_gems_burned = 0;

        msg!("GEM Playground initialized!");
        Ok(())
    }

    /// Mint GEM tokens by depositing SOL. 1 SOL = 10,000 GEM.
    pub fn mint_gems(ctx: Context<MintGems>, sol_amount: u64) -> Result<()> {
        require!(sol_amount > 0, PlaygroundError::ZeroAmount);

        // Calculate GEM amount: sol_amount (lamports) * GEMS_PER_SOL / SOL_DECIMALS
        let gem_amount = sol_amount
            .checked_mul(GEMS_PER_SOL)
            .ok_or(PlaygroundError::MathOverflow)?
            .checked_div(SOL_DECIMALS)
            .ok_or(PlaygroundError::MathOverflow)?;

        // Transfer SOL from player to vault
        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer {
                    from: ctx.accounts.player.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                },
            ),
            sol_amount,
        )?;

        // Mint GEM tokens to player's token account
        let state_key = ctx.accounts.game_state.key();
        let seeds = &[b"gem_mint", state_key.as_ref(), &[ctx.accounts.game_state.mint_bump]];
        let signer_seeds = &[&seeds[..]];

        token::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                MintTo {
                    mint: ctx.accounts.gem_mint.to_account_info(),
                    to: ctx.accounts.player_gem_account.to_account_info(),
                    authority: ctx.accounts.gem_mint.to_account_info(),
                },
                signer_seeds,
            ),
            gem_amount,
        )?;

        let state = &mut ctx.accounts.game_state;
        state.total_gems_minted = state.total_gems_minted.checked_add(gem_amount).unwrap();

        msg!(
            "Minted {} GEM for {} lamports SOL",
            gem_amount,
            sol_amount
        );
        Ok(())
    }

    /// Redeem GEM tokens for SOL. 5% fee goes to treasury.
    pub fn redeem_gems(ctx: Context<RedeemGems>, gem_amount: u64) -> Result<()> {
        require!(gem_amount > 0, PlaygroundError::ZeroAmount);
        require!(
            ctx.accounts.game_state.redeem_enabled,
            PlaygroundError::RedeemDisabled
        );

        // Calculate SOL amount: gem_amount * SOL_DECIMALS / GEMS_PER_SOL
        let gross_sol = gem_amount
            .checked_mul(SOL_DECIMALS)
            .ok_or(PlaygroundError::MathOverflow)?
            .checked_div(GEMS_PER_SOL)
            .ok_or(PlaygroundError::MathOverflow)?;

        // Calculate fee (5%)
        let fee = gross_sol
            .checked_mul(REDEEM_FEE_BPS)
            .ok_or(PlaygroundError::MathOverflow)?
            .checked_div(BPS_DENOMINATOR)
            .ok_or(PlaygroundError::MathOverflow)?;

        let net_sol = gross_sol.checked_sub(fee).ok_or(PlaygroundError::MathOverflow)?;

        require!(net_sol > 0, PlaygroundError::AmountTooSmall);

        // Burn GEM tokens from player
        let state_key = ctx.accounts.game_state.key();
        token::burn(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Burn {
                    mint: ctx.accounts.gem_mint.to_account_info(),
                    from: ctx.accounts.player_gem_account.to_account_info(),
                    authority: ctx.accounts.player.to_account_info(),
                },
            ),
            gem_amount,
        )?;

        // Transfer SOL from vault to player (net) and treasury (fee)
        let vault_seeds = &[
            b"vault" as &[u8],
            state_key.as_ref(),
            &[ctx.accounts.game_state.vault_bump],
        ];
        let vault_signer = &[&vault_seeds[..]];

        // Net SOL to player
        system_program::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer {
                    from: ctx.accounts.vault.to_account_info(),
                    to: ctx.accounts.player.to_account_info(),
                },
                vault_signer,
            ),
            net_sol,
        )?;

        // Fee to treasury
        if fee > 0 {
            system_program::transfer(
                CpiContext::new_with_signer(
                    ctx.accounts.system_program.to_account_info(),
                    system_program::Transfer {
                        from: ctx.accounts.vault.to_account_info(),
                        to: ctx.accounts.treasury.to_account_info(),
                    },
                    vault_signer,
                ),
                fee,
            )?;
        }

        let state = &mut ctx.accounts.game_state;
        state.total_gems_burned = state.total_gems_burned.checked_add(gem_amount).unwrap();

        msg!(
            "Redeemed {} GEM for {} lamports (fee: {} lamports)",
            gem_amount,
            net_sol,
            fee
        );
        Ok(())
    }

    /// Admin updates the treasury address.
    pub fn update_treasury(ctx: Context<AdminAction>, new_treasury: Pubkey) -> Result<()> {
        ctx.accounts.game_state.treasury = new_treasury;
        msg!("Treasury updated to {}", new_treasury);
        Ok(())
    }

    /// Admin toggles the redeem feature on/off.
    pub fn toggle_redeem(ctx: Context<AdminAction>, enabled: bool) -> Result<()> {
        ctx.accounts.game_state.redeem_enabled = enabled;
        msg!("Redeem is now {}", if enabled { "enabled" } else { "disabled" });
        Ok(())
    }

    /// Play odd/even game. Player picks odd (1) or even (0), bets GEM.
    /// Win = 2x GEM, Lose = lose bet.
    pub fn play_odd_even(ctx: Context<PlayGame>, bet_amount: u64, choice: u8) -> Result<()> {
        require!(bet_amount > 0, PlaygroundError::ZeroAmount);
        require!(choice <= 1, PlaygroundError::InvalidChoice);

        // Burn the bet amount from player
        token::burn(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Burn {
                    mint: ctx.accounts.gem_mint.to_account_info(),
                    from: ctx.accounts.player_gem_account.to_account_info(),
                    authority: ctx.accounts.player.to_account_info(),
                },
            ),
            bet_amount,
        )?;

        // Generate pseudo-random result using slot + blockhash + player key
        let clock = Clock::get()?;
        let slot_bytes = clock.slot.to_le_bytes();
        let unix_bytes = clock.unix_timestamp.to_le_bytes();
        let player_key = ctx.accounts.player.key();

        // Hash multiple entropy sources using simple XOR-based mixing
        let mut seed: [u8; 32] = [0u8; 32];
        // Mix slot bytes
        for (i, b) in slot_bytes.iter().enumerate() {
            seed[i % 32] ^= b;
        }
        // Mix timestamp bytes
        for (i, b) in unix_bytes.iter().enumerate() {
            seed[(i + 8) % 32] ^= b;
        }
        // Mix player key
        for (i, b) in player_key.as_ref().iter().enumerate() {
            seed[i % 32] = seed[i % 32].wrapping_add(*b);
        }

        // Result: last byte mod 2 → 0 (even) or 1 (odd)
        let result = seed[31] % 2;
        let won = result == choice;

        if won {
            // Mint 2x the bet amount
            let payout = bet_amount.checked_mul(2).ok_or(PlaygroundError::MathOverflow)?;
            let state_key = ctx.accounts.game_state.key();
            let seeds = &[b"gem_mint", state_key.as_ref(), &[ctx.accounts.game_state.mint_bump]];
            let signer_seeds = &[&seeds[..]];

            token::mint_to(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.to_account_info(),
                    MintTo {
                        mint: ctx.accounts.gem_mint.to_account_info(),
                        to: ctx.accounts.player_gem_account.to_account_info(),
                        authority: ctx.accounts.gem_mint.to_account_info(),
                    },
                    signer_seeds,
                ),
                payout,
            )?;

            msg!("🎉 Player WON! Bet: {} GEM, Payout: {} GEM", bet_amount, payout);
        } else {
            msg!("💀 Player LOST! Bet: {} GEM burned", bet_amount);
        }

        let state = &mut ctx.accounts.game_state;
        state.total_games_played = state.total_games_played.checked_add(1).unwrap();

        // Emit game result event
        emit!(GameResult {
            player: ctx.accounts.player.key(),
            bet_amount,
            choice,
            result,
            won,
            slot: clock.slot,
        });

        Ok(())
    }
}

// ── Accounts ──────────────────────────────────────────────

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,

    #[account(
        init,
        payer = admin,
        space = 8 + GameState::INIT_SPACE,
        seeds = [b"game_state", admin.key().as_ref()],
        bump,
    )]
    pub game_state: Account<'info, GameState>,

    #[account(
        init,
        payer = admin,
        mint::decimals = 6,
        mint::authority = gem_mint,
        seeds = [b"gem_mint", game_state.key().as_ref()],
        bump,
    )]
    pub gem_mint: Account<'info, Mint>,

    /// CHECK: Vault PDA that holds SOL, no data needed.
    #[account(
        mut,
        seeds = [b"vault", game_state.key().as_ref()],
        bump,
    )]
    pub vault: SystemAccount<'info>,

    /// CHECK: Treasury wallet to receive redeem fees.
    pub treasury: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
    pub rent: Sysvar<'info, Rent>,
}

#[derive(Accounts)]
pub struct MintGems<'info> {
    #[account(mut)]
    pub player: Signer<'info>,

    #[account(
        mut,
        seeds = [b"game_state", game_state.admin.as_ref()],
        bump = game_state.state_bump,
    )]
    pub game_state: Account<'info, GameState>,

    #[account(
        mut,
        seeds = [b"gem_mint", game_state.key().as_ref()],
        bump = game_state.mint_bump,
    )]
    pub gem_mint: Account<'info, Mint>,

    #[account(
        mut,
        seeds = [b"vault", game_state.key().as_ref()],
        bump = game_state.vault_bump,
    )]
    pub vault: SystemAccount<'info>,

    #[account(
        mut,
        token::mint = gem_mint,
        token::authority = player,
    )]
    pub player_gem_account: Account<'info, TokenAccount>,

    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct RedeemGems<'info> {
    #[account(mut)]
    pub player: Signer<'info>,

    #[account(
        mut,
        seeds = [b"game_state", game_state.admin.as_ref()],
        bump = game_state.state_bump,
    )]
    pub game_state: Account<'info, GameState>,

    #[account(
        mut,
        seeds = [b"gem_mint", game_state.key().as_ref()],
        bump = game_state.mint_bump,
    )]
    pub gem_mint: Account<'info, Mint>,

    #[account(
        mut,
        seeds = [b"vault", game_state.key().as_ref()],
        bump = game_state.vault_bump,
    )]
    pub vault: SystemAccount<'info>,

    /// CHECK: Treasury receives fees, validated against game_state.
    #[account(
        mut,
        constraint = treasury.key() == game_state.treasury @ PlaygroundError::InvalidTreasury,
    )]
    pub treasury: UncheckedAccount<'info>,

    #[account(
        mut,
        token::mint = gem_mint,
        token::authority = player,
    )]
    pub player_gem_account: Account<'info, TokenAccount>,

    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct AdminAction<'info> {
    #[account(
        constraint = admin.key() == game_state.admin @ PlaygroundError::Unauthorized,
    )]
    pub admin: Signer<'info>,

    #[account(
        mut,
        seeds = [b"game_state", game_state.admin.as_ref()],
        bump = game_state.state_bump,
    )]
    pub game_state: Account<'info, GameState>,
}

#[derive(Accounts)]
pub struct PlayGame<'info> {
    #[account(mut)]
    pub player: Signer<'info>,

    #[account(
        mut,
        seeds = [b"game_state", game_state.admin.as_ref()],
        bump = game_state.state_bump,
    )]
    pub game_state: Account<'info, GameState>,

    #[account(
        mut,
        seeds = [b"gem_mint", game_state.key().as_ref()],
        bump = game_state.mint_bump,
    )]
    pub gem_mint: Account<'info, Mint>,

    #[account(
        mut,
        token::mint = gem_mint,
        token::authority = player,
    )]
    pub player_gem_account: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
}

// ── State ─────────────────────────────────────────────────

#[account]
#[derive(InitSpace)]
pub struct GameState {
    pub admin: Pubkey,        // 32
    pub treasury: Pubkey,     // 32
    pub gem_mint: Pubkey,     // 32
    pub vault_bump: u8,       // 1
    pub state_bump: u8,       // 1
    pub mint_bump: u8,        // 1
    pub redeem_enabled: bool, // 1
    pub total_games_played: u64, // 8
    pub total_gems_minted: u64,  // 8
    pub total_gems_burned: u64,  // 8
}

// ── Events ────────────────────────────────────────────────

#[event]
pub struct GameResult {
    pub player: Pubkey,
    pub bet_amount: u64,
    pub choice: u8,    // 0 = even, 1 = odd
    pub result: u8,    // 0 = even, 1 = odd
    pub won: bool,
    pub slot: u64,
}

// ── Errors ────────────────────────────────────────────────

#[error_code]
pub enum PlaygroundError {
    #[msg("Amount must be greater than zero")]
    ZeroAmount,
    #[msg("Math overflow")]
    MathOverflow,
    #[msg("Redeem is currently disabled")]
    RedeemDisabled,
    #[msg("Only admin can perform this action")]
    Unauthorized,
    #[msg("Invalid treasury account")]
    InvalidTreasury,
    #[msg("Choice must be 0 (even) or 1 (odd)")]
    InvalidChoice,
    #[msg("Amount too small after fee deduction")]
    AmountTooSmall,
}
