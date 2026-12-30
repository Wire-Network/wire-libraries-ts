import assert from "node:assert/strict"

import {
  Asset,
  contracts,
  QuoteBasisPoints,
  type SysioContracts
} from "@wireio/sdk-core"

import { createSwapPool } from "../support/swap.js"

const { quoteSwap, quoteSwapOrder } = contracts.sysio.swap

/** Fixture v1 uses the 30 Dec 2026 rehearsal mints and receipts with synthetic aligned reserves. */
const WireReserve = "66.543341600 WIRE",
  Precision = 9,
  BelowMinimumSpend = 500_000_000n,
  SlippageBps = 100,
  ReturnPolicy = {
    synd_fee_bps: 0,
    desynd_fee_bps: 5,
    synd_burst: "1000000000000000",
    synd_refill: "16666666666667",
    desynd_burst: "1000000000000000",
    desynd_refill: "16666666666667",
    window_sec: 900,
    bounty: 0,
    challenge_extra: 1_000_000_000
  },
  Ethereum = {
    policy: {
      ...ReturnPolicy,
      chain_code: "ETHEREUM",
      token_code: "LIQETH",
      min_desyndicate: 100_000_000,
      desynd_fee_flat: 5_000_000,
      custody_shortfall_bps: 100
    } satisfies SysioContracts.SysioSyndSyndConfigType,
    reserve: 25_000_000_000n,
    expectedMint: 199_273_824_345_856_374n,
    expectedReceipt: 199_273_824_345_856_373n,
    fixed: "0.190000000 LIQETH"
  },
  Solana = {
    policy: {
      ...ReturnPolicy,
      chain_code: "SOLANA",
      token_code: "LIQSOL",
      min_desyndicate: 50_000_000,
      desynd_fee_flat: 100_000,
      custody_shortfall_bps: 0
    } satisfies SysioContracts.SysioSyndSyndConfigType,
    reserve: 655_652_128_429n,
    expectedMint: 5_129_431_510n,
    expectedReceipt: 5_129_431_510n,
    fixed: "3.000000000 LIQSOL"
  }

/** Independently calculated first LIQSOL spends reaching the LIQETH gross minimum. */
const Cases = [
  { fee: 500, minimumSpend: 2_931_271_365n },
  { fee: 100, minimumSpend: 2_697_768_338n },
  { fee: 30, minimumSpend: 2_659_789_692n }
] as const

/** Matched pool, source receipt and return policy. */
type Side = typeof Ethereum | typeof Solana

/** Keep the yield cap within the fee. No yield sale runs during these quotes. */
function createPoolSnapshot(
  { policy, reserve }: Side,
  fee: number
): contracts.sysio.swap.SwapPoolSnapshot {
  const pool = createSwapPool(),
    sym = `${Precision},${policy.token_code}`,
    quantity = Asset.fromUnits(reserve.toString(), sym).toString(),
    pair = `${policy.token_code}P`
  return {
    pool: {
      ...pool,
      supply: `10.000000000 ${pair}`,
      max_supply: `1000000.000000000 ${pair}`,
      locked_shares: `0.000000000 ${pair}`,
      pool1: { ...pool.pool1, quantity },
      pool2: { ...pool.pool2, quantity: WireReserve },
      yield_leg: { sym, contract: pool.pool1.contract },
      last_tick_depth: reserve.toString(),
      depth_cap_bps: fee,
      fee
    },
    yield: {
      account: { balance: quantity, index_checkpoint: "0", owed_wire: 0 },
      index: null
    }
  }
}

/** Compare the same custody receipt at every rate and spend. */
function createOrderOptions(
  source: Side,
  destination: Side,
  fee: number
): contracts.sysio.swap.SwapOrderQuoteOptions {
  return {
    pools: [
      createPoolSnapshot(source, fee),
      createPoolSnapshot(destination, fee)
    ],
    syndication: source.policy,
    desyndication: destination.policy,
    expectedMint: source.expectedMint,
    expectedReceipt: source.expectedReceipt,
    slippageBps: SlippageBps
  }
}

/** Keep asset amounts exact and identify their symbols in the table heading. */
function quantity(asset: SysioContracts.ExtendedAsset) {
  return Asset.from(asset.quantity).quantity
}

/** Format one Markdown table row. */
function row(...cells: (number | string)[]) {
  return `| ${cells.join(" | ")} |`
}

/** Truncate only the displayed percentage, to four decimal places. */
function percent(loss: bigint, total: bigint) {
  const scale = 1_000_000n
  return `${Asset.formatUnits(((loss * scale) / total).toString(), 4)}%`
}

/** Equal WIRE reserves cancel in the spot ratio. Keep the fee multiplier exact. */
function compare(source: Side, destination: Side) {
  const rows = Cases.flatMap(({ fee }) => {
    const base = createOrderOptions(source, destination, fee),
      input = { ...base.pools[0].pool.pool1, quantity: source.fixed },
      scale = QuoteBasisPoints ** 2n,
      retained = (QuoteBasisPoints - BigInt(fee)) ** 2n,
      feeOnly = percent(scale - retained, scale),
      quotes = {
        Full: quoteSwapOrder(base),
        Fixed: quoteSwapOrder({ ...base, input })
      }
    return Object.entries(quotes).map(([mode, order]) => {
      const spend = Asset.from(order.input.quantity),
        ideal = BigInt(spend.units.toString()) * destination.reserve * retained,
        actual = order.grossReturn * source.reserve * scale,
        depth = percent(ideal - actual, ideal),
        { fee: charge, net } = order.desyndication
      return row(
        mode,
        fee,
        feeOnly,
        depth,
        spend.quantity,
        quantity(order.remainder),
        quantity(order.first.output),
        quantity(order.second.output),
        Asset.formatUnits(charge, Precision),
        Asset.formatUnits(net, Precision),
        quantity(order.minimumReturn)
      )
    })
  })
  return [
    `## ${source.policy.token_code} → ${destination.policy.token_code}`,
    "",
    "| Mode | bp/hop | Fee only | Depth | Spend | Retained | WIRE | Gross | Return fee | Net | Net floor |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...rows
  ].join("\n")
}

/** A rejected order has no net quote. Show the two pool outputs up to its failed gross check. */
function boundary({ fee, minimumSpend }: (typeof Cases)[number]) {
  const base = createOrderOptions(Solana, Ethereum, fee),
    [source, destination] = base.pools,
    { symbol } = Asset.from(source.pool.pool1.quantity),
    at = (amount: bigint) => ({
      ...base,
      input: {
        ...source.pool.pool1,
        quantity: Asset.fromUnits(amount.toString(), symbol).toString()
      }
    }),
    rejected = (amount: bigint) => {
      const order = at(amount)
      assert.throws(() => quoteSwapOrder(order), /configured minimum/)
      const first = quoteSwap({
          ...source,
          input: order.input,
          slippageBps: 0
        }),
        second = quoteSwap({
          ...destination,
          input: first.output,
          slippageBps: 0
        })
      return quantity(second.output)
    },
    accepted = (amount: bigint) =>
      quantity(quoteSwapOrder(at(amount)).second.output)
  return row(
    fee,
    rejected(BelowMinimumSpend),
    Asset.formatUnits(minimumSpend.toString(), Precision),
    rejected(minimumSpend - 1n),
    accepted(minimumSpend),
    accepted(minimumSpend + 1n)
  )
}

/** Produce stable Markdown with no external reads, writes or native payout assumptions. */
export function createSwapFeeReport(): string {
  return [
    "# Wire swap order fees · v1",
    "Full spends the entire release. Fixed leaves the unspent LIQ on Wire. Spend and retained are in source LIQ.",
    "The gross minimum applies before the return charge. Gross, return fee, net and net floor are in destination LIQ.",
    "These offline quotes use simulated reserves. They exclude live capacity checks and native payout.",
    "Fee only compounds both rates at spot. Depth includes rounding relative to that result.",
    `Each pool starts with ${WireReserve}. The LIQ sides hold ${Asset.formatUnits(Ethereum.reserve.toString(), Precision)} LIQETH and ${Asset.formatUnits(Solana.reserve.toString(), Precision)} LIQSOL.`,
    compare(Ethereum, Solana),
    compare(Solana, Ethereum),
    `## LIQSOL spend needed for ${Asset.formatUnits(Ethereum.policy.min_desyndicate, Precision)} LIQETH gross`,
    [
      "| bp/hop | Gross at 0.5 (rejected) | First spend | −1 atom (rejected) | At first spend | +1 atom |",
      "| ---: | ---: | ---: | ---: | ---: | ---: |",
      ...Cases.map(boundary)
    ].join("\n")
  ].join("\n\n")
}

if (require.main === module) process.stdout.write(`${createSwapFeeReport()}\n`)
