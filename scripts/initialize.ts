import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { GemPlayground } from "../target/types/gem_playground";

async function main() {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.GemPlayground as Program<GemPlayground>;
  const admin = provider.wallet;

  // Treasury = admin wallet for now (can change later)
  const treasury = admin.publicKey;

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

  console.log("Admin:", admin.publicKey.toString());
  console.log("Treasury:", treasury.toString());
  console.log("Game State PDA:", gameStatePda.toString());
  console.log("GEM Mint PDA:", gemMintPda.toString());
  console.log("Vault PDA:", vaultPda.toString());
  console.log("");

  try {
    const tx = await program.methods
      .initialize()
      .accounts({
        admin: admin.publicKey,
        gameState: gameStatePda,
        gemMint: gemMintPda,
        vault: vaultPda,
        treasury: treasury,
        systemProgram: anchor.web3.SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        rent: anchor.web3.SYSVAR_RENT_PUBKEY,
      })
      .rpc();

    console.log("✅ Initialize successful!");
    console.log("Tx:", tx);
    console.log(`Explorer: https://explorer.solana.com/tx/${tx}?cluster=devnet`);
  } catch (e: any) {
    console.error("❌ Error:", e.message);
  }
}

main();
