import type { Idl } from "@coral-xyz/anchor"
import {
  getAssociatedTokenAddressSync,
  TOKEN_PROGRAM_ID
} from "@solana/spl-token"
import {
  PublicKey,
  TransactionInstruction,
  type AccountMeta
} from "@solana/web3.js"
import { match } from "ts-pattern"

import { contracts, slugValue, SysioContracts } from "@wireio/sdk-core"

import TokenRiskTier = SysioContracts.SysioCustTokenRiskTier

import { SolanaSeeds as Seed, solanaProgramAddress } from "./Addresses.js"
import { BN, BorshInstructionCoder } from "./AnchorCompat.js"

/** The Anchor program's instruction that deposits a whitelisted SPL token. */
const DepositSplInstruction = "depositSpl"
/** The `depositSpl` argument that acknowledges the pair's pinned tier. */
const RiskTierArgument = "riskTier"
/** The Anchor program's tier enum type. */
const RiskTierType = "custodyRiskTier"
/** Largest SPL token amount (`u64`). */
const MaximumTokenAmount = (1n << 64n) - 1n
/** Width of one little-endian pair-code seed (`u64`). */
const PairCodeBytes = 8
/** Labels a pair code in a slug failure message. */
const PairCodeLabel = "Custody pair"
/** A `sysio.cust` address cell: 32 bytes the node renders as hex. */
const AddressHexPattern = /^[0-9a-f]{64}$/i

/** The custody tiers a Solana deposit can acknowledge; `UNSPECIFIED` is always refused. */
export type SolanaSplCustodyRiskTier =
  | TokenRiskTier.TOKEN_RISK_TIER_STRICT
  | TokenRiskTier.TOKEN_RISK_TIER_ISSUER_RISK

/** Variants of the Anchor program's `custodyRiskTier` enum, the keys its instruction coder encodes. */
export enum SolanaCustodyRiskTierVariant {
  unspecified = "unspecified",
  strict = "strict",
  issuerRisk = "issuerRisk"
}

/** One `depositSpl` request against a pair read from `sysio.cust`. */
export interface SolanaSplCustodyDepositInput {
  /** Wallet that signs and owns the classic source token account. */
  depositor: PublicKey
  /** The depot's current read of the pair: mint, revision and pinned tier. */
  pair: contracts.sysio.cust.CustodyPair
  /** The tier the depositor acknowledges; it must equal `pair.riskTier`. */
  acknowledgedRiskTier: SolanaSplCustodyRiskTier
  /** Gross token amount in base units. */
  amount: bigint
  /** Largest deposit fee, in base units, the depositor accepts. */
  maxFee: bigint
}

/** The pair cells that carry a Solana address. */
enum PairAddressField {
  mint = "mint",
  vault = "vault"
}

/** The program-derived accounts of one custody pair. */
export interface SolanaSplCustodyAddresses {
  /** Per-mint custody state. */
  custody: PublicKey
  /** Per-pair state keyed by the pair's chain and token codes. */
  pair: PublicKey
  /** PDA that owns the vault. */
  authority: PublicKey
  /** Associated token account of the authority that holds deposits. */
  vault: PublicKey
}

/** Whether an Anchor program's IDL carries `depositSpl` with an acknowledged `riskTier` argument. */
export function hasDepositSplRiskTier(idl: Idl): boolean {
  const instruction = idl.instructions.find(
    candidate => candidate.name === DepositSplInstruction
  )

  return (
    instruction !== undefined &&
    instruction.args.some(arg => arg.name === RiskTierArgument) &&
    (idl.types ?? []).some(type => type.name === RiskTierType)
  )
}

/** Maps a depot tier to the program's variant; `UNSPECIFIED` is refused. */
export function solanaCustodyRiskTierVariant(
  tier: TokenRiskTier
): SolanaCustodyRiskTierVariant {
  return match(tier)
    .with(
      TokenRiskTier.TOKEN_RISK_TIER_STRICT,
      () => SolanaCustodyRiskTierVariant.strict
    )
    .with(
      TokenRiskTier.TOKEN_RISK_TIER_ISSUER_RISK,
      () => SolanaCustodyRiskTierVariant.issuerRisk
    )
    .otherwise(() => {
      throw new Error(
        `A deposit must acknowledge a STRICT or ISSUER_RISK tier, not ${TokenRiskTier[tier] ?? tier}`
      )
    })
}

/** The little-endian `u64` seed of one packed pair code. */
function pairCodeSeed(
  code: contracts.sysio.cust.CustodyPairCodes["chainCode"]
): Buffer {
  const seed = Buffer.alloc(PairCodeBytes)
  seed.writeBigUInt64LE(BigInt(slugValue(code, PairCodeLabel)))
  return seed
}

/** Decodes a pair's hex `mint` or `vault` cell into its Solana address. */
function assertPairAddress(
  pair: contracts.sysio.cust.CustodyPair,
  field: PairAddressField
): PublicKey {
  const value = pair[field]
  if (!AddressHexPattern.test(value)) {
    throw new Error(
      `The ${pair.chainCode}/${pair.tokenCode} pair's ${field} must be 32 bytes of hex, got "${value}"`
    )
  }
  return new PublicKey(Buffer.from(value, "hex"))
}

/** Asserts a token amount fits `u64` and, when `positive`, is non-zero. */
function assertTokenAmount(
  value: bigint,
  label: string,
  positive: boolean
): void {
  const minimum = positive ? 1n : 0n
  if (value < minimum || value > MaximumTokenAmount) {
    throw new Error(
      `${label} must be between ${minimum} and ${MaximumTokenAmount}, got ${value}`
    )
  }
}

/**
 * Builds Solana `depositSpl` instructions for `sysio.cust` pairs from the
 * verified `liqsol_core` program's IDL. A deposit acknowledges the pair's pinned
 * tier and names its applied revision.
 */
export class SolanaSplCustodyClient {
  /** The liqsol-core program the IDL describes. */
  readonly programId: PublicKey

  private readonly coder: InstanceType<typeof BorshInstructionCoder>

  /** Creates a builder over an Anchor program's IDL; refuses one without the tier argument. */
  constructor(private readonly idl: Idl) {
    if (!hasDepositSplRiskTier(idl)) {
      throw new Error(
        "The liqsol-core IDL has no depositSpl instruction with an acknowledged riskTier"
      )
    }
    this.programId = new PublicKey(idl.address)
    this.coder = new BorshInstructionCoder(idl)
  }

  /** Derives the custody, pair, authority and vault addresses of one pair. */
  addresses(
    mint: PublicKey,
    pair: contracts.sysio.cust.CustodyPairCodes
  ): SolanaSplCustodyAddresses {
    const authority = solanaProgramAddress(
      this.programId,
      Seed.splCustodyAuthority,
      mint.toBuffer()
    )

    return {
      custody: solanaProgramAddress(
        this.programId,
        Seed.splCustody,
        mint.toBuffer()
      ),
      pair: solanaProgramAddress(
        this.programId,
        Seed.splCustodyPair,
        pairCodeSeed(pair.chainCode),
        pairCodeSeed(pair.tokenCode)
      ),
      authority,
      vault: getAssociatedTokenAddressSync(
        mint,
        authority,
        true,
        TOKEN_PROGRAM_ID
      )
    }
  }

  /**
   * Builds one `depositSpl` instruction. Refuses an `UNSPECIFIED` tier, a tier
   * other than the pair's pinned one and a pair whose pinned vault is not the
   * one this program derives, before anything reaches the chain.
   */
  depositSpl(input: SolanaSplCustodyDepositInput): TransactionInstruction {
    const { depositor, pair, acknowledgedRiskTier, amount, maxFee } = input,
      variant = solanaCustodyRiskTierVariant(acknowledgedRiskTier)

    if (acknowledgedRiskTier !== pair.riskTier) {
      throw new Error(
        `Acknowledged tier ${TokenRiskTier[acknowledgedRiskTier]} does not match the ${pair.chainCode}/${pair.tokenCode} pair's ${TokenRiskTier[pair.riskTier] ?? pair.riskTier}`
      )
    }
    assertTokenAmount(amount, "amount", true)
    assertTokenAmount(maxFee, "maxFee", false)

    const mint = assertPairAddress(pair, PairAddressField.mint),
      pinnedVault = assertPairAddress(pair, PairAddressField.vault),
      derived = this.addresses(mint, pair)

    if (!pinnedVault.equals(derived.vault)) {
      throw new Error(
        `The ${pair.chainCode}/${pair.tokenCode} pair's vault ${pinnedVault} is not program ${this.programId}'s vault ${derived.vault}`
      )
    }

    const accounts: Record<string, PublicKey> = {
        depositor,
        globalState: solanaProgramAddress(this.programId, Seed.globalState),
        distribution: solanaProgramAddress(
          this.programId,
          Seed.distributionState
        ),
        outpost: solanaProgramAddress(this.programId, Seed.config),
        outboundMessageBuffer: solanaProgramAddress(
          this.programId,
          Seed.outboundMessageBuffer
        ),
        mint,
        custody: derived.custody,
        pair: derived.pair,
        vault: derived.vault,
        source: getAssociatedTokenAddressSync(
          mint,
          depositor,
          false,
          TOKEN_PROGRAM_ID
        ),
        tokenProgram: TOKEN_PROGRAM_ID
      },
      instruction = this.idl.instructions.find(
        candidate => candidate.name === DepositSplInstruction
      ),
      keys = instruction.accounts.map((account): AccountMeta => {
        const pubkey = accounts[account.name]
        if (!pubkey) {
          throw new Error(
            `depositSpl names an account this builder does not derive: ${account.name}`
          )
        }
        return {
          pubkey,
          isSigner: "signer" in account && account.signer === true,
          isWritable: "writable" in account && account.writable === true
        }
      }),
      data = this.coder.encode(DepositSplInstruction, {
        expectedRevision: new BN(pair.revision.toString()),
        [RiskTierArgument]: { [variant]: {} },
        amount: new BN(amount.toString()),
        maxFee: new BN(maxFee.toString())
      })

    return new TransactionInstruction({ programId: this.programId, keys, data })
  }
}
