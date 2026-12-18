import {
  CurrentOutpostArtifactSuite,
  NativePoolArtifactSuite
} from "./Registry.js"

/** Exact producer manifests compiled into this SDK release. */
export const OutpostArtifactManifests = {
  ethereum: CurrentOutpostArtifactSuite.ethereum.manifest,
  solana: CurrentOutpostArtifactSuite.solana.manifest
} as const

/** Preview interfaces and pricing WASM identity. Live deployments are verified separately. */
export const NativePoolArtifactManifests = {
  ethereum: NativePoolArtifactSuite.ethereum.manifest,
  solana: NativePoolArtifactSuite.solana.manifest
} as const

/** Resolve relative to the SDK package to load the matching Solana pricing module. */
export const SolanaQuoteWasmSpecifier = `@wireio/outpost-solana-artifacts-v0-6-0-preview-2/${NativePoolArtifactManifests.solana.quoteHelper.path}`
