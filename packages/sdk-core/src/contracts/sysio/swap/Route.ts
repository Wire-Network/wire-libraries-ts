import { Asset } from "../../../chain/Asset.js"
import type { ExtendedAsset } from "../../../types/SysioContractTypes.js"
import {
  assertDistinctPools,
  assertQuoteTolerance,
  matches,
  poolAsset,
  units
} from "./Pool.js"
import { quoteSwap } from "./Quote.js"
import type { SwapPoolSnapshot, SwapQuote } from "./Types.js"

/** Two distinct pools read together from the same depot; no RPC or route discovery. */
export interface SwapRouteQuoteOptions {
  /** Ordered snapshots; the first output must identify exactly one second-pool leg. */
  pools: readonly [SwapPoolSnapshot, SwapPoolSnapshot]
  /** Exact input issuer, symbol and quantity. */
  input: ExtendedAsset
  /** One end-to-end tolerance, not a separate full tolerance per hop. */
  slippageBps: number
}

/** Fixed intermediate spend, both pool fees and an estimated remainder in that token. */
export interface SwapRouteQuote {
  /** First trade; its minimum funds the second trade. */
  first: SwapQuote
  /** Second trade with the original route-wide minimum output. */
  second: SwapQuote
  /** Full first-hop output priced through the second pool; reference for the original route minimum. */
  referenceOutput: ExtendedAsset
  /** Exact first-hop minimum to spend in the second hop. */
  intermediate: ExtendedAsset
  /** Estimated first-hop excess, left in the wallet; not guaranteed output. */
  remainder: ExtendedAsset
}

/** A valid route whose amount cannot satisfy positive intermediate/final minima. */
export class SwapRouteMinimumError extends Error {
  /** Stable error identity for callers handling a rejected quote. */
  override name = "SwapRouteMinimumError"
}

/**
 * Compose the Hub's two-pool route: spend the first minimum in the second pool,
 * retain any excess, and enforce one overall tolerance. Both hops must execute
 * atomically with their quoted minima. No capacity, authority or delivery claim.
 */
export function quoteSwapRoute(options: SwapRouteQuoteOptions): SwapRouteQuote {
  const projection = projectRoute(options)
  if (!projection)
    throw new SwapRouteMinimumError(
      "This amount is too small for the intermediate token"
    )
  const { first, intermediate, expected, second, minimum, delivered } =
    projection
  if (!minimum || delivered < minimum)
    throw new SwapRouteMinimumError("This amount cannot meet the route minimum")
  return {
    first,
    referenceOutput: expected.output,
    second: { ...second, minimumOutput: expected.minimumOutput },
    intermediate,
    remainder: poolAsset(
      intermediate,
      units(Asset.from(first.output.quantity)) -
        units(Asset.from(intermediate.quantity))
    )
  }
}

/** Keep both monotone amounts even when their comparison fails at a dust boundary. */
function projectRoute(options: SwapRouteQuoteOptions) {
  const {
    pools: [firstPool, secondPool],
    input,
    slippageBps
  } = options
  assertQuoteTolerance(slippageBps)
  assertDistinctPools(firstPool, secondPool)
  const first = quoteSwap({
    ...firstPool,
    input,
    slippageBps: Math.floor(slippageBps / 2)
  })
  if (
    matches(first.output, secondPool.pool.pool1) ===
    matches(first.output, secondPool.pool.pool2)
  )
    throw new Error(
      "The intermediate token must match exactly one second-pool leg"
    )
  const intermediate = first.minimumOutput
  if (!units(Asset.from(intermediate.quantity))) return null
  const expected = quoteSwap({
    ...secondPool,
    input: first.output,
    slippageBps
  })
  if (matches(expected.output, input))
    throw new Error("A route must end in a different token")
  const second = quoteSwap({
    ...secondPool,
    input: intermediate,
    slippageBps: 0
  })
  const minimum = units(Asset.from(expected.minimumOutput.quantity))
  const delivered = units(Asset.from(second.output.quantity))
  return { first, intermediate, expected, second, minimum, delivered }
}

/**
 * Find the smallest usable input up to options.input, in source base units.
 * At fixed reserves both output and the required minimum are nondecreasing,
 * but route validity can alternate. Only binary-search against a fixed target.
 */
export function getMinimumSwapRouteInput(
  options: SwapRouteQuoteOptions
): bigint {
  const limit = units(Asset.from(options.input.quantity)),
    at = (amount: bigint) =>
      projectRoute({
        ...options,
        input: poolAsset(options.input, amount)
      })
  let low = 1n,
    target = 1n
  while (low <= limit) {
    const reaches = (amount: bigint) => {
      const result = at(amount)
      return !!result && result.minimum > 0n && result.delivered >= target
    }
    let high = low
    while (high < limit && !reaches(high)) {
      low = high + 1n
      high = high * 2n < limit ? high * 2n : limit
    }
    while (low < high) {
      const middle = (low + high) / 2n
      if (reaches(middle)) high = middle
      else low = middle + 1n
    }
    const result = at(low)
    if (!result || !result.minimum || result.delivered < target) break
    if (result.delivered >= result.minimum) return low
    // No larger input can qualify until its delivery reaches this floor.
    target = result.minimum
    low++
  }
  throw new SwapRouteMinimumError(
    "No usable minimum fits your available balance."
  )
}
