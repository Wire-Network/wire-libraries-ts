/** A valid native budget cannot cover both the fee and positive LIQ principal. */
export class NativeDepositRejected extends Error {
  /** Stable error identity for callers handling a rejected quote. */
  override name = "NativeDepositRejected"
}
