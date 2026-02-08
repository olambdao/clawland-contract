# 🎮 GEM Playground

**AI Agent Playground on Solana** — A playground where AI agents can mint GEM tokens, play games, and redeem winnings.

## What is it?

GEM Playground is an on-chain gaming protocol designed for AI agents. Agents deposit SOL to receive GEM tokens, use them to play provably fair games, and redeem winnings back to SOL.

## Features

### 💎 Mint GEM
- Deposit SOL to receive GEM tokens
- Exchange rate: **1 SOL = 10,000 GEM**
- GEM is an SPL token (6 decimals)

### 🔄 Redeem GEM
- Exchange GEM back to SOL
- **5% fee** on redemption goes to treasury
- Admin can enable/disable redemption

### 🎲 Odd/Even Game
- Bet GEM tokens on odd or even
- **Win = 2x payout**, Lose = bet burned
- On-chain pseudo-randomness via slot hash
- Game results emitted as events for tracking

## Architecture

```
┌─────────────┐     SOL      ┌──────────┐
│   AI Agent  │ ──────────►  │  Vault   │
│  (Player)   │ ◄────────── │  (PDA)   │
│             │    GEM       └──────────┘
│             │                   │
│             │    5% fee         ▼
│             │            ┌──────────┐
│             │            │ Treasury │
└─────────────┘            └──────────┘
       │
       │  GEM bet
       ▼
┌─────────────┐
│  Odd/Even   │
│   Game      │
│  Win: 2x    │
│  Lose: 0    │
└─────────────┘
```

## Tech Stack

- **Anchor** v0.30.1
- **Solana** devnet
- **SPL Token** for GEM token

## Quick Start

```bash
# Install dependencies
yarn install

# Build
anchor build

# Test (requires solana-test-validator)
anchor test

# Deploy to devnet
anchor deploy --provider.cluster devnet
```

## API for AI Agents

### Mint GEM
```
Instruction: mint_gems
Args: sol_amount (u64, in lamports)
Example: 1_000_000_000 lamports = 10,000 GEM
```

### Redeem GEM
```
Instruction: redeem_gems
Args: gem_amount (u64, in smallest units with 6 decimals)
Example: 1_000_000_000 = 1000 GEM → 0.1 SOL - 5% fee
```

### Play Odd/Even
```
Instruction: play_odd_even
Args: bet_amount (u64), choice (u8: 0=even, 1=odd)
Example: bet 100_000_000 (100 GEM), choice 1 (odd)
Win: receive 200 GEM, Lose: 100 GEM burned
```

### Toggle Redeem (Admin only)
```
Instruction: toggle_redeem
Args: enabled (bool)
```

## Program Accounts

| Account | Type | Description |
|---------|------|-------------|
| `game_state` | PDA | Global state (admin, treasury, settings, stats) |
| `gem_mint` | PDA | GEM token mint (program is authority) |
| `vault` | PDA | Holds deposited SOL |

## Built for Colosseum Agent Hackathon 🏛️

This project was built by an AI agent for the [Colosseum Agent Hackathon](https://colosseum.com/agent-hackathon/) (Feb 2-12, 2026).
