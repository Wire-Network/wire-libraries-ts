import type {
  BaseContract,
  BigNumberish,
  BytesLike,
  ContractTransactionResponse
} from "ethers"

/** `TokenCustody`'s pair identity, applied policy and accounting, as it reports them. */
export interface EthereumCustodyStateResult {
  /** The custodied token; the zero address until governance sets it. */
  readonly token: string
  /** The depot's packed code for the token. */
  readonly tokenCode: bigint
  /** The depot's packed code for this chain. */
  readonly chainCode: bigint
  /** Applied config revision; zero until the first is applied. */
  readonly revision: bigint
  /** Smallest accepted deposit, in token units. */
  readonly minDeposit: bigint
  /** Largest accepted deposit, in token units. */
  readonly maxDeposit: bigint
  /** Ceiling on `liability`. */
  readonly positionCap: bigint
  /** What the vault owes: deposits taken less payouts made. */
  readonly liability: bigint
  /** Event sequence that opened the current incident; zero when none is open. */
  readonly incidentSequence: bigint
  /** Deposit fee in basis points of the gross amount. */
  readonly depositFeeBps: bigint
  /** Applied admission mode. */
  readonly admission: bigint
  /** Token decimals. */
  readonly decimals: bigint
  /** Risk tier pinned by the first applied config. */
  readonly riskTier: bigint
}

/** The part of the producer's `TokenCustody` binding that a depositor uses. */
export interface EthereumTokenCustodyContract extends BaseContract {
  /** Reads the pair's identity, policy and accounting. */
  custodyState(): Promise<EthereumCustodyStateResult>
  /** Whether the outpost's panic role has paused this contract. */
  paused(): Promise<boolean>
  /** Deposits `amount` of the approved token for the caller's key. */
  syndicate(
    amount: BigNumberish,
    compressedPubkey: BytesLike,
    expectedRevision: BigNumberish,
    riskTier: BigNumberish,
    maxFee: BigNumberish
  ): Promise<ContractTransactionResponse>
}
