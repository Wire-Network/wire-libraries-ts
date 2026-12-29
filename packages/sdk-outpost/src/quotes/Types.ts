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

/** The deposit wins a tie on both outposts. */
export enum AcquisitionRoute {
  deposit = "deposit",
  pool = "pool"
}

/** Direct staking including its separately measured protocol charge. */
export interface DirectAcquisitionQuote extends NativeDepositBudgetQuote {
  route: AcquisitionRoute.deposit
}

/** Native amounts and LIQ are base units. No direct deposit is made by the buyer. */
export interface PoolAcquisitionQuote {
  route: AcquisitionRoute.pool
  /** Maximum native budget before overhead. */
  budget: bigint
  /** Consumed native input, including the pool fee. */
  nativeDebit: bigint
  /** Native budget returned by the pool or left in the wallet. */
  unspentBudget: bigint
  /** Explicit native input fee, or null when embedded in the pool price. */
  protocolFee: bigint | null
  /** LIQ used to size the order after the origin's rounding allowance. */
  expectedLiquidAmount: bigint
  /** Projected custody amount before Wire precision conversion. */
  expectedReceipt: bigint
}

/** The selected funding route for an indicative native swap order. */
export type NativeAcquisitionQuote =
  | DirectAcquisitionQuote
  | PoolAcquisitionQuote
