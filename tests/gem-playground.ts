import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import {
  createAssociatedTokenAccountInstruction,
  createInitializeMintInstruction,
  createMintToInstruction,
  getAssociatedTokenAddress,
  getMint,
  MINT_SIZE,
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

  // Mock USDC mint (we create our own for localnet testing)
  const usdcMintKeypair = anchor.web3.Keypair.generate();
  let usdcMint: anchor.web3.PublicKey;

  let gameStatePda: anchor.web3.PublicKey;
  let gemMintPda: anchor.web3.PublicKey;
  let usdcVaultPda: anchor.web3.PublicKey;
  let playerGemAta: anchor.web3.PublicKey;
  let playerUsdcAta: anchor.web3.PublicKey;
  let treasuryUsdcAta: anchor.web3.PublicKey;

  before(async () => {
    usdcMint = usdcMintKeypair.publicKey;

    // Create mock USDC mint (6 decimals, like real USDC)
    const lamports = await provider.connection.getMinimumBalanceForRentExemption(MINT_SIZE);
    const createMintTx = new anchor.web3.Transaction().add(
      anchor.web3.SystemProgram.createAccount({
        fromPubkey: admin.publicKey,
        newAccountPubkey: usdcMint,
        space: MINT_SIZE,
        lamports,
        programId: TOKEN_PROGRAM_ID,
      }),
      createInitializeMintInstruction(usdcMint, 6, admin.publicKey, null)
    );
    await provider.sendAndConfirm(createMintTx, [usdcMintKeypair]);
    console.log("Mock USDC mint created:", usdcMint.toString());

    // Create player USDC ATA and mint some test USDC
    playerUsdcAta = await getAssociatedTokenAddress(usdcMint, admin.publicKey);
    const createAtaTx = new anchor.web3.Transaction().add(
      createAssociatedTokenAccountInstruction(admin.publicKey, playerUsdcAta, admin.publicKey, usdcMint)
    );
    await provider.sendAndConfirm(createAtaTx);

    // Mint 1000 USDC to player (1000 * 10^6 = 1_000_000_000)
    const mintUsdcTx = new anchor.web3.Transaction().add(
      createMintToInstruction(usdcMint, playerUsdcAta, admin.publicKey, 1_000_000_000)
    );
    await provider.sendAndConfirm(mintUsdcTx);
    console.log("Minted 1000 USDC to player");

    // Create treasury USDC ATA
    treasuryUsdcAta = await getAssociatedTokenAddress(usdcMint, treasury.publicKey);
    const createTreasuryAtaTx = new anchor.web3.Transaction().add(
      createAssociatedTokenAccountInstruction(admin.publicKey, treasuryUsdcAta, treasury.publicKey, usdcMint)
    );
    await provider.sendAndConfirm(createTreasuryAtaTx);
    console.log("Treasury USDC ATA created");

    // Derive PDAs
    [gameStatePda] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("game_state"), admin.publicKey.toBuffer()],
      program.programId
    );

    [gemMintPda] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("gem_mint"), gameStatePda.toBuffer()],
      program.programId
    );

    [usdcVaultPda] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("usdc_vault"), gameStatePda.toBuffer()],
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
        usdcMint: usdcMint,
        usdcVault: usdcVaultPda,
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
    expect(state.usdcMint.toString()).to.equal(usdcMint.toString());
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

  it("Mints GEM with 10 USDC → 1,000 GEM", async () => {
    const usdcAmount = new anchor.BN(10_000_000); // 10 USDC (10 * 10^6)

    const usdcBefore = await provider.connection.getTokenAccountBalance(playerUsdcAta);
    console.log("USDC before:", usdcBefore.value.uiAmountString);

    const tx = await program.methods
      .mintGems(usdcAmount)
      .accounts({
        player: admin.publicKey,
        gameState: gameStatePda,
        gemMint: gemMintPda,
        playerUsdcAccount: playerUsdcAta,
        usdcVault: usdcVaultPda,
        playerGemAccount: playerGemAta,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .rpc();

    console.log("Mint tx:", tx);

    // Check GEM balance: 10 USDC * 100 = 1000 GEM = 1_000_000_000 base units
    const gemBalance = await provider.connection.getTokenAccountBalance(playerGemAta);
    expect(Number(gemBalance.value.amount)).to.equal(1_000_000_000);

    const usdcAfter = await provider.connection.getTokenAccountBalance(playerUsdcAta);
    console.log("USDC after:", usdcAfter.value.uiAmountString);
    console.log("✅ Minted 1,000 GEM (balance:", gemBalance.value.uiAmountString, ")");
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
      console.log("🎉 Won! Balance:", before / 1e6, "→", after / 1e6, "GEM");
    } else {
      console.log("💀 Lost! Balance:", before / 1e6, "→", after / 1e6, "GEM");
    }

    const state = await program.account.gameState.fetch(gameStatePda);
    expect(state.totalGamesPlayed.toNumber()).to.equal(1);
    console.log("✅ Game played, total games:", state.totalGamesPlayed.toString());
  });

  it("Redeems GEM for USDC (5% fee)", async () => {
    const redeemAmount = new anchor.BN(500_000_000); // 500 GEM

    const playerUsdcBefore = await provider.connection.getTokenAccountBalance(playerUsdcAta);

    const tx = await program.methods
      .redeemGems(redeemAmount)
      .accounts({
        player: admin.publicKey,
        gameState: gameStatePda,
        gemMint: gemMintPda,
        playerUsdcAccount: playerUsdcAta,
        usdcVault: usdcVaultPda,
        treasuryUsdcAccount: treasuryUsdcAta,
        playerGemAccount: playerGemAta,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .rpc();

    console.log("Redeem tx:", tx);

    const playerUsdcAfter = await provider.connection.getTokenAccountBalance(playerUsdcAta);
    const treasuryUsdcBalance = await provider.connection.getTokenAccountBalance(treasuryUsdcAta);

    // 500 GEM = 5 USDC gross, fee = 0.25 USDC, net = 4.75 USDC
    const usdcReceived = Number(playerUsdcAfter.value.amount) - Number(playerUsdcBefore.value.amount);
    console.log("Player received:", usdcReceived / 1e6, "USDC");
    console.log("Treasury received:", Number(treasuryUsdcBalance.value.amount) / 1e6, "USDC");

    expect(usdcReceived).to.equal(4_750_000); // 4.75 USDC
    expect(Number(treasuryUsdcBalance.value.amount)).to.equal(250_000); // 0.25 USDC
    console.log("✅ Redeemed 500 GEM, treasury got 5% fee");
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
          playerUsdcAccount: playerUsdcAta,
          usdcVault: usdcVaultPda,
          treasuryUsdcAccount: treasuryUsdcAta,
          playerGemAccount: playerGemAta,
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
