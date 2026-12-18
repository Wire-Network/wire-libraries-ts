import type { PublicKey } from "@solana/web3.js"

import { SolanaSeeds, solanaProgramAddress } from "./Addresses.js"

/** Derive the canonical liqSOL mint from the deployment's liqsol-token program. */
export function deriveLiqsolMint(tokenProgram: PublicKey): PublicKey {
  return solanaProgramAddress(tokenProgram, SolanaSeeds.liqsolMint)
}
