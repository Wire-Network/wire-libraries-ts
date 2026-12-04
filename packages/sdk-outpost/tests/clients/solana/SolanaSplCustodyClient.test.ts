import { BN, BorshInstructionCoder, type Idl } from "@coral-xyz/anchor"
import {
  getAssociatedTokenAddressSync,
  TOKEN_PROGRAM_ID
} from "@solana/spl-token"
import { Keypair, PublicKey } from "@solana/web3.js"
import { contracts, SlugName, SysioContracts } from "@wireio/sdk-core"
import {
  hasDepositSplRiskTier,
  SolanaCustodyRiskTierVariant,
  SolanaSplCustodyClient,
  solanaCustodyRiskTierVariant
} from "@wireio/sdk-outpost/clients/solana/SolanaSplCustodyClient"

import { DepositSplProgramIdl } from "../../Fixtures.js"

/** The decoded `deposit_spl` arguments the assertions read. */
interface DecodedDepositSpl {
  expectedRevision: BN
  riskTier: Record<string, Record<string, never>>
  amount: BN
  maxFee: BN
}

const programId = new PublicKey(DepositSplProgramIdl.address),
  mint = Keypair.generate().publicKey,
  depositor = Keypair.generate().publicKey

/** The vault the program derives for the mint, which an applied pair pins. */
const vault = getAssociatedTokenAddressSync(
  mint,
  PublicKey.findProgramAddressSync(
    [Buffer.from("spl_custody_authority"), mint.toBuffer()],
    programId
  )[0],
  true,
  TOKEN_PROGRAM_ID
)

/** A pair policy in the JSON the node renders: small `u64` cells are numbers and `bool` cells 0 or 1. */
function policyRow(riskTier: string) {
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
    withdrawal_fee_bps: 10,
    withdrawal_flat_fee: 0,
    liqsol_per_token: 10000000,
    challenge_window_sec: 600,
    underwriting_timeout_sec: 3600,
    challenge_extra: 0,
    risk_tier: riskTier,
    screening: 1
  }
}

/** A `sysio.cust` config row in the JSON the node renders: `bytes` cells are lowercase hex. */
function configRow(
  riskTier: SysioContracts.SysioCustTokenRiskTier,
  overrides: Record<string, unknown> = {}
) {
  const tierName = SysioContracts.SysioCustTokenRiskTier[riskTier]

  return {
    pair: { chain_code: "SOLANA", token_code: "USDC" },
    chain_kind: "CHAIN_KIND_SVM",
    mint: mint.toBuffer().toString("hex"),
    vault: vault.toBuffer().toString("hex"),
    outpost: programId.toBase58(),
    decimals: 6,
    risk_tier: tierName,
    screening: 1,
    revision: 7,
    current: policyRow(tierName),
    pending_revision: 0,
    pending: policyRow(tierName),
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

/** The pair the depot client normalizes from one node row. */
function custodyPair(
  riskTier: SysioContracts.SysioCustTokenRiskTier,
  overrides: Record<string, unknown> = {}
): contracts.sysio.cust.CustodyPair {
  return contracts.sysio.cust.normalizeCustodyConfigRow(
    configRow(riskTier, overrides) as any
  )
}

function pairSeed(code: string): Buffer {
  const seed = Buffer.alloc(8)
  seed.writeBigUInt64LE(BigInt(SlugName.from(code)))
  return seed
}

describe("SolanaSplCustodyClient", () => {
  const client = new SolanaSplCustodyClient(DepositSplProgramIdl),
    issuerRisk =
      SysioContracts.SysioCustTokenRiskTier.TOKEN_RISK_TIER_ISSUER_RISK

  test("encodes the acknowledged tier between the revision and the amount", () => {
    const instruction = client.depositSpl({
        depositor,
        pair: custodyPair(issuerRisk),
        acknowledgedRiskTier: issuerRisk,
        amount: 2_500_000n,
        maxFee: 100n
      }),
      decoded = new BorshInstructionCoder(DepositSplProgramIdl).decode(
        instruction.data
      ),
      data = decoded.data as DecodedDepositSpl

    expect(instruction.programId.equals(programId)).toBe(true)
    expect(decoded.name).toBe("depositSpl")
    expect(data.expectedRevision.toString()).toBe("7")
    expect(data.riskTier).toEqual({ issuerRisk: {} })
    expect(data.amount.toString()).toBe("2500000")
    expect(data.maxFee.toString()).toBe("100")
  })

  test("orders accounts and flags them as the IDL declares", () => {
    const instruction = client.depositSpl({
        depositor,
        pair: custodyPair(
          SysioContracts.SysioCustTokenRiskTier.TOKEN_RISK_TIER_STRICT
        ),
        acknowledgedRiskTier:
          SysioContracts.SysioCustTokenRiskTier.TOKEN_RISK_TIER_STRICT,
        amount: 1n,
        maxFee: 0n
      }),
      expected = [
        [depositor, true, false],
        [
          PublicKey.findProgramAddressSync(
            [Buffer.from("outpost_global_state")],
            programId
          )[0],
          false,
          true
        ],
        [
          PublicKey.findProgramAddressSync(
            [Buffer.from("distribution_state")],
            programId
          )[0],
          false,
          false
        ],
        [
          PublicKey.findProgramAddressSync(
            [Buffer.from("outpost_config")],
            programId
          )[0],
          false,
          false
        ],
        [
          PublicKey.findProgramAddressSync(
            [Buffer.from("outbound_message_buffer")],
            programId
          )[0],
          false,
          true
        ],
        [mint, false, false],
        [
          PublicKey.findProgramAddressSync(
            [Buffer.from("spl_custody"), mint.toBuffer()],
            programId
          )[0],
          false,
          true
        ],
        [
          PublicKey.findProgramAddressSync(
            [
              Buffer.from("spl_custody_pair"),
              pairSeed("SOLANA"),
              pairSeed("USDC")
            ],
            programId
          )[0],
          false,
          true
        ],
        [vault, false, true],
        [
          getAssociatedTokenAddressSync(
            mint,
            depositor,
            false,
            TOKEN_PROGRAM_ID
          ),
          false,
          true
        ],
        [TOKEN_PROGRAM_ID, false, false]
      ] as const

    expect(
      instruction.keys.map(key => [
        key.pubkey.toBase58(),
        key.isSigner,
        key.isWritable
      ])
    ).toEqual(
      expected.map(([pubkey, signer, writable]) => [
        pubkey.toBase58(),
        signer,
        writable
      ])
    )
  })

  test("refuses an UNSPECIFIED tier", () => {
    expect(() =>
      solanaCustodyRiskTierVariant(
        SysioContracts.SysioCustTokenRiskTier.TOKEN_RISK_TIER_UNSPECIFIED
      )
    ).toThrow("A deposit must acknowledge a STRICT or ISSUER_RISK tier")
    expect(solanaCustodyRiskTierVariant(issuerRisk)).toBe(
      SolanaCustodyRiskTierVariant.issuerRisk
    )
  })

  test("refuses a tier other than the pair's pinned tier", () => {
    expect(() =>
      client.depositSpl({
        depositor,
        pair: custodyPair(issuerRisk),
        acknowledgedRiskTier:
          SysioContracts.SysioCustTokenRiskTier.TOKEN_RISK_TIER_STRICT,
        amount: 1n,
        maxFee: 0n
      })
    ).toThrow(
      "Acknowledged tier TOKEN_RISK_TIER_STRICT does not match the SOLANA/USDC pair's TOKEN_RISK_TIER_ISSUER_RISK"
    )
  })

  test("refuses amounts outside u64 and a zero deposit", () => {
    const deposit = (amount: bigint, maxFee: bigint) => () =>
      client.depositSpl({
        depositor,
        pair: custodyPair(issuerRisk),
        acknowledgedRiskTier: issuerRisk,
        amount,
        maxFee
      })

    expect(deposit(0n, 0n)).toThrow("amount must be between 1")
    expect(deposit(1n << 64n, 0n)).toThrow("amount must be between 1")
    expect(deposit(1n, -1n)).toThrow("maxFee must be between 0")
  })

  test("builds a deposit from the row the depot's node returns", async () => {
    const custody = new contracts.sysio.cust.CustodyClient({
        client: {
          v1: {
            chain: {
              get_table_rows: async () => ({
                rows: [configRow(issuerRisk)],
                more: false
              })
            }
          }
        } as any
      }),
      pair = await custody.getPair({ chainCode: "SOLANA", tokenCode: "USDC" }),
      instruction = client.depositSpl({
        depositor,
        pair,
        acknowledgedRiskTier: issuerRisk,
        amount: 1n,
        maxFee: 0n
      })

    expect(pair).toMatchObject({ screening: true, revision: 7n })
    expect(instruction.keys[5].pubkey.toBase58()).toBe(mint.toBase58())
    expect(instruction.keys[8].pubkey.toBase58()).toBe(vault.toBase58())
  })

  test.each([
    ["mint", mint.toBase58()],
    ["mint", "ab".repeat(31)],
    ["mint", "zz".repeat(32)],
    ["vault", ""]
  ])("refuses a %s cell of %p", (field, value) => {
    expect(() =>
      client.depositSpl({
        depositor,
        pair: custodyPair(issuerRisk, { [field]: value }),
        acknowledgedRiskTier: issuerRisk,
        amount: 1n,
        maxFee: 0n
      })
    ).toThrow(
      `The SOLANA/USDC pair's ${field} must be 32 bytes of hex, got "${value}"`
    )
  })

  test("refuses a pair pinned to another vault", () => {
    expect(() =>
      client.depositSpl({
        depositor,
        pair: custodyPair(issuerRisk, { vault: "5a".repeat(32) }),
        acknowledgedRiskTier: issuerRisk,
        amount: 1n,
        maxFee: 0n
      })
    ).toThrow(`is not program ${programId}'s vault ${vault}`)
  })

  test("refuses an IDL whose depositSpl has no riskTier", () => {
    const [instruction] = DepositSplProgramIdl.instructions,
      withoutTier = {
        ...DepositSplProgramIdl,
        instructions: [
          {
            ...instruction,
            args: instruction.args.filter(arg => arg.name !== "riskTier")
          }
        ]
      } as Idl

    expect(hasDepositSplRiskTier(DepositSplProgramIdl)).toBe(true)
    expect(hasDepositSplRiskTier(withoutTier)).toBe(false)
    expect(() => new SolanaSplCustodyClient(withoutTier)).toThrow(
      "The liqsol-core IDL has no depositSpl instruction with an acknowledged riskTier"
    )
  })
})
