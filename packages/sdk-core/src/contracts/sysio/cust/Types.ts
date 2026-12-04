import type { APIClient } from "../../../api/Client.js"
import type { NameType } from "../../../chain/Name.js"
import type { SlugNameValue } from "../../../SlugName.js"
import type {
  SysioCustAdmission,
  SysioCustChainKind,
  SysioCustTokenRiskTier
} from "../../../types/SysioContractTypes.js"
import type * as SysioContracts from "../../../types/SysioContractTypes.js"

/** Configuration for the `sysio.cust` custody client. */
export interface CustodyClientOptions {
  /** Chain API client used for table reads. */
  client: APIClient
  /** Custody contract override. Defaults to `sysio.cust`. */
  contract?: NameType
}

/** The (chain, token) slugs that identify one custody pair. */
export interface CustodyPairCodes {
  /** External-chain slug, e.g. `SOLANA`. */
  chainCode: SlugNameValue
  /** Token slug bound to one mint on that chain, e.g. `USDC`. */
  tokenCode: SlugNameValue
}

/** Deposit and withdrawal limits of an applied custody policy, in token units. */
export interface CustodyPairLimits {
  /** Smallest accepted deposit. */
  minimumDeposit: bigint
  /** Largest accepted deposit. */
  maximumDeposit: bigint
  /** Largest total custody the pair may account for, across all holders. */
  positionCap: bigint
  /** Intake bucket capacity. */
  intakeBurst: bigint
  /** Intake bucket refill per second. */
  intakeRefill: bigint
  /** Withdrawal bucket capacity. */
  withdrawalBurst: bigint
  /** Withdrawal bucket refill per second. */
  withdrawalRefill: bigint
  /** Smallest accepted withdrawal. */
  minimumWithdrawal: bigint
}

/** Fees of an applied custody policy. */
export interface CustodyPairFees {
  /** Deposit fee in basis points of the gross amount. */
  depositFeeBps: number
  /** Withdrawal fee in basis points of the gross amount. */
  withdrawalFeeBps: number
  /** Flat withdrawal fee in token units, added to the basis-point fee. */
  withdrawalFlatFee: bigint
}

/** Normalized read of one custody pair's pinned identity and applied policy. */
export interface CustodyPair {
  /** Friendly external-chain slug. */
  chainCode: string
  /** Friendly token slug. */
  tokenCode: string
  /** Kind of the external chain, which sets how `mint` and `vault` are encoded. */
  chainKind: SysioCustChainKind
  /**
   * Token bound to the pair: the raw bytes of its address (32 on Solana, 20 on
   * Ethereum) as the lowercase hex characters the node renders ABI `bytes` with.
   */
  mint: string
  /**
   * Vault holding the pair's tokens, encoded like `mint`. Empty until the first
   * applied outpost result pins it.
   */
  vault: string
  /** Token decimals pinned at the first configuration. */
  decimals: number
  /**
   * Risk tier pinned at the first configuration. A deposit must acknowledge
   * exactly this tier; `TOKEN_RISK_TIER_ISSUER_RISK` means the issuer keeps
   * mint and freeze authority.
   */
  riskTier: SysioCustTokenRiskTier
  /** Whether the depot sanctions screen applies to this pair's outflows. */
  screening: boolean
  /** Applied policy revision; a deposit names it as `expected_revision`. */
  revision: bigint
  /** Pending policy revision, or zero when none is queued. */
  pendingRevision: bigint
  /** Admission mode of the applied policy. */
  admission: SysioCustAdmission
  /** Limits of the applied policy. */
  limits: CustodyPairLimits
  /** Fees of the applied policy. */
  fees: CustodyPairFees
  /** Original generated table row. */
  raw: SysioContracts.SysioCustConfigRowType
}
