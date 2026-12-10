import type {
  SysioSyndDesyndQuoteType,
  SysioSyndQuotedesyndAction,
  SysioSyndSyndConfigType
} from "../../../types/SysioContractTypes.js"
import { QuoteBasisPoints } from "../../../quotes/Slippage.js"
import { unsigned, SwapQuoteConstants } from "../swap/Pool.js"
import { chainSlugValue } from "../chains/Slug.js"

/** Coherent pair configuration and the same request accepted by quotedesynd. */
export interface DesyndicationQuoteOptions {
  /** Required generated policy row; missing/read-failed configuration is not zero fees. */
  config: SysioSyndSyndConfigType
  /** Gross shadow base units and exact outpost/token identity. */
  request: SysioSyndQuotedesyndAction
}

/**
 * Mirror sysio.synd::quotedesynd from supplied state: floor the percentage fee,
 * add the flat fee, require the configured minimum and positive net. The result
 * uses exact decimal strings in the generated result shape. Bucket availability,
 * links, pauses and recipient delivery remain independent execution checks.
 */
export function quoteDesyndication(options: DesyndicationQuoteOptions) {
  const { config, request } = options
  if (!config) throw new Error("Desyndication configuration is required")
  if (
    chainSlugValue(config.chain_code) !== chainSlugValue(request.chain_code) ||
    chainSlugValue(config.token_code) !== chainSlugValue(request.token_code)
  )
    throw new Error(
      "Desyndication configuration does not match the requested pair"
    )
  const maximum = SwapQuoteConstants.MaxAssetAmount,
    quantity = unsigned(request.quantity, maximum),
    minimum = unsigned(config.min_desyndicate, maximum),
    flat = unsigned(config.desynd_fee_flat, maximum),
    rate = unsigned(config.desynd_fee_bps, QuoteBasisPoints)
  if (!quantity || quantity < minimum)
    throw new Error(
      "Desyndication quantity must be positive and meet the configured minimum"
    )
  const fee = (quantity * rate) / QuoteBasisPoints + flat
  if (fee >= quantity)
    throw new Error("Desyndication must leave a positive net amount")
  return {
    fee: fee.toString(),
    net: (quantity - fee).toString()
  } satisfies SysioSyndDesyndQuoteType
}
