import type { AnchorProvider, Program } from "@coral-xyz/anchor"

import type { OutpostDeploymentProfile } from "../../deployments/index.js"
import { SolanaProgramName } from "../../deployments/index.js"
import type { LiqsolCore } from "@wireio/outpost-solana-artifacts"
import type { LiqsolCore as LiqsolCoreV042 } from "@wireio/outpost-solana-artifacts-v0-4-2"
import type { LiqsolCore as LiqsolCoreV050Preview1 } from "@wireio/outpost-solana-artifacts-v0-5-0-preview-1"
import type { LiqsolCore as PoolCore } from "@wireio/outpost-solana-artifacts-v0-6-0-preview-2"

/** Verified IDLs that support user-chosen withdrawal nonces. */
type ConcurrentLiqsolCore = LiqsolCore | LiqsolCoreV050Preview1 | PoolCore

/** Temporary Testnet IDL union; remove the retained type when Testnet adopts the RC. */
export type SupportedLiqsolCore = ConcurrentLiqsolCore | LiqsolCoreV042

/** Preserve each producer's complete generated Anchor program type. */
type ConcurrentWithdrawalProgram =
  | Program<LiqsolCore>
  | Program<LiqsolCoreV050Preview1>
  | Program<PoolCore>
export type SolanaCoreProgram =
  | ConcurrentWithdrawalProgram
  | Program<LiqsolCoreV042>

const WithdrawalRequestInstruction = "requestWithdraw",
  WithdrawalNonceArgument = "nonce"

/** Distinguish the supported, already verified producer instruction encodings. */
export function hasWithdrawalNonce(
  idl: SupportedLiqsolCore
): idl is ConcurrentLiqsolCore {
  return idl.instructions.some(
    instruction =>
      instruction.name === WithdrawalRequestInstruction &&
      instruction.args.some(
        argument => argument.name === WithdrawalNonceArgument
      )
  )
}

/** Narrow an Anchor client without widening or hand-declaring generated methods. */
export function hasConcurrentWithdrawals(
  program: SolanaCoreProgram
): program is ConcurrentWithdrawalProgram {
  return hasWithdrawalNonce(program.idl)
}

/** Inputs required to connect a Solana outpost client. */
export interface SolanaOutpostClientOptions {
  /** Immutable deployment profile selected from the parent Wire chain. */
  profile: OutpostDeploymentProfile
  /** Anchor provider for the target Solana cluster. */
  provider: AnchorProvider
  /** Preview suites require the producer's quoteHelper bytes for pool pricing, quoteDeposit, quoteDepositBudget and deposit. */
  quoteWasm?: Uint8Array
}

/** Generated program clients keyed by their deployment identity. */
export interface SolanaProgramMap {
  /** liqSOL core program deployed for this network group. */
  [SolanaProgramName.liqsolCore]: SolanaCoreProgram
}
