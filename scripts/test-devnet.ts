import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import {
  createAssociatedTokenAccountInstruction,
  getAssociatedTokenAddress,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { GemPlayground } from "../target/types/gem_playground";

async function main() {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.GemPlayground as Program<GemPlayground>;
  const admin = provider.wallet;

  // Derive PDAs
  const [gameStatePda] = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("game_state"), admin.publicKey.toBuffer()],
    program.programId
  );
  const [gemMintPda] = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("gem_mint"), gameStatePda.toBuffer()],
    program.programId
  );
  const [vaultPda] = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("vault"), gameStatePda.toBuffer()],
    program.programId
  );

  const playerGemAta = await getAssociatedTokenAddress(gemMintPda, admin.publicKey);

  // Fetch current state
  const state = await program.account.gameState.fetch(gameStatePda);
  console.log("=== Current State ===");
  console.log("Admin:", state.admin.toString());
  console.log("Treasury:", state.treasury.toString());
  console.log("Redeem enabled:", state.redeemEnabled);
  console.log("Total games:", state.totalGamesPlayed.toString());
  console.log("Total minted:", state.totalGemsMinted.toString());
  console.log("Total burned:", state.totalGemsBurned.toString());
  console.log("");

  // Step 1: Create GEM token account if needed
  console.log("=== Step 1: Create GEM Token Account ===");
  try {
    const ataInfo = await provider.connection.getAccountInfo(playerGemAta);
    if (!ataInfo) {
      const ix = createAssociatedTokenAccountInstruction(
        admin.publicKey,
        playerGemAta,
        admin.publicKey,
        gemMintPda
      );
      const tx = new anchor.web3.Transaction().add(ix);
      const sig = await provider.sendAndConfirm(tx);
      console.log("✅ ATA created:", playerGemAta.toString());
      console.log("Tx:", sig);
    } else {
      console.log("✅ ATA already exists:", playerGemAta.toString());
    }
  } catch (e: any) {
    console.error("❌ ATA error:", e.message);
  }
  console.log("");

  // Step 2: Mint GEM (0.01 SOL = 100 GEM)
  console.log("=== Step 2: Mint GEM (0.01 SOL → 100 GEM) ===");
  try {
    const solAmount = new anchor.BN(0.01 * anchor.web3.LAMPORTS_PER_SOL); // 0.01 SOL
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

    const balance = await provider.connection.getTokenAccountBalance(playerGemAta);
    console.log("✅ Mint success! GEM balance:", balance.value.uiAmountString);
    console.log("Tx:", tx);
  } catch (e: any) {
    console.error("❌ Mint error:", e.message);
  }
  console.log("");

  // Step 3: Play Odd/Even (bet 10 GEM, choice = even)
  console.log("=== Step 3: Play Odd/Even (bet 10 GEM, even) ===");
  try {
    const betAmount = new anchor.BN(10_000_000); // 10 GEM (6 decimals)
    const tx = await program.methods
      .playOddEven(betAmount, 0) // 0 = even
      .accounts({
        player: admin.publicKey,
        gameState: gameStatePda,
        gemMint: gemMintPda,
        playerGemAccount: playerGemAta,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .rpc();

    const balance = await provider.connection.getTokenAccountBalance(playerGemAta);
    console.log("✅ Game played! GEM balance:", balance.value.uiAmountString);
    console.log("Tx:", tx);
  } catch (e: any) {
    console.error("❌ Game error:", e.message);
  }
  console.log("");

  // Step 4: Redeem 10 GEM
  console.log("=== Step 4: Redeem 10 GEM → SOL ===");
  try {
    const redeemAmount = new anchor.BN(10_000_000); // 10 GEM
    const balanceBefore = await provider.connection.getBalance(admin.publicKey);

    const tx = await program.methods
      .redeemGems(redeemAmount)
      .accounts({
        player: admin.publicKey,
        gameState: gameStatePda,
        gemMint: gemMintPda,
        vault: vaultPda,
        treasury: state.treasury,
        playerGemAccount: playerGemAta,
        systemProgram: anchor.web3.SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .rpc();

    const balanceAfter = await provider.connection.getBalance(admin.publicKey);
    const gemBalance = await provider.connection.getTokenAccountBalance(playerGemAta);
    console.log("✅ Redeem success!");
    console.log("SOL received:", (balanceAfter - balanceBefore) / anchor.web3.LAMPORTS_PER_SOL, "SOL (approx, minus tx fee)");
    console.log("GEM balance:", gemBalance.value.uiAmountString);
    console.log("Tx:", tx);
  } catch (e: any) {
    console.error("❌ Redeem error:", e.message);
  }
  console.log("");

  // Final state
  const finalState = await program.account.gameState.fetch(gameStatePda);
  console.log("=== Final State ===");
  console.log("Total games:", finalState.totalGamesPlayed.toString());
  console.log("Total minted:", finalState.totalGemsMinted.toString());
  console.log("Total burned:", finalState.totalGemsBurned.toString());
}

main();
