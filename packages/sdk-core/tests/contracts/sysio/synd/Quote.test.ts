import { contracts, SlugName } from "@wireio/sdk-core"

const { quoteDesyndication } = contracts.sysio.synd
/** Current generated policy, with independent examples of the contract fee rules. */
function options(
  quantity = "1000000000"
): contracts.sysio.synd.DesyndicationQuoteOptions {
  return {
    request: { chain_code: "SOLANA", token_code: "LIQSOL", quantity },
    config: {
      chain_code: "SOLANA",
      token_code: "LIQSOL",
      synd_fee_bps: 0,
      desynd_fee_bps: 5,
      synd_burst: "1000000000000000",
      synd_refill: "33333333333334",
      desynd_burst: "1000000000000000",
      desynd_refill: "33333333333334",
      window_sec: 1200,
      bounty: 0,
      challenge_extra: "1000000000",
      min_desyndicate: "50000000",
      desynd_fee_flat: "100000",
      custody_shortfall_bps: 0
    }
  }
}

test("matches percentage plus flat fee in generated quotedesynd units without mutating state", () => {
  const input = options(),
    before = JSON.stringify(input)
  expect(quoteDesyndication(input)).toEqual({ fee: "600000", net: "999400000" })
  expect(JSON.stringify(input)).toBe(before)
})

test("preserves the SDK slug contract: bare strings are names, not packed decimals", () => {
  const input = options()
  input.request.chain_code = String(SlugName.from("SOLANA"))
  expect(() => quoteDesyndication(input)).toThrow("SlugName.from")
})

test("floors the proportional fee, permits a genuine zero fee and checks the gross minimum", () => {
  const input = options("1999")
  input.config.min_desyndicate = 1999
  input.config.desynd_fee_flat = 100
  expect(quoteDesyndication(input)).toEqual({ fee: "100", net: "1899" })
  input.request.quantity = "2000"
  expect(quoteDesyndication(input)).toEqual({ fee: "101", net: "1899" })
  input.config.desynd_fee_bps = 0
  input.config.desynd_fee_flat = 0
  expect(quoteDesyndication(input)).toEqual({ fee: "0", net: "2000" })
  input.request.quantity = "1998"
  expect(() => quoteDesyndication(input)).toThrow("minimum")
})

test("does not mistake a quote for available bucket capacity", () => {
  const input = options()
  input.config.desynd_burst = 0
  expect(quoteDesyndication(input).net).toBe("999400000")
})

test("preserves integers beyond number precision and rejects unsafe numeric requests", () => {
  const input = options("9007199254740993")
  input.config.desynd_fee_bps = 0
  input.config.desynd_fee_flat = 1
  expect(quoteDesyndication(input)).toEqual({
    fee: "1",
    net: "9007199254740992"
  })
  input.request.quantity = Number.MAX_SAFE_INTEGER + 1
  expect(() => quoteDesyndication(input)).toThrow("unsafe integer")
})

test.each(["chain_code", "token_code"] as const)("refuses wrong %s", field => {
  const input = options()
  input.request[field] = "OTHER"
  expect(() => quoteDesyndication(input)).toThrow("does not match")
})

test("requires known policy, valid rates, positive net and the asset domain", () => {
  const input = options()
  expect(() => quoteDesyndication({ ...input, config: undefined })).toThrow(
    "required"
  )
  input.config.desynd_fee_bps = 10000
  expect(() => quoteDesyndication(input)).toThrow("positive net")
  input.config.desynd_fee_bps = 10001
  expect(() => quoteDesyndication(input)).toThrow("integer range")
  input.config.desynd_fee_bps = 0
  input.config.desynd_fee_flat = input.request.quantity
  expect(() => quoteDesyndication(input)).toThrow("positive net")
  input.request.quantity = "0"
  expect(() => quoteDesyndication(input)).toThrow("positive")
  input.request.quantity = (1n << 62n).toString()
  expect(() => quoteDesyndication(input)).toThrow("integer range")
})
