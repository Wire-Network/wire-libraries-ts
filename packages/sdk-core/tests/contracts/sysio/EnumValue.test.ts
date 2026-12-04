import { contracts } from "@wireio/sdk-core"
import { SysioCustTokenRiskTier } from "@wireio/sdk-core/types/SysioContractTypes"

const { sysioEnumValue } = contracts.sysio

describe("sysioEnumValue", () => {
  test("passes a numeric member through and resolves a member name", () => {
    expect(
      sysioEnumValue(
        SysioCustTokenRiskTier,
        SysioCustTokenRiskTier.TOKEN_RISK_TIER_STRICT,
        "tier"
      )
    ).toBe(SysioCustTokenRiskTier.TOKEN_RISK_TIER_STRICT)
    expect(
      sysioEnumValue(
        SysioCustTokenRiskTier,
        "TOKEN_RISK_TIER_ISSUER_RISK",
        "tier"
      )
    ).toBe(SysioCustTokenRiskTier.TOKEN_RISK_TIER_ISSUER_RISK)
  })

  test("names the label in an unknown-member failure", () => {
    expect(() =>
      sysioEnumValue(SysioCustTokenRiskTier, "UNKNOWN" as any, "tier")
    ).toThrow("Unknown tier enum value: UNKNOWN")
  })

  test.each([99, -1, 1.5, "1"])("rejects the non-member %p", value => {
    expect(() =>
      sysioEnumValue(SysioCustTokenRiskTier, value as any, "tier")
    ).toThrow(`Unknown tier enum value: ${value}`)
  })
})
