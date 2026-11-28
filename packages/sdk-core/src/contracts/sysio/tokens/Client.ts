import {
  SysioContractName,
  SysioTokensChainkind,
  SysioTokensTokenkind
} from "../../../types/SysioContractTypes.js"
import type * as SysioContracts from "../../../types/SysioContractTypes.js"
import { findTableRow, type ContractTableRows } from "../../Contract.js"
import { getSysioContract, type SysioContractClient } from "../Client.js"
import { SlugName, slugValue } from "../../../SlugName.js"

import {
  DEFAULT_TOKENS_CONTRACT,
  DEFAULT_TOKEN_QUERY_LIMIT
} from "./Constants.js"
import type {
  ChainTokenRecord,
  ListChainTokensOptions,
  ListTokenRegistryOptions,
  RegisteredAsset,
  TokenRecord,
  TokenRegistryClientOptions
} from "./Types.js"

function bigintValue(value: number | string): bigint {
  return BigInt(value.toString())
}

function enumValue<T extends Record<string, string | number>>(
  enumType: T,
  value: number | keyof T
): number {
  if (typeof value === "number") return value
  const mapped = enumType[value]
  if (mapped == null) {
    throw new Error(`Unknown token enum value: ${String(value)}`)
  }
  return Number(mapped)
}

/** Normalizes a generated `sysio.tokens::tokens` row. */
export function normalizeTokenRow(
  row: SysioContracts.SysioTokensTokenRowType
): TokenRecord {
  const codeValue = slugValue(row.code, "Token registry")

  return {
    code: SlugName.toString(codeValue),
    codeValue,
    kind: enumValue(SysioTokensTokenkind, row.kind) as SysioTokensTokenkind,
    symbol: row.symbol_name,
    description: row.description,
    precision: row.precision,
    addressKind: enumValue(
      SysioTokensChainkind,
      row.address.kind
    ) as SysioTokensChainkind,
    address: row.address.address,
    active: row.active,
    registeredAtMs: bigintValue(row.registered_at_ms),
    activatedAtMs: bigintValue(row.activated_at_ms),
    raw: row
  }
}

/** Normalizes a generated `sysio.tokens::chaintokens` row. */
export function normalizeChainTokenRow(
  row: SysioContracts.SysioTokensChainTokenRowType
): ChainTokenRecord {
  const chainCodeValue = slugValue(row.chain_code, "Token registry"),
    tokenCodeValue = slugValue(row.token_code, "Token registry")

  return {
    chainCode: SlugName.toString(chainCodeValue),
    chainCodeValue,
    tokenCode: SlugName.toString(tokenCodeValue),
    tokenCodeValue,
    contractAddress: row.contract_addr,
    isNative: row.is_native,
    active: row.active,
    registeredAtMs: bigintValue(row.registered_at_ms),
    activatedAtMs: bigintValue(row.activated_at_ms),
    raw: row
  }
}

/** UI-neutral client for the on-chain token and chain-token registry. */
export class TokenRegistryClient {
  /** Generic typed client for direct public action and table access. */
  readonly contractClient: SysioContractClient<SysioContractName.tokens>

  /** Creates a token registry client. */
  constructor(config: TokenRegistryClientOptions) {
    this.contractClient = getSysioContract(SysioContractName.tokens, {
      client: config.client,
      contract: config.contract || DEFAULT_TOKENS_CONTRACT
    })
  }

  /** Lists normalized canonical token metadata. */
  async listTokens(
    options: ListTokenRegistryOptions = {}
  ): Promise<TokenRecord[]> {
    return (await this.queryTokens(options)).rows
  }

  /** Lists normalized chain-token bindings with optional slug filters. */
  async listChainTokens(
    options: ListChainTokensOptions = {}
  ): Promise<ChainTokenRecord[]> {
    return (await this.queryChainTokens(options)).rows
  }

  /** Joins active token metadata to active chain deployments. */
  async listAssets(
    options: ListChainTokensOptions = {}
  ): Promise<RegisteredAsset[]> {
    return (await this.queryAssets(options)).rows
  }

  /**
   * Reads one registered asset, or null when either registry row is absent.
   * Throws `ContractTableRowDecodeError` when the asset is absent and a
   * registry read returned a row the node could not ABI-decode.
   */
  async getAsset(
    chainCode: string | number | bigint,
    tokenCode: string | number | bigint
  ): Promise<RegisteredAsset> {
    return findTableRow(
      await this.queryAssets({ chainCode, tokenCode, includeInactive: true })
    )
  }

  /** Reads normalized token metadata and the undecoded `tokens` rows. */
  private async queryTokens(
    options: ListTokenRegistryOptions
  ): Promise<ContractTableRows<TokenRecord>> {
    const result = await this.contractClient.tables.tokens.query({
      limit: Math.max(Math.floor(options.limit || DEFAULT_TOKEN_QUERY_LIMIT), 1)
    })

    return {
      rows: result.rows
        .map(normalizeTokenRow)
        .filter(record => options.includeInactive || record.active),
      raw_rows: result.raw_rows
    }
  }

  /** Reads filtered chain-token bindings and the undecoded `chaintokens` rows. */
  private async queryChainTokens(
    options: ListChainTokensOptions
  ): Promise<ContractTableRows<ChainTokenRecord>> {
    const result = await this.contractClient.tables.chaintokens.query({
        limit: Math.max(
          Math.floor(options.limit || DEFAULT_TOKEN_QUERY_LIMIT),
          1
        )
      }),
      chainCode =
        options.chainCode == null
          ? null
          : slugValue(options.chainCode, "Token registry"),
      tokenCode =
        options.tokenCode == null
          ? null
          : slugValue(options.tokenCode, "Token registry")

    return {
      rows: result.rows
        .map(normalizeChainTokenRow)
        .filter(
          record =>
            (options.includeInactive || record.active) &&
            (chainCode == null || record.chainCodeValue === chainCode) &&
            (tokenCode == null || record.tokenCodeValue === tokenCode)
        ),
      raw_rows: result.raw_rows
    }
  }

  /** Joins token metadata to chain deployments, keeping both reads' undecoded rows. */
  private async queryAssets(
    options: ListChainTokensOptions
  ): Promise<ContractTableRows<RegisteredAsset>> {
    const [tokens, chainTokens] = await Promise.all([
        this.queryTokens(options),
        this.queryChainTokens(options)
      ]),
      byCode = new Map(tokens.rows.map(token => [token.codeValue, token]))

    return {
      rows: chainTokens.rows.flatMap(chainToken => {
        const token = byCode.get(chainToken.tokenCodeValue)
        return token ? [{ token, chainToken }] : []
      }),
      raw_rows: [...tokens.raw_rows, ...chainTokens.raw_rows]
    }
  }
}
