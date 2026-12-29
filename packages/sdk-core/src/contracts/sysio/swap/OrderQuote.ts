import { match } from "ts-pattern"

import { Asset } from "../../../chain/Asset.js"
import { UInt64 } from "../../../chain/Integer.js"
import { QuoteBasisPoints } from "../../../quotes/Slippage.js"
import {
  type ExtendedAsset,
  SysioContractDefinitions,
  SysioContractName,
  type SysioSyndSyndConfigType
} from "../../../types/SysioContractTypes.js"
import { chainSlugValue } from "../chains/Slug.js"
import { quoteDesyndication } from "../synd/Quote.js"
import {
  assertDistinctPools,
  assertQuoteTolerance,
  ceil,
  matches,
  poolAsset,
  SwapQuoteConstants,
  units,
  unsigned
} from "./Pool.js"
import type { SwapRouteQuoteOptions } from "./Route.js"
import { quoteSwap } from "./Quote.js"
import type { SwapPoolSnapshot, SwapQuote } from "./Types.js"

/** Source pricing and both policy rows must describe the same proposed order. */
export interface SwapOrderQuoteOptions {
  /** Ordered LIQ/WIRE snapshots for the registered source and destination pools. */
  pools: SwapRouteQuoteOptions["pools"]
  /** Source release policy. */
  syndication: SysioSyndSyndConfigType
  /** Destination return policy. */
  desyndication: SysioSyndSyndConfigType
  /** Quoted mint after source fees, in liqETH wei or liqSOL base units. */
  expectedMint: bigint
  /** Projected custody receipt in the same units. Omit only to model receipt at par with the mint. */
  expectedReceipt?: bigint
  /** Exact source LIQ to spend on Wire. Omit to spend the entire projected net release. */
  input?: ExtendedAsset
  /** Total tolerance in basis points, charged once against the expected native payout. */
  slippageBps: number
  /** Part of that tolerance allocated upstream, defaulting to half rounded down. */
  upstreamSlippageBps?: number
}

/** Indicative values for a new order. Keep accepted terms fixed while reconciling release. */
export interface SwapOrderQuote {
  /** Source mint floor in token units. Ethereum enforces only minimumCredit. */
  minimumMint: bigint
  /** Gross shadow floor covering the mint floor and the fixed input after fees. May equal grossCredit. */
  minimumCredit: bigint
  /** Projected gross source credit in shadow units, after custody precision conversion. */
  grossCredit: bigint
  /** Single-tranche release fee in source shadow units. */
  syndicationFee: bigint
  /** Exact source LIQ spent in the first pool. */
  input: ExtendedAsset
  /** Projected net source LIQ left with the holder after that spend. */
  remainder: ExtendedAsset
  /** LIQ to WIRE, with the order's one-unit bridge minimum. */
  first: SwapQuote
  /** Full WIRE proceeds to destination LIQ, with the order's min_return. */
  second: SwapQuote
  /** Gross destination shadow amount charged against the return bucket. */
  grossReturn: bigint
  /** Desyndication fee and net release as exact decimal shadow-unit strings. */
  desyndication: ReturnType<typeof quoteDesyndication>
  /** Candidate max_fee covering better fills up to the configured outbound burst. */
  maximumFee: bigint
  /** Candidate min_return in net destination shadow LIQ, checked again after fees. */
  minimumReturn: ExtendedAsset
  /** Nominal payout before any outpost share rounding, in destination token units. */
  expectedDelivery: bigint
  /** Nominal payout at min_return, in destination token units. */
  minimumDelivery: bigint
  /** Total native tolerance in basis points. */
  slippageBps: number
  /** Portion allocated to the upstream floors, in basis points. */
  upstreamSlippageBps: number
}

/** Net proceeds from the same sale curve and snapshot at both quoted sizes. */
export interface SwapOrderSettlementQuoteOptions {
  /** Original depot quote, including its single slippage budget. */
  order: SwapOrderQuote
  /** Recipient net from expectedDelivery in lamports or wei. */
  expectedNative: bigint
  /** Recipient net from minimumDelivery in the same native units. */
  nativeAtMinimumReturn: bigint
  /** Additional native units required above the floor at both sizes, default zero. */
  settlementMargin?: bigint
}

/** Slugs of the two order outposts in the depot chain registry. */
enum OrderChain {
  ETHEREUM = "ETHEREUM",
  SOLANA = "SOLANA"
}

/** Fixed depot symbols for the v4 order route. */
const OrderSymbol = {
  LIQETH: "9,LIQETH",
  LIQSOL: "9,LIQSOL",
  WIRE: "9,WIRE"
} as const

/** Native payout granularity is independent of the token's shadow conversion. */
const WeiPerGwei = 1_000_000_000n,
  OrderOutposts = {
    ethereum: {
      chainCode: OrderChain.ETHEREUM,
      shadow: OrderSymbol.LIQETH,
      liquidUnitsPerShadow: 1_000_000_000n,
      nativeSettlementUnit: WeiPerGwei
    },
    solana: {
      chainCode: OrderChain.SOLANA,
      shadow: OrderSymbol.LIQSOL,
      liquidUnitsPerShadow: 1n,
      nativeSettlementUnit: 1n
    }
  } as const

/** Resolve precision and identity together so a swapped policy cannot change units. */
function orderOutpost(symbol: Asset.Symbol) {
  const { ethereum, solana } = OrderOutposts
  return match(symbol.toString())
    .with(ethereum.shadow, () => ethereum)
    .with(solana.shadow, () => solana)
    .otherwise(() => {
      throw new Error("Unsupported swap order token or precision")
    })
}

/** Bind each generated policy to the exact LIQ/WIRE pair before applying fees. */
function assertOrderPool(
  snapshot: SwapPoolSnapshot,
  config: SysioSyndSyndConfigType
) {
  const { pool1, pool2 } = snapshot.pool,
    shadow = Asset.from(pool1.quantity).symbol
  if (
    !config ||
    pool1.contract !==
      SysioContractDefinitions[SysioContractName.liq].account ||
    pool2.contract !==
      SysioContractDefinitions[SysioContractName.token].account ||
    !Asset.from(pool2.quantity).symbol.equals(OrderSymbol.WIRE) ||
    chainSlugValue(config.token_code) !== chainSlugValue(shadow.name)
  )
    throw new Error("Order policy and LIQ/WIRE pool must match")
  return orderOutpost(shadow)
}

/** Ceil once in the units in which the minimum can be enforced. */
function orderMinimum(amount: bigint, tolerance: number, scale = 1n): bigint {
  assertQuoteTolerance(tolerance)
  if (typeof amount !== "bigint" || amount <= 0n)
    throw new Error("Expected order amount must be a positive bigint")
  return ceil(
    amount * (QuoteBasisPoints - BigInt(tolerance)),
    QuoteBasisPoints * scale
  )
}

/**
 * Price the native order using a single release tranche and the full WIRE bridge.
 * The caller separately checks registration, allowances, liquidity and actual credit.
 * This estimate creates no order, authorization or delivery guarantee.
 */
export function quoteSwapOrder(options: SwapOrderQuoteOptions): SwapOrderQuote {
  const {
    pools: [source, destination],
    syndication,
    desyndication: config,
    expectedMint,
    expectedReceipt = expectedMint,
    input: requestedInput,
    slippageBps,
    upstreamSlippageBps = Math.floor(slippageBps / 2)
  } = options
  assertQuoteTolerance(slippageBps)
  if (upstreamSlippageBps > slippageBps)
    throw new Error("Upstream tolerance exceeds the total slippage budget")
  const minimumMint = orderMinimum(expectedMint, upstreamSlippageBps)
  if (
    typeof expectedReceipt !== "bigint" ||
    expectedReceipt <= 0n ||
    expectedReceipt > expectedMint
  )
    throw new Error("Invalid source custody receipt")
  assertDistinctPools(source, destination)
  const sourceOutpost = assertOrderPool(source, syndication),
    destinationOutpost = assertOrderPool(destination, config)
  if (
    chainSlugValue(syndication.chain_code) ===
      chainSlugValue(config.chain_code) ||
    chainSlugValue(syndication.token_code) === chainSlugValue(config.token_code)
  )
    throw new Error(
      "Order requires distinct source and destination chains and tokens"
    )

  if (
    chainSlugValue(syndication.chain_code) !==
      chainSlugValue(sourceOutpost.chainCode) ||
    chainSlugValue(config.chain_code) !==
      chainSlugValue(destinationOutpost.chainCode)
  )
    throw new Error("Order policy chain must match its LIQ token")

  const grossCredit = expectedReceipt / sourceOutpost.liquidUnitsPerShadow,
    mintCredit = ceil(minimumMint, sourceOutpost.liquidUnitsPerShadow)
  if (grossCredit > SwapQuoteConstants.MaxAssetAmount)
    throw new Error("Source credit exceeds the asset range")
  if (grossCredit < mintCredit)
    throw new Error(
      "Source credit cannot meet the mint floor at depot precision"
    )
  const rate = unsigned(syndication.synd_fee_bps, QuoteBasisPoints),
    syndicationFee = (grossCredit * rate) / QuoteBasisPoints,
    netCredit = grossCredit - syndicationFee
  if (netCredit <= 0n) throw new Error("Order requires positive net credit")
  const sourceToken = source.pool.pool1
  if (
    requestedInput !== undefined &&
    (!requestedInput || !matches(requestedInput, sourceToken))
  )
    throw new Error("Order input must match the source LIQ contract and symbol")
  const spend = requestedInput
    ? units(Asset.from(requestedInput.quantity))
    : netCredit
  if (!spend || spend > netCredit)
    throw new Error(
      "Order input must be positive and within the projected net credit"
    )

  // net(g) = ceil(g * (10000 - rate) / 10000). Find the first g funding
  // the exact committed input, including the fee step at a tranche boundary.
  const fundingCredit =
      ((spend - 1n) * QuoteBasisPoints) / (QuoteBasisPoints - rate) + 1n,
    minimumCredit = fundingCredit > mintCredit ? fundingCredit : mintCredit,
    input = poolAsset(sourceToken, spend),
    first = quoteSwap({ ...source, input, slippageBps: 0 }),
    second = quoteSwap({ ...destination, input: first.output, slippageBps: 0 }),
    grossReturn = units(Asset.from(second.output.quantity)),
    quoteReturn = (quantity: bigint) =>
      quoteDesyndication({
        config,
        request: {
          chain_code: config.chain_code,
          token_code: config.token_code,
          quantity: quantity.toString()
        }
      }),
    desyndication = quoteReturn(grossReturn),
    // A better fill can raise the percentage fee. The outbound bucket bounds
    // every admissible gross return under this policy, even after a refill.
    burst = unsigned(config.desynd_burst, SwapQuoteConstants.MaxAssetAmount),
    maximumFee = BigInt(
      burst > grossReturn ? quoteReturn(burst).fee : desyndication.fee
    ),
    net = BigInt(desyndication.net),
    minimum = orderMinimum(net, upstreamSlippageBps),
    minimumReturn = poolAsset(second.output, minimum)
  return {
    minimumMint,
    minimumCredit,
    grossCredit,
    syndicationFee,
    input,
    remainder: poolAsset(sourceToken, netCredit - spend),
    first: { ...first, minimumOutput: poolAsset(first.output, 1n) },
    second: { ...second, minimumOutput: minimumReturn },
    grossReturn,
    desyndication,
    maximumFee,
    minimumReturn,
    expectedDelivery: net * destinationOutpost.liquidUnitsPerShadow,
    minimumDelivery: minimum * destinationOutpost.liquidUnitsPerShadow,
    slippageBps,
    upstreamSlippageBps
  }
}

/**
 * Remaining shadow units needed for the exact accepted input. Supply only
 * distinct, verified net releases for this order. Excess stays with the holder.
 */
export function getSwapOrderFundingShortfall(
  input: ExtendedAsset,
  releases: readonly ExtendedAsset[]
): bigint {
  const required = units(Asset.from(input.quantity))
  if (!required) throw new Error("Order input must be positive")
  return releases.reduce((remaining, release) => {
    if (!matches(input, release))
      throw new Error("Release asset must match the order input")
    const credited = units(Asset.from(release.quantity))
    return credited >= remaining ? 0n : remaining - credited
  }, required)
}

/**
 * Return the enforceable net native minimum in lamports or wei. The ETH pool
 * settlement checks whole gwei. Reject a curve or precision step that cannot support
 * the original total budget and caller's margin at either quoted delivery size.
 */
export function quoteSwapOrderSettlement(
  options: SwapOrderSettlementQuoteOptions
): bigint {
  const {
      order,
      expectedNative,
      nativeAtMinimumReturn,
      settlementMargin = 0n
    } = options,
    { nativeSettlementUnit } = orderOutpost(
      Asset.from(order.minimumReturn.quantity).symbol
    ),
    minimum = orderMinimum(
      expectedNative,
      order.slippageBps,
      nativeSettlementUnit
    ),
    minimumNative = minimum * nativeSettlementUnit
  if (minimum > BigInt(UInt64.max.toString()))
    throw new Error("Native order minimum exceeds uint64")
  if (
    typeof nativeAtMinimumReturn !== "bigint" ||
    typeof settlementMargin !== "bigint" ||
    settlementMargin < 0n ||
    minimumNative + settlementMargin > expectedNative ||
    minimumNative + settlementMargin > nativeAtMinimumReturn
  )
    throw new Error(
      "Destination sale cannot cover the native minimum and margin"
    )
  return minimumNative
}
