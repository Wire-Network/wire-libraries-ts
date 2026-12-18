import { contracts, SlugName, SysioContracts } from "@wireio/sdk-core"

const { getSyndicationAllowance } = contracts.sysio.synd
const { SYNDICATION, DESYNDICATION } = SysioContracts.SysioSyndBucketDirection
/** Actual generated rows; the test clock is the observed depot block time. */
function options(): contracts.sysio.synd.SyndicationAllowanceOptions {
  return {
    config: {
      chain_code: "SOLANA",
      token_code: "LIQSOL",
      synd_fee_bps: 0,
      desynd_fee_bps: 5,
      synd_burst: "100",
      synd_refill: "3",
      desynd_burst: "40",
      desynd_refill: "2",
      window_sec: 60,
      bounty: 1,
      challenge_extra: 1,
      min_desyndicate: 1,
      desynd_fee_flat: 0,
      custody_shortfall_bps: 0
    },
    bucket: {
      chain_code: "SOLANA",
      token_code: "LIQSOL",
      direction: SYNDICATION,
      level: "10",
      last_refill: "2026-12-09T12:00:00"
    },
    direction: SYNDICATION,
    chainTime: "2026-12-09T12:00:10"
  }
}

test("projects elapsed seconds, clamps at burst and never mutates state", () => {
  const input = options(),
    before = JSON.stringify(input)
  expect(getSyndicationAllowance(input)).toEqual({
    available: 40n,
    burst: 100n,
    refill: 3n
  })
  expect(
    getSyndicationAllowance({ ...input, chainTime: "2026-12-09T12:01:00" })
      .available
  ).toBe(100n)
  expect(JSON.stringify(input)).toBe(before)
})
test("should match equivalent packed and display slugs in bucket rows", () => {
  const input = options()
  Object.assign(input.bucket, {
    chain_code: SlugName.from("SOLANA"),
    token_code: { value: SlugName.from("LIQSOL").toString() }
  })
  expect(getSyndicationAllowance(input).available).toBe(40n)
  Object.assign(input.bucket, { chain_code: { value: 0 } })
  expect(() => getSyndicationAllowance(input)).toThrow(/slug/)
})

test("uses the outbound gross budget and accepts generated enum names", () => {
  const input = options()
  input.direction = DESYNDICATION
  input.bucket!.direction = "DESYNDICATION"
  expect(getSyndicationAllowance(input)).toEqual({
    available: 30n,
    burst: 40n,
    refill: 2n
  })
})
test("only verified absence starts full; zero refill and zero burst stay zero", () => {
  const input = options()
  expect(getSyndicationAllowance({ ...input, bucket: null }).available).toBe(
    100n
  )
  expect(() =>
    getSyndicationAllowance({ ...input, bucket: undefined })
  ).toThrow(/required/)
  input.config.synd_refill = 0
  expect(getSyndicationAllowance(input).available).toBe(10n)
  input.config.synd_burst = 0
  expect(getSyndicationAllowance(input).available).toBe(0n)
})
test.each(["chain_code", "token_code", "direction"] as const)(
  "rejects a mismatched %s",
  field => {
    const input = options()
    Object.assign(input.bucket!, {
      [field]: field === "direction" ? DESYNDICATION : "OTHER"
    })
    expect(() => getSyndicationAllowance(input)).toThrow(/does not match/)
  }
)
test("preserves large integers and refuses unsafe numbers or incoherent times", () => {
  const input = options()
  input.config.synd_burst = "9007199254740993"
  input.bucket!.level = "9007199254740992"
  expect(getSyndicationAllowance(input).available).toBe(9007199254740993n)
  input.bucket!.level = Number.MAX_SAFE_INTEGER + 1
  expect(() => getSyndicationAllowance(input)).toThrow(/unsafe/)
  input.bucket!.level = 0
  expect(() =>
    getSyndicationAllowance({ ...input, chainTime: "2026-12-09T11:59:59" })
  ).toThrow(/newer/)
  expect(() =>
    getSyndicationAllowance({ ...input, chainTime: "bad date" })
  ).toThrow()
})
