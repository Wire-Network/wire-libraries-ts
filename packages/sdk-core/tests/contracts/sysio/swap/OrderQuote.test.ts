import { contracts, type SysioContracts } from "@wireio/sdk-core"

import {
  createSwapPool,
  createSwapYieldSnapshot
} from "../../../support/swap.js"

const {
  quoteSwapOrder,
  quoteSwapOrderSettlement,
  getSwapOrderFundingShortfall
} = contracts.sysio.swap

/** Single-tranche release and a nonzero flat plus percentage return fee. */
function options(): contracts.sysio.swap.SwapOrderQuoteOptions {
  const syndication: SysioContracts.SysioSyndSyndConfigType = {
    chain_code: "ETHEREUM",
    token_code: "LIQETH",
    synd_fee_bps: 5,
    desynd_fee_bps: 5,
    synd_burst: "10000000000",
    synd_refill: "10000000",
    desynd_burst: "10000000000",
    desynd_refill: "10000000",
    window_sec: 60,
    bounty: 1,
    challenge_extra: 1,
    min_desyndicate: "50000000",
    desynd_fee_flat: "100000",
    custody_shortfall_bps: 0
  }
  return {
    pools: [
      { pool: createSwapPool() },
      {
        pool: createSwapPool({
          supply: "10.000000000 LIQSOLP",
          pool1: { contract: "sysio.liq", quantity: "10.000000000 LIQSOL" }
        })
      }
    ],
    syndication,
    desyndication: {
      ...syndication,
      chain_code: "SOLANA",
      token_code: "LIQSOL"
    },
    expectedMint: 1_000_000_000_000_000_000n,
    slippageBps: 100
  }
}

/** Reverse both policy rows and both pools, with equal nominal SOL input. */
function reverseOptions(): contracts.sysio.swap.SwapOrderQuoteOptions {
  const { pools, syndication, desyndication, slippageBps } = options()
  return {
    pools: [pools[1], pools[0]],
    syndication: desyndication,
    desyndication: syndication,
    expectedMint: 1_000_000_000n,
    slippageBps
  }
}

describe("quoteSwapOrder", () => {
  test("should spend the full WIRE output and protect net LIQ after every fee", () => {
    const input = options(),
      before = structuredClone(input),
      quote = quoteSwapOrder(input)
    expect(quote.grossCredit).toBe(1_000_000_000n)
    expect(quote.syndicationFee).toBe(500_000n)
    expect(quote.input.quantity).toBe("0.999500000 LIQETH")
    expect(quote.first.fee.quantity).toBe("0.005452066 WIRE")
    expect(quote.first.output.quantity).toBe("1.811903268 WIRE")
    expect(quote.first.minimumOutput.quantity).toBe("0.000000001 WIRE")
    expect(quote.second.grossOutput.quantity).toBe("0.830694710 LIQSOL")
    expect(quote.second.fee.quantity).toBe("0.002492084 LIQSOL")
    expect(quote.second.output.quantity).toBe("0.828202626 LIQSOL")
    expect(quote.grossReturn).toBe(828_202_626n)
    expect(quote.desyndication).toEqual({ fee: "514101", net: "827688525" })
    expect(quote.maximumFee).toBe(5_100_000n)
    expect(quote.expectedDelivery).toBe(827_688_525n)
    expect(quote.minimumReturn.quantity).toBe("0.823550083 LIQSOL")
    expect(quote.second.minimumOutput).toEqual(quote.minimumReturn)
    expect(quote.minimumDelivery).toBe(823_550_083n)
    expect(quote.minimumMint).toBe(995_000_000_000_000_000n)
    expect(quote.minimumCredit).toBe(999_999_999n)
    expect(input).toEqual(before)
  })

  test("should cover a better fill across a fee increment without lowering the net floor", () => {
    const input = options(),
      quote = quoteSwapOrder(input),
      config = input.desyndication,
      improved = contracts.sysio.synd.quoteDesyndication({
        config,
        request: {
          chain_code: config.chain_code,
          token_code: config.token_code,
          quantity: (quote.grossReturn + 1_999n).toString()
        }
      })
    expect(improved.fee).toBe("514102")
    expect(BigInt(improved.fee)).toBeGreaterThan(
      BigInt(quote.desyndication.fee)
    )
    expect(BigInt(improved.fee)).toBeLessThanOrEqual(quote.maximumFee)
    expect(BigInt(improved.net)).toBeGreaterThan(quote.minimumDelivery)
    config.desynd_burst = "828204625"
    expect(quoteSwapOrder(input).maximumFee).toBe(514_102n)
    config.desynd_fee_bps = 0
    expect(quoteSwapOrder(input).maximumFee).toBe(100_000n)
  })

  test("should keep allowance checks separate and reject malformed burst limits", () => {
    const input = options()
    input.desyndication.desynd_burst = 0
    expect(quoteSwapOrder(input).maximumFee).toBe(514_101n)
    input.desyndication.desynd_burst = Number.MAX_SAFE_INTEGER + 1
    expect(() => quoteSwapOrder(input)).toThrow(/unsafe integer/)
  })

  test("should floor measured receipts and fees but ceil both entry guards", () => {
    const input = options()
    input.expectedMint += 2_000_000_000_001n
    input.expectedReceipt = input.expectedMint - 2n
    const quote = quoteSwapOrder(input)
    expect(quote.grossCredit).toBe(1_000_001_999n)
    expect(quote.syndicationFee).toBe(500_000n)
    expect(quote.minimumMint).toBe(995_001_990_000_000_001n)
    expect(quote.minimumCredit).toBe(1_000_001_999n)
    delete input.expectedReceipt
    expect(quoteSwapOrder(input).syndicationFee).toBe(500_001n)
  })

  test("should convert a net LIQETH floor back to wei for the destination adapter", () => {
    const quote = quoteSwapOrder({
      ...reverseOptions(),
      upstreamSlippageBps: 25
    })
    expect(quote.minimumMint).toBe(997_500_000n)
    expect(quote.minimumCredit).toBe(999_999_999n)
    expect(quote.minimumReturn.quantity).toBe("0.825619304 LIQETH")
    expect(quote.expectedDelivery).toBe(827_688_525_000_000_000n)
    expect(quote.minimumDelivery).toBe(825_619_304_000_000_000n)
  })

  test("should retain the entire delivery when upstream tolerance is zero", () => {
    const quote = quoteSwapOrder({ ...options(), upstreamSlippageBps: 0 })
    expect(quote.minimumDelivery).toBe(quote.expectedDelivery)
    expect(quote.minimumCredit).toBe(quote.grossCredit)
    expect(
      quoteSwapOrder({ ...options(), slippageBps: 51 }).upstreamSlippageBps
    ).toBe(25)
  })

  test("should keep the ETH credit floor at the fixed spend when release is free", () => {
    const input = options()
    input.syndication.synd_fee_bps = 0
    const quote = quoteSwapOrder(input)
    expect(quote.minimumMint).toBeLessThan(input.expectedMint)
    expect(quote.input.quantity).toBe("1.000000000 LIQETH")
    expect(quote.minimumCredit).toBe(quote.grossCredit)
    expect(quote.minimumDelivery).toBeLessThan(quote.expectedDelivery)
  })

  test("should fund the exact input across partial releases without changing the order", () => {
    const { input, minimumCredit } = quoteSwapOrder(options()),
      net = (gross: bigint) => gross - (gross * 5n) / 10_000n,
      first = { ...input, quantity: "0.994502500 LIQETH" },
      final = { ...input, quantity: "0.004997500 LIQETH" }
    expect(net(995_000_000n)).toBe(994_502_500n)
    expect(net(minimumCredit)).toBe(999_500_000n)
    expect(net(minimumCredit - 1n)).toBe(999_499_999n)
    expect(getSwapOrderFundingShortfall(input, [])).toBe(999_500_000n)
    expect(getSwapOrderFundingShortfall(input, [first])).toBe(4_997_500n)
    expect(getSwapOrderFundingShortfall(input, [first, final])).toBe(0n)
    expect(getSwapOrderFundingShortfall(input, [first, input])).toBe(0n)
    expect(() =>
      getSwapOrderFundingShortfall(input, [{ ...first, contract: "other" }])
    ).toThrow(/asset/)
    expect(() =>
      getSwapOrderFundingShortfall(input, [
        { ...first, quantity: "-0.000000001 LIQETH" }
      ])
    ).toThrow()
  })

  test("should reject a fee that consumes all credit", () => {
    const input = options()
    input.syndication.synd_fee_bps = 10_000
    expect(() => quoteSwapOrder(input)).toThrow(/positive net/)
  })

  test.each([0, 1])(
    "should protect a one-wei credit boundary at %i bps",
    slippageBps => {
      const input = { ...options(), slippageBps }
      expect(quoteSwapOrder(input).minimumCredit).toBe(1_000_000_000n)
      expect(() =>
        quoteSwapOrder({ ...input, expectedMint: input.expectedMint + 1n })
      ).toThrow(/mint floor/)
      expect(() =>
        quoteSwapOrder({ ...input, expectedReceipt: input.expectedMint - 1n })
      ).toThrow(/mint floor/)
    }
  )

  test("should reject swapped chain codes even if both pool tokens still match their policies", () => {
    const input = options(),
      { syndication, desyndication } = input
    expect(() =>
      quoteSwapOrder({
        ...input,
        syndication: { ...syndication, chain_code: desyndication.chain_code },
        desyndication: { ...desyndication, chain_code: syndication.chain_code }
      })
    ).toThrow(/chain.*match/)
  })

  test("should require yield evidence before pricing a registered yield leg", () => {
    const input = options(),
      source = input.pools[0]
    source.pool.yield_leg = { contract: "sysio.liq", sym: "9,LIQETH" }
    expect(() => quoteSwapOrder(input)).toThrow(/snapshot/)
    source.yield = createSwapYieldSnapshot()
    expect(quoteSwapOrder(input).first.accruedYield.quantity).toBe(
      "7.000000000 WIRE"
    )
  })

  test("should reject unrepresentable credit, dust and an excessive or unknown release fee", () => {
    const input = options()
    expect(() => quoteSwapOrder({ ...input, expectedMint: 0n })).toThrow(
      /positive/
    )
    expect(() => quoteSwapOrder({ ...input, expectedReceipt: 0n })).toThrow(
      /receipt/
    )
    expect(() =>
      quoteSwapOrder({ ...input, expectedReceipt: input.expectedMint + 1n })
    ).toThrow(/receipt/)
    expect(() =>
      quoteSwapOrder({ ...input, expectedReceipt: 994_999_999_999_999_999n })
    ).toThrow(/mint floor/)
    expect(() =>
      quoteSwapOrder({ ...input, expectedMint: (1n << 62n) * 1_000_000_000n })
    ).toThrow(/asset range/)
    expect(() =>
      quoteSwapOrder({ ...input, expectedMint: 1_000_000_000n })
    ).toThrow(/positive/)
    input.syndication.synd_fee_bps = 10_001
    expect(() => quoteSwapOrder(input)).toThrow(/range/)
    input.syndication.synd_fee_bps = NaN
    expect(() => quoteSwapOrder(input)).toThrow(/unsafe integer/)
  })

  test("should reject a gross amount below the desyndication threshold", () => {
    const input = options()
    input.desyndication.min_desyndicate = 828_202_626
    expect(quoteSwapOrder(input).grossReturn).toBe(828_202_626n)
    input.desyndication.min_desyndicate = 828_202_627
    expect(() => quoteSwapOrder(input)).toThrow(/configured minimum/)
  })

  test("should refuse duplicate pools, wrong issuers, bridge and policy identities", () => {
    const input = options(),
      [first, second] = input.pools
    expect(() => quoteSwapOrder({ ...input, pools: [first, first] })).toThrow(
      /distinct/
    )
    expect(() => quoteSwapOrder({ ...input, pools: [second, first] })).toThrow(
      /must match/
    )
    expect(() =>
      quoteSwapOrder({
        ...input,
        desyndication: {
          ...input.desyndication,
          chain_code: input.syndication.chain_code
        }
      })
    ).toThrow(/distinct/)
    first.pool.pool1.contract = "other.liq"
    expect(() => quoteSwapOrder(input)).toThrow(/must match/)
    first.pool.pool1.contract = "sysio.liq"
    first.pool.pool2.quantity = second.pool.pool2.quantity = "20.000000000 FAKE"
    expect(() => quoteSwapOrder(input)).toThrow(/must match/)
  })

  test("should refuse unsupported or mismatched shadow amounts", () => {
    const input = options()
    input.pools[0].pool.pool1.quantity = "10.0000 LIQETH"
    expect(() => quoteSwapOrder(input)).toThrow(/precision/)
    input.pools[0].pool.pool1.quantity = "10.000000000 LIQSOL"
    input.syndication.token_code = input.desyndication.token_code
    expect(() => quoteSwapOrder(input)).toThrow(/distinct/)
  })

  test.each([-1, 1.5, 101, 10000])(
    "should reject an invalid upstream allocation of %s",
    upstreamSlippageBps => {
      expect(() =>
        quoteSwapOrder({ ...options(), upstreamSlippageBps })
      ).toThrow(/tolerance/)
    }
  )
})

describe("quoteSwapOrderSettlement", () => {
  test("should ceil the total tolerance once against net SOL and require the reserved margin at the LIQ floor", () => {
    const order = quoteSwapOrder(options()),
      sale = {
        order,
        expectedNative: 10_000_000_001n,
        nativeAtMinimumReturn: 9_900_000_001n
      }
    expect(quoteSwapOrderSettlement(sale)).toBe(9_900_000_001n)
    expect(() =>
      quoteSwapOrderSettlement({
        ...sale,
        nativeAtMinimumReturn: 9_900_000_000n
      })
    ).toThrow(/margin/)
    expect(() =>
      quoteSwapOrderSettlement({ ...sale, settlementMargin: 1n })
    ).toThrow(/margin/)
    expect(() =>
      quoteSwapOrderSettlement({ ...sale, settlementMargin: -1n })
    ).toThrow(/margin/)
    expect(
      quoteSwapOrderSettlement({
        ...sale,
        settlementMargin: 1n,
        nativeAtMinimumReturn: sale.nativeAtMinimumReturn + 1n
      })
    ).toBe(9_900_000_001n)
  })

  test("should require the ETH fill to support the next whole gwei", () => {
    const order = quoteSwapOrder(reverseOptions()),
      sale = {
        order,
        expectedNative: 1_000_000_000_000_000_001n,
        nativeAtMinimumReturn: 990_000_001_000_000_000n
      }
    expect(quoteSwapOrderSettlement(sale)).toBe(sale.nativeAtMinimumReturn)
    expect(() =>
      quoteSwapOrderSettlement({
        ...sale,
        nativeAtMinimumReturn: sale.nativeAtMinimumReturn - 1n
      })
    ).toThrow(/native minimum/)
  })

  test("should reject zero or out-of-range native minima", () => {
    const order = quoteSwapOrder({ ...options(), slippageBps: 0 })
    expect(() =>
      quoteSwapOrderSettlement({
        order,
        expectedNative: 0n,
        nativeAtMinimumReturn: 1n
      })
    ).toThrow(/positive/)
    expect(() =>
      quoteSwapOrderSettlement({
        order,
        expectedNative: 1n << 64n,
        nativeAtMinimumReturn: 1n << 64n
      })
    ).toThrow(/uint64/)
  })
})
