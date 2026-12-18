import { Asset, contracts } from "@wireio/sdk-core"
import {
  createSwapPool,
  createSwapYieldSnapshot
} from "../../../support/swap.js"

const { quoteSwapRoute, quoteSwap, SwapRouteMinimumError } =
  contracts.sysio.swap
/** Two independent pools with equal reserves, for reversible route fixtures. */
function options(): contracts.sysio.swap.SwapRouteQuoteOptions {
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
    input: { contract: "sysio.liq", quantity: "1.000000000 LIQETH" },
    slippageBps: 50
  }
}

describe("two-pool route", () => {
  test.each([false, true])(
    "preserves both fees and one total tolerance (reverse=%s)",
    reverse => {
      const input = options()
      if (reverse) {
        input.pools = [input.pools[1], input.pools[0]]
        input.input.quantity = "1.000000000 LIQSOL"
      }
      const before = JSON.stringify(input),
        result = quoteSwapRoute(input)
      expect(result.first.output.quantity).toBe("1.812727273 WIRE")
      expect(result.intermediate.quantity).toBe("1.808195454 WIRE")
      expect(result.first.fee.quantity).toBe("0.005454545 WIRE")
      expect(result.remainder.quantity).toBe("0.004531819 WIRE")
      const expected = quoteSwap({
        ...input.pools[1],
        input: result.first.output,
        slippageBps: 50
      })
      expect(result.referenceOutput).toEqual(expected.output)
      expect(result.second.minimumOutput).toEqual(expected.minimumOutput)
      expect(
        BigInt(Asset.from(result.second.output.quantity).units.toString())
      ).toBeGreaterThanOrEqual(
        BigInt(
          Asset.from(result.second.minimumOutput.quantity).units.toString()
        )
      )
      expect(JSON.stringify(input)).toBe(before)
    }
  )
  test("zero tolerance spends all first-hop output with no remainder", () => {
    const result = quoteSwapRoute({ ...options(), slippageBps: 0 })
    expect(result.referenceOutput).toEqual(result.second.output)
    expect(result.intermediate).toEqual(result.first.output)
    expect(result.second.minimumOutput).toEqual(result.second.output)
    expect(result.remainder.quantity).toBe("0.000000000 WIRE")
  })
  test("accrues yield independently in both pools", () => {
    const input = options()
    input.pools.forEach(snapshot => {
      const symbol = Asset.from(snapshot.pool.pool1.quantity).symbol
      snapshot.pool.yield_leg = {
        contract: "sysio.liq",
        sym: symbol.toString()
      }
      snapshot.yield = createSwapYieldSnapshot()
      snapshot.yield.account!.balance = `12.000000000 ${symbol.name}`
    })
    const result = quoteSwapRoute(input)
    expect(result.first.accruedYield.quantity).toBe("7.000000000 WIRE")
    expect(result.second.accruedYield.quantity).toBe("7.000000000 WIRE")
    delete input.pools[1].yield
    expect(() => quoteSwapRoute(input)).toThrow(/snapshot/)
  })
  test("rejects duplicate pools, issuer/precision mismatch and fractional tolerance", () => {
    const input = options()
    expect(() =>
      quoteSwapRoute({ ...input, pools: [input.pools[0], input.pools[0]] })
    ).toThrow(/distinct/)
    expect(() => quoteSwapRoute({ ...input, slippageBps: 1.5 })).toThrow(
      /tolerance/
    )
    input.pools[1].pool.pool2.contract = "other.token"
    expect(() => quoteSwapRoute(input)).toThrow(/intermediate token/)
    input.pools[1].pool.pool2 = {
      contract: "sysio.token",
      quantity: "20.0000 WIRE"
    }
    expect(() => quoteSwapRoute(input)).toThrow(/intermediate token/)
  })
  test("dust has a specific error; malformed input is not disguised as dust", () => {
    const input = options()
    input.input.quantity = "0.000000001 LIQETH"
    expect(() => quoteSwapRoute(input)).toThrow(SwapRouteMinimumError)
    expect(() => quoteSwapRoute(input)).toThrow(
      expect.objectContaining({ name: "SwapRouteMinimumError" })
    )
    input.input.quantity = "-1.000000000 LIQETH"
    expect(() => quoteSwapRoute(input)).not.toThrow(SwapRouteMinimumError)
  })
})

describe("getMinimumSwapRouteInput", () => {
  const { getMinimumSwapRouteInput } = contracts.sysio.swap
  test.each([0, 50, 100, 500])(
    "matches a bounded independent scan at %i bps",
    slippageBps => {
      const route = options(),
        [first, second] = route.pools,
        at = (value: number) => ({
          ...route,
          slippageBps,
          input: {
            ...route.input,
            quantity: Asset.fromUnits(value, "9,LIQETH").toString()
          }
        })
      first.pool.pool1.quantity = "1.000000000 LIQETH"
      first.pool.pool2.quantity = "1.000000000 WIRE"
      second.pool.pool1.quantity = "7.000000000 LIQSOL"
      second.pool.pool2.quantity = "4.000000000 WIRE"
      if (slippageBps === 50) {
        expect(() => quoteSwapRoute(at(6))).not.toThrow()
        expect(() => quoteSwapRoute(at(8))).toThrow(SwapRouteMinimumError)
        expect(getMinimumSwapRouteInput(at(8))).toBe(6n)
      }
      const firstValid = Array.from(
        { length: 32 },
        (_, index) => index + 1
      ).find(value => {
        try {
          quoteSwapRoute(at(value))
          return true
        } catch (error) {
          if (error instanceof SwapRouteMinimumError) return false
          throw error
        }
      })
      expect(firstValid).toBeDefined()
      expect(getMinimumSwapRouteInput(at(32))).toBe(BigInt(firstValid!))
      expect(() => getMinimumSwapRouteInput(at(firstValid! - 1))).toThrow(
        SwapRouteMinimumError
      )
    }
  )
  test("preserves identity failures during the search", () => {
    const route = options()
    route.input.contract = "other"
    expect(() => getMinimumSwapRouteInput(route)).toThrow(/match/)
  })
})
