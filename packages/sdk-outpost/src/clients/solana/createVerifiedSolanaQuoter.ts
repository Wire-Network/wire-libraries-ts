import { sha256 } from "ethers"

import {
  createLiqSwapQuoter,
  type LiqSwapQuoter
} from "@wireio/outpost-solana-artifacts-v0-6-0-preview-2"

import { NativePoolArtifactSuite } from "../../artifacts/Registry.js"

/** Instantiate only the bytes checked against the producer manifest. */
export async function createVerifiedSolanaQuoter(
  quoteWasm: Uint8Array
): Promise<LiqSwapQuoter> {
  const bytes = Uint8Array.from(quoteWasm)
  if (
    sha256(bytes).slice(2) !==
    NativePoolArtifactSuite.solana.manifest.quoteHelper.sha256
  )
    throw new Error("Solana quote helper checksum mismatch")
  return createLiqSwapQuoter(bytes)
}
