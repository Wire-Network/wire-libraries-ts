/** Integer basis-point scale shared by quote tolerances. */
export const QuoteBasisPoints = 10_000n

/** Reject invalid tolerances; a quote must retain some positive output fraction. */
export function assertQuoteTolerance(value: number): void {
  if (
    !Number.isInteger(value) ||
    value < 0 ||
    value >= Number(QuoteBasisPoints)
  )
    throw new Error("Invalid quote tolerance")
}

/**
 * Floor one tolerance against the original expected recipient net, in its base
 * units. No fee deduction, per-leg compounding or execution guarantee. A zero
 * result is possible for dust; callers must refuse unusable execution minima.
 */
export function getMinimumOutput(amount: bigint, slippageBps: number): bigint {
  assertQuoteTolerance(slippageBps)
  if (typeof amount !== "bigint" || amount < 0n)
    throw new Error("Expected output must be a nonnegative bigint")
  return (amount * (QuoteBasisPoints - BigInt(slippageBps))) / QuoteBasisPoints
}
