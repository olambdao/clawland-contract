import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import {
  createAssociatedTokenAccountInstruction,
  getAssociatedTokenAddress,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { expect } from "chai";
import { GemPlayground } from "../target/types/gem_playground";

describe("gem-playground", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.GemPlayground as Program<GemPlayground>;
  const admin = provider.wallet;
  const treasury = anchor.web3.Keypair.generate();

  let gameStatePda: anchor.web3.PublicKey;
  let gameStateBump: number;
  let gemMintPda: anchor.web3.PublicKey;
  let vaultPda: anchor.web3.PublicKey;
  let playerGemAta: anchor.web3.PublicKey;

  before(async () => {
    // Derive PDAs
    [gameStatePda, gameStateBump] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("game_state"), admin.publicKey.toBuffer()],
      program.programId
    );

    [gemMintPda] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("gem_mint"), gameStatePda.toBuffer()],
      program.programId
    );

    [vaultPda] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("vault"), gameStatePda.toBuffer()],
      program.programId
    );

    playerGemAta = await getAssociatedTokenAddress(gemMintPda, admin.publicKey);
  });

  it("Initializes the playground", async () => {
    const tx = await program.methods
      .initialize()
      .accounts({
        admin: admin.publicKey,
        gameState: gameStatePda,
        gemMint: gemMintPda,
        vault: vaultPda,
        treasury: treasury.publicKey,
        systemProgram: anchor.web3.SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        rent: anchor.web3.SYSVAR_RENT_PUBKEY,
      })
      .rpc();

    console.log("Initialize tx:", tx);

    const state = await program.account.gameState.fetch(gameStatePda);
    expect(state.admin.toString()).to.equal(admin.publicKey.toString());
    expect(state.treasury.toString()).to.equal(treasury.publicKey.toString());
    expect(state.redeemEnabled).to.be.true;
    console.log("✅ Playground initialized");
  });

  it("Creates player GEM token account", async () => {
    const ix = createAssociatedTokenAccountInstruction(
      admin.publicKey,
      playerGemAta,
      admin.publicKey,
      gemMintPda
    );
    const tx = new anchor.web3.Transaction().add(ix);
    await provider.sendAndConfirm(tx);
    console.log("✅ Player GEM ATA created:", playerGemAta.toString());
  });

  it("Mints GEM with 1 SOL → 10,000 GEM", async () => {
    const solAmount = new anchor.BN(anchor.web3.LAMPORTS_PER_SOL); // 1 SOL

    const tx = await program.methods
      .mintGems(solAmount)
      .accounts({
        player: admin.publicKey,
        gameState: gameStatePda,
        gemMint: gemMintPda,
        vault: vaultPda,
        playerGemAccount: playerGemAta,
        systemProgram: anchor.web3.SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .rpc();

    console.log("Mint tx:", tx);

    // Check GEM balance: 10000 * 10^6 = 10_000_000_000
    const balance = await provider.connection.getTokenAccountBalance(playerGemAta);
    expect(Number(balance.value.amount)).to.equal(10_000_000_000);
    console.log("✅ Minted 10,000 GEM (balance:", balance.value.uiAmountString, ")");
  });

  it("Plays odd/even game", async () => {
    const betAmount = new anchor.BN(100_000_000); // 100 GEM
    const choice = 0; // even

    const balanceBefore = await provider.connection.getTokenAccountBalance(playerGemAta);

    const tx = await program.methods
      .playOddEven(betAmount, choice)
      .accounts({
        player: admin.publicKey,
        gameState: gameStatePda,
        gemMint: gemMintPda,
        playerGemAccount: playerGemAta,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .rpc();

    console.log("Game tx:", tx);

    const balanceAfter = await provider.connection.getTokenAccountBalance(playerGemAta);
    const before = Number(balanceBefore.value.amount);
    const after = Number(balanceAfter.value.amount);

    if (after > before) {
      console.log("🎉 Won! Balance:", before, "→", after);
    } else {
      console.log("💀 Lost! Balance:", before, "→", after);
    }

    const state = await program.account.gameState.fetch(gameStatePda);
    expect(state.totalGamesPlayed.toNumber()).to.equal(1);
    console.log("✅ Game played, total games:", state.totalGamesPlayed.toString());
  });

  it("Redeems GEM for SOL (5% fee)", async () => {
    const redeemAmount = new anchor.BN(1_000_000_000); // 1000 GEM

    const vaultBalanceBefore = await provider.connection.getBalance(vaultPda);
    const playerBalanceBefore = await provider.connection.getBalance(admin.publicKey);

    const tx = await program.methods
      .redeemGems(redeemAmount)
      .accounts({
        player: admin.publicKey,
        gameState: gameStatePda,
        gemMint: gemMintPda,
        vault: vaultPda,
        treasury: treasury.publicKey,
        playerGemAccount: playerGemAta,
        systemProgram: anchor.web3.SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .rpc();

    console.log("Redeem tx:", tx);

    const vaultBalanceAfter = await provider.connection.getBalance(vaultPda);
    const treasuryBalance = await provider.connection.getBalance(treasury.publicKey);

    // 1000 GEM = 0.1 SOL, fee = 0.005 SOL (5000000 lamports)
    console.log("Vault balance change:", vaultBalanceBefore - vaultBalanceAfter, "lamports");
    console.log("Treasury received:", treasuryBalance, "lamports");
    expect(treasuryBalance).to.equal(5_000_000); // 5% of 0.1 SOL
    console.log("✅ Redeemed 1000 GEM, treasury got 5% fee");
  });

  it("Admin toggles redeem off", async () => {
    await program.methods
      .toggleRedeem(false)
      .accounts({
        admin: admin.publicKey,
        gameState: gameStatePda,
      })
      .rpc();

    const state = await program.account.gameState.fetch(gameStatePda);
    expect(state.redeemEnabled).to.be.false;
    console.log("✅ Redeem disabled");
  });

  it("Redeem fails when disabled", async () => {
    try {
      await program.methods
        .redeemGems(new anchor.BN(100_000_000))
        .accounts({
          player: admin.publicKey,
          gameState: gameStatePda,
          gemMint: gemMintPda,
          vault: vaultPda,
          treasury: treasury.publicKey,
          playerGemAccount: playerGemAta,
          systemProgram: anchor.web3.SystemProgram.programId,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .rpc();
      expect.fail("Should have thrown");
    } catch (err: any) {
      expect(err.error.errorCode.code).to.equal("RedeemDisabled");
      console.log("✅ Redeem correctly rejected when disabled");
    }
  });

  it("Admin toggles redeem back on", async () => {
    await program.methods
      .toggleRedeem(true)
      .accounts({
        admin: admin.publicKey,
        gameState: gameStatePda,
      })
      .rpc();

    const state = await program.account.gameState.fetch(gameStatePda);
    expect(state.redeemEnabled).to.be.true;
    console.log("✅ Redeem re-enabled");
  });
});
