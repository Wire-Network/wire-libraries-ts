import {
  SysioContractName,
  SysioCustAdmission,
  SysioCustChainKind,
  SysioCustTokenRiskTier
} from "../../../types/SysioContractTypes.js"
import type * as SysioContracts from "../../../types/SysioContractTypes.js"
import { getSysioContract, type SysioContractClient } from "../Client.js"
import { sysioEnumValue } from "../EnumValue.js"
import { SlugName, slugValue } from "../../../SlugName.js"

import { CUST_LABEL, DEFAULT_CUST_CONTRACT } from "./Constants.js"
import type {
  CustodyClientOptions,
  CustodyPair,
  CustodyPairCodes
} from "./Types.js"

function bigintValue(value: number | string): bigint {
  return BigInt(value.toString())
}

/**
 * Returns the packed `pair_key` the `sysio.cust` pair tables are keyed by.
 * Bounds carry the packed numbers; rows render the same slugs as spellings.
 */
export function custodyPairKey(
  codes: CustodyPairCodes
): SysioContracts.SysioCustPairKeyType {
  return {
    chain_code: slugValue(codes.chainCode, CUST_LABEL),
    token_code: slugValue(codes.tokenCode, CUST_LABEL)
  }
}

/** Returns the `pair_key` immediately after `key`, the exclusive upper bound of one pair. */
function nextCustodyPairKey(
  key: SysioContracts.SysioCustPairKeyType
): SysioContracts.SysioCustPairKeyType {
  return { ...key, token_code: String(bigintValue(key.token_code) + 1n) }
}

/** Normalizes a generated `sysio.cust::config` row into its tier, screening, limits and fees. */
export function normalizeCustodyConfigRow(
  row: SysioContracts.SysioCustConfigRowType
): CustodyPair {
  const policy = row.current

  return {
    chainCode: SlugName.toString(slugValue(row.pair.chain_code, CUST_LABEL)),
    tokenCode: SlugName.toString(slugValue(row.pair.token_code, CUST_LABEL)),
    chainKind: sysioEnumValue(
      SysioCustChainKind,
      row.chain_kind,
      CUST_LABEL
    ) as SysioCustChainKind,
    mint: row.mint,
    vault: row.vault,
    decimals: row.decimals,
    riskTier: sysioEnumValue(
      SysioCustTokenRiskTier,
      row.risk_tier,
      CUST_LABEL
    ) as SysioCustTokenRiskTier,
    screening: row.screening,
    revision: bigintValue(row.revision),
    pendingRevision: bigintValue(row.pending_revision),
    admission: sysioEnumValue(
      SysioCustAdmission,
      policy.mode,
      CUST_LABEL
    ) as SysioCustAdmission,
    limits: {
      minimumDeposit: bigintValue(policy.min_deposit),
      maximumDeposit: bigintValue(policy.max_deposit),
      positionCap: bigintValue(policy.position_cap),
      intakeBurst: bigintValue(policy.intake_burst),
      intakeRefill: bigintValue(policy.intake_refill),
      withdrawalBurst: bigintValue(policy.withdrawal_burst),
      withdrawalRefill: bigintValue(policy.withdrawal_refill),
      minimumWithdrawal: bigintValue(policy.min_withdrawal)
    },
    fees: {
      depositFeeBps: policy.deposit_fee_bps,
      withdrawalFeeBps: policy.withdrawal_fee_bps,
      withdrawalFlatFee: bigintValue(policy.withdrawal_flat_fee)
    },
    raw: row
  }
}

/** Read client for `sysio.cust` plain token custody pairs. */
export class CustodyClient {
  /** Generic typed client for direct public action and table access. */
  readonly contractClient: SysioContractClient<SysioContractName.cust>

  /** Creates a custody client. */
  constructor(config: CustodyClientOptions) {
    this.contractClient = getSysioContract(SysioContractName.cust, {
      client: config.client,
      contract: config.contract || DEFAULT_CUST_CONTRACT
    })
  }

  /**
   * Reads one custody pair's pinned tier, screening flag and applied policy,
   * or null when the pair has never been configured.
   */
  async getPair(codes: CustodyPairCodes): Promise<CustodyPair> {
    const key = custodyPairKey(codes),
      result = await this.contractClient.tables.config.query<string>({
        lower_bound: JSON.stringify(key),
        upper_bound: JSON.stringify(nextCustodyPairKey(key)),
        limit: 1
      }),
      row = result.rows.find(
        candidate =>
          slugValue(candidate.pair.chain_code, CUST_LABEL) === key.chain_code &&
          slugValue(candidate.pair.token_code, CUST_LABEL) === key.token_code
      )

    return row ? normalizeCustodyConfigRow(row) : null
  }
}
