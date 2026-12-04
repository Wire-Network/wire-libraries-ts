import { contracts, SlugName } from "@wireio/sdk-core"
import {
  SysioCustAdmission,
  SysioCustChainKind,
  SysioCustTokenRiskTier
} from "@wireio/sdk-core/types/SysioContractTypes"

const { CustodyClient, custodyPairKey, normalizeCustodyConfigRow } =
  contracts.sysio.cust

interface TableQuery {
  table: string
  lower_bound: string
  upper_bound: string
}

/** A mint and a vault as the node renders 32 ABI `bytes`: lowercase hex. */
const MintHex =
    "c6fa7af3bedbad3a3d65f36aabc97431b1bbe4c2d2f6e0e47ca60203452f5d61",
  VaultHex = "5a".repeat(32)

/**
 * A policy as the node renders it: `u64` cells above 32 bits are quoted and
 * smaller ones are numbers, and `bool` cells are 0 or 1.
 */
function policy(overrides: Record<string, unknown> = {}) {
  return {
    mode: "TOKEN_ADMISSION_ENABLED",
    min_deposit: 100000000,
    max_deposit: "10000000000",
    position_cap: "100000000000",
    intake_burst: "1000000000000",
    intake_refill: 11574074,
    withdrawal_burst: "1000000000000",
    withdrawal_refill: 11574074,
    min_withdrawal: 1000000,
    deposit_fee_bps: 10,
    withdrawal_fee_bps: 20,
    withdrawal_flat_fee: 5,
    liqsol_per_token: 1000,
    challenge_window_sec: 600,
    underwriting_timeout_sec: 3600,
    challenge_extra: 0,
    risk_tier: "TOKEN_RISK_TIER_ISSUER_RISK",
    screening: 1,
    ...overrides
  }
}

function configRow(overrides: Record<string, unknown> = {}) {
  return {
    pair: { chain_code: "SOLANA", token_code: "USDC" },
    chain_kind: "CHAIN_KIND_SVM",
    mint: MintHex,
    vault: VaultHex,
    outpost: "5nBtmutQLrRKBUxNfHJPDjiW5u8id6QM9Hhjg1D1g1XH",
    decimals: 6,
    risk_tier: "TOKEN_RISK_TIER_ISSUER_RISK",
    screening: 1,
    revision: 3,
    current: policy(),
    pending_revision: 0,
    pending: policy(),
    pending_digest: "00".repeat(32),
    clear_incident_sequence: 0,
    minimum_deposit: 0,
    minimum_withdrawal: 0,
    receipt_limit: 100,
    audit_seconds: 60,
    last_status: "TOKEN_CONFIG_STATUS_APPLIED",
    last_refusal: "TOKEN_CONFIG_REFUSAL_NONE",
    ...overrides
  }
}

function fixture(rows: unknown[]) {
  const getTableRows = jest.fn(async (_query: TableQuery) => ({
      rows,
      more: false
    })),
    client = new CustodyClient({
      client: { v1: { chain: { get_table_rows: getTableRows } } } as any
    })

  return { client, getTableRows }
}

describe("CustodyClient", () => {
  test("normalizes the pinned tier, screening, limits and fees", async () => {
    const { client } = fixture([configRow()])

    await expect(
      client.getPair({ chainCode: "SOLANA", tokenCode: "USDC" })
    ).resolves.toEqual(
      expect.objectContaining({
        chainCode: "SOLANA",
        tokenCode: "USDC",
        chainKind: SysioCustChainKind.CHAIN_KIND_SVM,
        mint: MintHex,
        vault: VaultHex,
        decimals: 6,
        riskTier: SysioCustTokenRiskTier.TOKEN_RISK_TIER_ISSUER_RISK,
        screening: true,
        revision: 3n,
        admission: SysioCustAdmission.TOKEN_ADMISSION_ENABLED,
        limits: {
          minimumDeposit: 100_000_000n,
          maximumDeposit: 10_000_000_000n,
          positionCap: 100_000_000_000n,
          intakeBurst: 1_000_000_000_000n,
          intakeRefill: 11_574_074n,
          withdrawalBurst: 1_000_000_000_000n,
          withdrawalRefill: 11_574_074n,
          minimumWithdrawal: 1_000_000n
        },
        fees: { depositFeeBps: 10, withdrawalFeeBps: 20, withdrawalFlatFee: 5n }
      })
    )
  })

  test("accepts numeric enum cells and a strict, unscreened pair", () => {
    expect(
      normalizeCustodyConfigRow(
        configRow({
          risk_tier: SysioCustTokenRiskTier.TOKEN_RISK_TIER_STRICT,
          screening: false
        }) as any
      )
    ).toMatchObject({
      riskTier: SysioCustTokenRiskTier.TOKEN_RISK_TIER_STRICT,
      screening: false
    })
  })

  test("reports an Ethereum pair's chain kind and 20-byte token", () => {
    const mint = "a0b86991c6218b36c1d19d4a2e9eb0ce3606eb48"

    expect(
      normalizeCustodyConfigRow(
        configRow({ chain_kind: "CHAIN_KIND_EVM", mint }) as any
      )
    ).toMatchObject({ chainKind: SysioCustChainKind.CHAIN_KIND_EVM, mint })
  })

  test("rejects an unknown chain kind", () => {
    expect(() =>
      normalizeCustodyConfigRow(configRow({ chain_kind: "NOT_A_KIND" }) as any)
    ).toThrow("Unknown Custody pair enum value: NOT_A_KIND")
  })

  test("rejects an unknown tier name", () => {
    expect(() =>
      normalizeCustodyConfigRow(configRow({ risk_tier: "NOT_A_TIER" }) as any)
    ).toThrow("Unknown Custody pair enum value: NOT_A_TIER")
  })

  test("reads one pair through the config table's pair_key bounds", async () => {
    const { client, getTableRows } = fixture([configRow()])

    await expect(
      client.getPair({ chainCode: "SOLANA", tokenCode: "USDC" })
    ).resolves.toMatchObject({ tokenCode: "USDC", screening: true })

    const key = custodyPairKey({ chainCode: "SOLANA", tokenCode: "USDC" }),
      query = getTableRows.mock.calls[0][0]
    expect(query).toMatchObject({
      code: "sysio.cust",
      table: "config",
      lower_bound: JSON.stringify(key)
    })
    expect(key).toEqual({
      chain_code: SlugName.from("SOLANA"),
      token_code: SlugName.from("USDC")
    })
    expect(JSON.parse(query.upper_bound)).toEqual({
      chain_code: key.chain_code,
      token_code: String(BigInt(key.token_code) + 1n)
    })
  })

  test("returns null when the pair is absent", async () => {
    const { client } = fixture([
      configRow({
        pair: { chain_code: "SOLANA", token_code: "SPLLOCK" }
      })
    ])

    await expect(
      client.getPair({ chainCode: "SOLANA", tokenCode: "USDC" })
    ).resolves.toBeNull()
  })
})
