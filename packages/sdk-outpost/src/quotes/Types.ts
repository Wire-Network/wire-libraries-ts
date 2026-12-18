/**
 * A native deposit budget expressed in the chain's base units. Expected LIQ is
 * before share rounding. Gas, rent, readiness and quote drift are not included.
 */
export interface NativeDepositBudgetQuote {
  /** Maximum native debit offered to the deposit, excluding transaction overhead. */
  budget: bigint
  /** Argument to the existing deposit method: native gross on ETH, LIQ principal on SOL. */
  depositAmount: bigint
  /** Quoted protocol fee in native base units, already included in nativeDebit. */
  protocolFee: bigint
  /** Native amount consumed by the deposit and its protocol fee. */
  nativeDebit: bigint
  /** LIQ output in token base units, before share/transfer rounding. */
  expectedLiquidAmount: bigint
  /** Measured-share projection for direct ETH custody when the producer supports it. */
  expectedReceipt?: bigint
  /** Budget left in the source wallet; not a later cross-chain refund. */
  unspentBudget: bigint
}
