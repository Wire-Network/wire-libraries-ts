import {
  type LiqSwapPoolSnapshot,
  LiqSwapQuoteError,
  type LiqSwapReserves
} from "@wireio/outpost-solana-artifacts-v0-6-0-preview-2"

import {
  MaximumTokenAmount,
  MinimumPositiveAmount
} from "../clients/solana/amounts.js"
import { createVerifiedSolanaQuoter } from "../clients/solana/createVerifiedSolanaQuoter.js"

/** Caller-observed inputs from one slot, including pool closure and input fee in bps. */
export interface SolanaSaleSnapshot extends Omit<
  LiqSwapPoolSnapshot,
  keyof LiqSwapReserves
> {
  /** Slot of the complete observation. */
  slot: number
  /** Total vault balance in lamports, including rent. */
  nativeVaultLamports: bigint
  /** Rent required for the zero-data native vault, in lamports. */
  rentExemptMinimum: bigint
  /** Pool liqSOL atoms after the pool's pending rewards are claimed. */
  postYieldLiq: bigint
  /** Actual outstanding LP mint supply in base units. */
  shares: bigint
  /** Recipient balance in lamports immediately before the payout. */
  recipientLamports: bigint
}

/** Two independent sales against unchanged reserves. Input fees are already included. */
export interface SolanaSaleQuote {
  /** Lamports paid by the pool for the expected liqSOL delivery. */
  expectedNative: bigint
  /** Lamports paid by the pool for the minimum liqSOL delivery. */
  nativeAtMinimumReturn: bigint
  /** Fee in liqSOL atoms for the expected sale. */
  expectedInputFee: bigint
  /** Fee in liqSOL atoms for the sale at the delivery floor. */
  inputFeeAtMinimumReturn: bigint
}

/** The producer rejected a sale. Missing or malformed observations remain separate errors. */
export class SolanaSaleRejected extends Error {
  /** Preserve the producer error code and cause for local diagnostics. */
  constructor(cause: LiqSwapQuoteError) {
    super(cause.message, { cause })
    this.name = "SolanaSaleRejected"
  }
}

/**
 * Verify the preview pricing WASM once. The caller verifies deployment identity
 * and supplies settled balances or explicit fixtures. No RPC or settlement occurs.
 */
export async function createSolanaSalePricing(quoteWasm: Uint8Array) {
  const quoter = await createVerifiedSolanaQuoter(quoteWasm)
  return (
    snapshot: SolanaSaleSnapshot,
    expectedLiquid: bigint,
    minimumLiquid: bigint
  ): SolanaSaleQuote => {
    const {
      slot,
      nativeVaultLamports,
      rentExemptMinimum,
      postYieldLiq,
      shares,
      closed,
      feeBps,
      recipientLamports
    } = snapshot
    if (!Number.isSafeInteger(slot) || slot < 0)
      throw new RangeError("Expected one valid Solana slot")
    if (
      typeof nativeVaultLamports !== "bigint" ||
      typeof rentExemptMinimum !== "bigint" ||
      rentExemptMinimum < 0n ||
      nativeVaultLamports < rentExemptMinimum ||
      nativeVaultLamports > MaximumTokenAmount
    )
      throw new RangeError("Invalid Solana vault balance or rent")
    if (
      typeof recipientLamports !== "bigint" ||
      recipientLamports < 0n ||
      recipientLamports > MaximumTokenAmount
    )
      throw new RangeError("Invalid Solana recipient balance")
    if (
      typeof minimumLiquid !== "bigint" ||
      typeof expectedLiquid !== "bigint" ||
      minimumLiquid <= 0n ||
      minimumLiquid > expectedLiquid ||
      expectedLiquid > MaximumTokenAmount
    )
      throw new RangeError("Invalid liqSOL delivery floor")

    const pool: LiqSwapPoolSnapshot = {
        native: nativeVaultLamports - rentExemptMinimum,
        liq: postYieldLiq,
        shares,
        closed,
        feeBps
      },
      maximumOutput = MaximumTokenAmount - recipientLamports,
      sale = (amount: bigint) => {
        try {
          return quoter.quoteLiqToNative({
            pool,
            amount,
            minimumOutput: MinimumPositiveAmount,
            maximumOutput
          })
        } catch (error) {
          if (error instanceof LiqSwapQuoteError)
            throw new SolanaSaleRejected(error)
          throw error
        }
      },
      expected = sale(expectedLiquid),
      floor = sale(minimumLiquid)
    return {
      expectedNative: expected.output,
      nativeAtMinimumReturn: floor.output,
      expectedInputFee: expected.inputFee,
      inputFeeAtMinimumReturn: floor.inputFee
    }
  }
}
