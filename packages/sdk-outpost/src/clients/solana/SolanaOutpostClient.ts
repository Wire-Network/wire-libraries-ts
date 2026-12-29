import { SolanaSyndicationClient } from "./SolanaSyndicationClient.js"
import type { SolanaSaleSnapshot } from "../../quotes/createSolanaSalePricing.js"
import { readNativePoolSaleSnapshot } from "./readNativePoolSaleSnapshot.js"
import { SolanaWithdrawalClient } from "./SolanaWithdrawalClient.js"
import { createVerifiedSolanaQuoter } from "./createVerifiedSolanaQuoter.js"
import type { PublicKey } from "@solana/web3.js"
import { Program } from "@coral-xyz/anchor"
import type { LiqsolCore } from "@wireio/outpost-solana-artifacts"
import {
  liqsolCoreIdl as preview1Idl,
  type LiqsolCore as Preview1LiqsolCore
} from "@wireio/outpost-solana-artifacts-v0-5-0-preview-1"
import type { LiqsolCore as LiqsolCoreV042 } from "@wireio/outpost-solana-artifacts-v0-4-2"
import type {
  LiqSwapQuoter,
  LiqsolCore as PoolCore
} from "@wireio/outpost-solana-artifacts-v0-6-0-preview-3"
import { match } from "ts-pattern"

import {
  NativePoolArtifactSuite,
  type OutpostArtifactSuite
} from "../../artifacts/Registry.js"
import {
  NativePoolName,
  OutpostChainFamily,
  SolanaProgramName
} from "../../deployments/index.js"
import { OutpostDeploymentVerifier } from "../../verification/index.js"
import {
  SolanaOutpostClientOptions,
  SolanaProgramMap,
  type SolanaCoreProgram,
  type SupportedLiqsolCore,
  hasWithdrawalNonce
} from "./Types.js"

/** Identify the retained preview IDL by its registered producer export. */
function isPreview1Idl(idl: SupportedLiqsolCore): idl is Preview1LiqsolCore {
  return idl === preview1Idl
}

/** Strictly typed access to one verified Solana outpost deployment. */
export class SolanaOutpostClient {
  /** Create the Solana backend for the package-level outpost client facade. */
  static async create(
    options: SolanaOutpostClientOptions
  ): Promise<SolanaOutpostClient> {
    const { profile, provider } = options

    const artifactSuite = await OutpostDeploymentVerifier.verify({
      family: OutpostChainFamily.solana,
      profile,
      connection: provider.connection
    })
    if (options.quoteWasm == null)
      return new SolanaOutpostClient(options, artifactSuite)
    if (artifactSuite !== NativePoolArtifactSuite)
      throw new Error("This Solana deployment has no matching quote helper")
    return new SolanaOutpostClient(
      options,
      artifactSuite,
      await createVerifiedSolanaQuoter(options.quoteWasm)
    )
  }

  private readonly liqsolCore: SolanaCoreProgram

  private constructor(
    private readonly options: SolanaOutpostClientOptions,
    private readonly artifactSuite: OutpostArtifactSuite,
    private readonly quoter?: LiqSwapQuoter
  ) {
    const address =
      options.profile.solana.programs[SolanaProgramName.liqsolCore].address

    const idl = artifactSuite.solana.idls[SolanaProgramName.liqsolCore]
    // Anchor's constructor cannot infer its generic from the supplied IDL.
    if (artifactSuite === NativePoolArtifactSuite) {
      this.liqsolCore = new Program<PoolCore>(
        { ...NativePoolArtifactSuite.solana.idls.liqsolCore, address },
        options.provider
      )
      return
    }
    if (isPreview1Idl(idl)) {
      this.liqsolCore = new Program<Preview1LiqsolCore>(
        { ...idl, address },
        options.provider
      )
      return
    }
    this.liqsolCore = hasWithdrawalNonce(idl)
      ? new Program<LiqsolCore>({ ...idl, address }, options.provider)
      : new Program<LiqsolCoreV042>({ ...idl, address }, options.provider)
  }

  /** Native deposits and PostLaunch syndication for explicit companion programs. */
  get syndication(): SolanaSyndicationClient {
    if (this.profile.solana.liqsol == null)
      throw new Error("Deployment profile has no liqSOL companion identities")
    return new SolanaSyndicationClient(
      this.liqsolCore,
      this.profile.solana.liqsol,
      this.artifactSuite === NativePoolArtifactSuite
        ? () => this.assertQuoter()
        : undefined
    )
  }

  private assertQuoter(): LiqSwapQuoter {
    if (!this.quoter)
      throw new Error(
        "Provide options.quoteWasm with the verified Solana quote WASM for preview deposits and pool pricing"
      )
    return this.quoter
  }

  private assertNativePool(): void {
    if (
      !this.profile.solana.programs[NativePoolName.liqSwap] ||
      this.artifactSuite !== NativePoolArtifactSuite
    )
      throw new Error("Deployment profile has no verified liqSwap program")
  }

  /** Observe reserves without a recipient. The simulation fee payer defaults to the pool authority. */
  readNativePoolSaleSnapshot(
    authority: PublicKey,
    recipient?: undefined,
    simulationFeePayer?: PublicKey
  ): Promise<Omit<SolanaSaleSnapshot, "recipientLamports">>
  /** Include the payout owner's lamports at the same slot. Use a separate funded payer. */
  readNativePoolSaleSnapshot(
    authority: PublicKey,
    recipient: PublicKey,
    simulationFeePayer?: PublicKey
  ): Promise<SolanaSaleSnapshot>
  /** No signer or wallet approval is required for either read. */
  readNativePoolSaleSnapshot(
    authority: PublicKey,
    recipient?: PublicKey,
    simulationFeePayer?: PublicKey
  ) {
    this.assertNativePool()
    return readNativePoolSaleSnapshot(
      this,
      authority,
      recipient,
      simulationFeePayer
    )
  }

  /** Source-owned pricing on caller-supplied, post-yield balances from one slot. */
  get nativePool(): LiqSwapQuoter {
    this.assertNativePool()
    return this.assertQuoter()
  }

  /** Provider verified against the configured Solana cluster. */
  get provider(): SolanaOutpostClientOptions["provider"] {
    return this.options.provider
  }

  /** User-owned native withdrawal requests and claims. */
  get withdrawals(): SolanaWithdrawalClient {
    return new SolanaWithdrawalClient(this.syndication)
  }

  /** Deployment profile used to verify and connect this client. */
  get profile(): SolanaOutpostClientOptions["profile"] {
    return this.options.profile
  }

  /** Return a generated Anchor program client by typed deployment name. */
  program<T extends SolanaProgramName>(name: T): SolanaProgramMap[T] {
    const program = match(name as SolanaProgramName)
      .with(SolanaProgramName.liqsolCore, () => this.liqsolCore)
      .exhaustive()

    return program as SolanaProgramMap[T]
  }
}
