import {
  LiqSwapQuoteError,
  type LiqDepositPricingInput,
  type LiqSwapQuoter
} from "@wireio/outpost-solana-artifacts-v0-6-0-preview-3"
import {
  MaximumTokenAmount as Max,
  MinimumPositiveAmount
} from "../clients/solana/amounts.js"
import type { SolanaSaleSnapshot } from "./createSolanaSalePricing.js"
import { NativeDepositRejected } from "./NativeDepositRejected.js"
import { AcquisitionRoute, type NativeAcquisitionQuote } from "./Types.js"

const MinimumInput = 1_000_000n,
  IndexScale = 1_000_000_000_000n,
  min = (...values: bigint[]) => values.reduce((a, b) => (a < b ? a : b))

interface DepositPolicy extends LiqDepositPricingInput {
  depositEnabled: boolean
}

interface Conversion {
  pricing: DepositPolicy
  peakSurchargeBps: number
  epochActive: boolean
  reserve: bigint
  mintSupply: bigint
  bucket: bigint
  feesDeposited: bigint
  feesRemaining: bigint
  totalShares: bigint
  index: bigint
  poolShares: bigint
  tracked: bigint
}

/** Mirror conversion::limited_parameters and origin::acquire for a fresh recipient and unused stake seeds. */
export function priceSolanaAcquisition(
  quoter: LiqSwapQuoter,
  budget: bigint,
  snapshot: Omit<SolanaSaleSnapshot, "recipientLamports">,
  c: Conversion
): NativeAcquisitionQuote {
  const {
    nativeVaultLamports,
    rentExemptMinimum,
    shares,
    postYieldLiq,
    closed,
    feeBps
  } = snapshot
  if (
    typeof budget !== "bigint" ||
    budget <= 0n ||
    budget > Max ||
    c.index <= 0n ||
    nativeVaultLamports < rentExemptMinimum
  )
    throw new RangeError("Invalid SOL acquisition budget, index or rent")
  const pricing = quoter.getDepositPricing(c.pricing),
    { mintRatio, minimumMint } = pricing,
    { numerator, denominator } = mintRatio,
    enabled = c.pricing.depositEnabled && !c.epochActive,
    capacity = quoter.mintCapacity(
      mintRatio,
      Max - (c.reserve > c.mintSupply ? c.reserve : c.mintSupply),
      min(Max - c.bucket, Max - c.feesDeposited, Max - c.feesRemaining)
    ),
    shareRoom = (sharesHeld: bigint) =>
      min(
        Max,
        (min(Max - c.totalShares, Max - sharesHeld) * c.index) / IndexScale
      ),
    untracked = postYieldLiq - min(postYieldLiq, c.tracked),
    room = shareRoom(c.poolShares),
    maximumMint = min(capacity, room - min(room, untracked)),
    // direct_mint floors principal, then mint_cost rounds the debit up once.
    principal = min(
      (min(budget, Max - rentExemptMinimum) * denominator) / numerator,
      capacity,
      shareRoom(0n)
    ),
    direct =
      enabled && principal >= minimumMint && principal >= MinimumInput
        ? principal
        : 0n
  if (!closed && shares > 0n) {
    try {
      const pool = quoter.quoteNativeToLiq({
        ...pricing,
        maximumMint,
        peakSurchargeBps: c.peakSurchargeBps,
        rentExemptMinimum,
        conversionEnabled: enabled,
        amount: budget,
        minimumOutput: MinimumPositiveAmount,
        maximumOutput: Max,
        pool: {
          native: nativeVaultLamports - rentExemptMinimum,
          liq: postYieldLiq,
          shares,
          closed,
          feeBps
        }
      })
      if (pool.output > direct)
        return {
          route: AcquisitionRoute.pool,
          budget,
          nativeDebit: budget - pool.nativeRefund,
          unspentBudget: pool.nativeRefund,
          expectedLiquidAmount: pool.output,
          expectedReceipt: pool.output,
          protocolFee: pool.inputFee
        }
    } catch (error) {
      // Only a deterministic producer rejection removes the pool candidate.
      if (!(error instanceof LiqSwapQuoteError)) throw error
    }
  }
  if (!direct) throw new NativeDepositRejected("No eligible SOL acquisition")
  const nativeDebit = (direct * numerator + denominator - 1n) / denominator
  return {
    route: AcquisitionRoute.deposit,
    budget,
    nativeDebit,
    unspentBudget: budget - nativeDebit,
    depositAmount: direct,
    expectedLiquidAmount: direct,
    protocolFee: nativeDebit - direct
  }
}
