import { TimePoint } from "../../../chain/Time.js"
import { SysioSyndBucketDirection } from "../../../types/SysioContractTypes.js"
import type {
  SysioSyndBucketRowType,
  SysioSyndSyndConfigType
} from "../../../types/SysioContractTypes.js"
import { chainSlugValue } from "../chains/Slug.js"
import { unsigned, SwapQuoteConstants } from "../swap/Pool.js"

/** Caller-owned, coherent observations for one configured outpost/token direction. */
export interface SyndicationAllowanceOptions {
  /** Exact pair policy; an unread or missing configuration cannot establish allowance. */
  config: SysioSyndSyndConfigType
  /** Explicit null means a verified absent bucket (starts full), never a failed read. */
  bucket: SysioSyndBucketRowType | null
  /** The direction being assessed. */
  direction: SysioSyndBucketDirection
  /** Observed depot block time; never the browser's clock. */
  chainTime: string
}

/** Observed base-unit budget, not admission, reserved capacity or a delivery ETA. */
export interface SyndicationAllowance {
  /** Refilled level, capped at burst. Outbound fees consume this gross allowance too. */
  available: bigint
  /** Maximum bucket level, not an inbound deposit-size limit. */
  burst: bigint
  /** Base units added per elapsed second; excludes competing traffic. */
  refill: bigint
}

/**
 * Project the current time-based sysio.synd bucket without writes. Inbound items
 * may release in tranches; outbound requests must fit their whole gross amount.
 * Underwriting, custody pauses, queue admission and wallet links remain separate.
 */
export function getSyndicationAllowance(
  options: SyndicationAllowanceOptions
): SyndicationAllowance {
  const { config, bucket, direction, chainTime } = options
  if (
    direction !== SysioSyndBucketDirection.SYNDICATION &&
    direction !== SysioSyndBucketDirection.DESYNDICATION
  )
    throw new Error("Invalid syndication bucket direction")
  if (bucket === undefined) throw new Error("Bucket observation is required")
  if (
    bucket &&
    (chainSlugValue(bucket.chain_code) !== chainSlugValue(config.chain_code) ||
      chainSlugValue(bucket.token_code) !== chainSlugValue(config.token_code) ||
      (bucket.direction !== direction &&
        bucket.direction !== SysioSyndBucketDirection[direction]))
  )
    throw new Error(
      "Bucket does not match the configured outpost, token and direction"
    )
  const returning = direction === SysioSyndBucketDirection.DESYNDICATION,
    burst = unsigned(
      returning ? config.desynd_burst : config.synd_burst,
      SwapQuoteConstants.MaxAssetAmount
    ),
    refill = unsigned(
      returning ? config.desynd_refill : config.synd_refill,
      SwapQuoteConstants.MaxAssetAmount
    ),
    now = Math.floor(
      TimePoint.from(chainTime.replace(/Z$/, "")).toMilliseconds() / 1000
    )
  if (!Number.isSafeInteger(now) || now < 0)
    throw new Error("Invalid depot block time")
  if (bucket === null) return { available: burst, burst, refill }
  const last = Math.floor(
    TimePoint.from(bucket.last_refill.replace(/Z$/, "")).toMilliseconds() / 1000
  )
  if (!Number.isSafeInteger(last) || last < 0 || last > now)
    throw new Error("Bucket observation is newer than the depot block time")
  const level =
    unsigned(bucket.level, SwapQuoteConstants.MaxAssetAmount) +
    BigInt(now - last) * refill
  return { available: level < burst ? level : burst, burst, refill }
}
