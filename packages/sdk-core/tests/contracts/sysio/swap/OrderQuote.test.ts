import { Asset, contracts, type SysioContracts } from "@wireio/sdk-core"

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
    expect(quote.remainder.quantity).toBe("0.000000000 LIQETH")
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

  test("should charge the release on the entire credit but swap only the requested LIQ", () => {
    const input = { contract: "sysio.liq", quantity: "0.500000000 LIQETH" },
      quote = quoteSwapOrder({ ...options(), input })
    expect(quote.grossCredit).toBe(1_000_000_000n)
    expect(quote.syndicationFee).toBe(500_000n)
    expect(quote.input).toEqual(input)
    expect(quote.remainder).toEqual({
      ...input,
      quantity: "0.499500000 LIQETH"
    })
    expect(quote.minimumCredit).toBe(995_000_000n)
    expect(quote.first.output.quantity).toBe("0.949523810 WIRE")
    expect(
      quoteSwapOrder({
        ...options(),
        input,
        expectedMint: 2_000_000_000_000_000_000n
      }).minimumReturn
    ).toEqual(quote.minimumReturn)
  })

  test("should fund the fixed input at the first sufficient gross unit across a fee step", () => {
    const input = { contract: "sysio.liq", quantity: "0.999499999 LIQETH" },
      quote = quoteSwapOrder({ ...options(), input })
    expect(quote.minimumCredit).toBe(999_999_998n)
    expect(quote.remainder.quantity).toBe("0.000000001 LIQETH")
    const atFloor = {
      ...options(),
      input,
      expectedReceipt: quote.minimumCredit * 1_000_000_000n
    }
    expect(quoteSwapOrder(atFloor).remainder.quantity).toBe(
      "0.000000000 LIQETH"
    )
    expect(() =>
      quoteSwapOrder({
        ...atFloor,
        expectedReceipt: atFloor.expectedReceipt - 1n
      })
    ).toThrow(/net credit/)
  })

  test("should keep a fixed SOL spend across a better release and reject a one-unit shortfall", () => {
    const input = { contract: "sysio.liq", quantity: "0.999500000 LIQSOL" },
      base = { ...reverseOptions(), input },
      quoted = quoteSwapOrder(base),
      better = quoteSwapOrder({ ...base, expectedMint: 1_000_002_000n })
    expect(quoted.minimumCredit).toBe(999_999_999n)
    expect(better.syndicationFee).toBe(500_001n)
    expect(better.remainder.quantity).toBe("0.000001999 LIQSOL")
    expect(better.second.output).toEqual(quoted.second.output)
    expect(() =>
      quoteSwapOrder({ ...base, expectedReceipt: quoted.minimumCredit - 1n })
    ).toThrow(/net credit/)
  })

  test.each([
    ["sysio.token", "0.500000000 LIQETH"],
    ["sysio.liq", "0.500000000 LIQSOL"],
    ["sysio.token", "0.500000000 WIRE"],
    ["sysio.liq", "0.5000 LIQETH"],
    ["sysio.liq", "0.000000000 LIQETH"],
    ["sysio.liq", "-0.500000000 LIQETH"],
    ["sysio.liq", "0.999500001 LIQETH"]
  ])(
    "should reject an invalid exact input from %s of %s",
    (contract, quantity) => {
      expect(() =>
        quoteSwapOrder({ ...options(), input: { contract, quantity } })
      ).toThrow(/input|invalid integer/i)
    }
  )

  // Tools #235 (018ee1bb), wire-platform-build-system run 50101257986.
  // Credits and net returns are from the OPP envelopes. Reconstruct [LIQ, WIRE]
  // from the two 10/10 pools in execution order, retaining both pool fees.
  // Model the 58,350 LIQSOL yield units in epoch 2 as one sale before 101.
  // 46,036 WIRE units distributed over 12,100,058,350 LIQSOL units of supply.
  test.each([
    {
      id: 201,
      order: reverseOptions,
      credit: 600_000_000n,
      source: [10_000_000_000, 10_000_000_000],
      destination: [10_000_000_000, 10_000_000_000],
      bridge: "0.452380953 WIRE",
      gross: 411_161_731n,
      fee: "5205580",
      net: "405956151"
    },
    {
      id: 202,
      order: reverseOptions,
      credit: 700_000_000n,
      source: [10_500_000_000, 9_547_619_047],
      destination: [9_588_838_269, 10_452_380_953],
      bridge: "0.412283549 WIRE",
      gross: 345_676_045n,
      fee: "5172838",
      net: "340503207"
    },
    {
      id: 101,
      order: options,
      credit: 597_821_473n,
      source: [9_243_162_224, 10_864_664_502],
      destination: [11_000_058_350, 9_135_289_462],
      yield: {
        account: {
          balance: "11.000058350 LIQSOL",
          index_checkpoint: "0",
          owed_wire: 0
        },
        index: { index: "3804609", pot: 46_036, carry: "9101064850" }
      },
      bridge: "0.529675635 WIRE",
      gross: 572_698_993n,
      fee: "386349",
      net: "572312644"
    },
    {
      id: 102,
      order: options,
      credit: 697_458_385n,
      source: [9_743_162_224, 10_334_988_867],
      destination: [10_427_359_357, 9_665_006_947],
      bridge: "0.479258222 WIRE",
      gross: 468_001_156n,
      fee: "334000",
      net: "467667156"
    }
  ])("should match the depot legs of Tools #235 order $id", vector => {
    const state = vector.order(),
      { pools, syndication, desyndication } = state,
      toEthereum = desyndication.token_code === "LIQETH"
    pools.forEach(({ pool }, index) => {
      const [liquid, wire] = index === 0 ? vector.source : vector.destination
      pool.fee = 500
      pool.pool1.quantity = Asset.fromUnits(
        liquid,
        Asset.from(pool.pool1.quantity).symbol
      ).toString()
      pool.pool2.quantity = Asset.fromUnits(wire, "9,WIRE").toString()
    })
    if (vector.yield) {
      pools[1].pool.yield_leg = { contract: "sysio.liq", sym: "9,LIQSOL" }
      pools[1].yield = vector.yield
    }
    syndication.synd_fee_bps = 0
    desyndication.desynd_fee_flat = toEthereum ? 5_000_000 : 100_000
    desyndication.min_desyndicate = toEthereum ? 100_000_000 : 50_000_000
    desyndication.desynd_burst = "1000000000000000"
    // Replay from recorded credit at par, without estimating the native deposit.
    const input = {
        contract: "sysio.liq",
        quantity: `0.500000000 ${syndication.token_code}`
      },
      quote = quoteSwapOrder({
        ...state,
        input,
        expectedMint: toEthereum
          ? vector.credit
          : vector.credit * 1_000_000_000n
      })
    expect(quote.input).toEqual(input)
    expect(quote.grossCredit).toBe(vector.credit)
    expect(BigInt(Asset.from(quote.remainder.quantity).units.toString())).toBe(
      vector.credit - 500_000_000n
    )
    expect(quote.first.output.quantity).toBe(vector.bridge)
    expect(quote.second.accruedYield.quantity).toBe(
      vector.yield ? "0.000041850 WIRE" : "0.000000000 WIRE"
    )
    expect(quote.grossReturn).toBe(vector.gross)
    expect(quote.desyndication).toEqual({ fee: vector.fee, net: vector.net })
    // Compare against the flow's signed limits, independent of SDK suggestions.
    expect(BigInt(quote.desyndication.fee)).toBeLessThanOrEqual(
      toEthereum ? 5_500_000n : 1_000_000n
    )
    expect(BigInt(quote.desyndication.net)).toBeGreaterThanOrEqual(200_000_000n)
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
