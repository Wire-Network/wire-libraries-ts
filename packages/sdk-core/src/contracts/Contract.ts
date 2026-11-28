import lodash from "lodash"

import { isString } from "@wireio/shared"

import type { APIClient } from "../api/Client.js"
import type { ABIDef } from "../chain/Abi.js"
import { Action } from "../chain/Action.js"
import type { NameType } from "../chain/Name.js"
import { PermissionLevel, type PermissionLevelType } from "../chain/PermissionLevel.js"
import type {
  GetTableByScopeParams,
  GetTableRowsParams,
  GetTableRowsResponse,
  TableIndexType
} from "../api/v1/Types.js"

const { identity } = lodash

/** Contract action names that can be built from a typed action map. */
export type ContractActionKey<TActions extends object> = Extract<
  keyof TActions,
  string
>

/** Contract table names that can be read from a typed table map. */
export type ContractTableKey<TTables extends object> = Extract<
  keyof TTables,
  string
>

/** Runtime serializer used to turn generated action interfaces into ABI data. */
export type ContractActionSerializer<TData> = (data: TData) => unknown

/** Permission level input accepted by generic contract action builders. */
export type ContractPermissionLevel = PermissionLevelType | string

/** Runtime metadata for one contract action. */
export interface ContractActionDescriptor<TData> {
  /** ABI action name. */
  name: NameType
  /** Optional runtime serializer for generated action data. */
  serialize: ContractActionSerializer<TData> | null
}

/**
 * Runtime decoder that turns one ABI-decoded JSON table row, typed `TWire` as
 * the node's JSON encodes it, into generated row data.
 */
export type ContractTableDeserializer<TRow, TWire = unknown> = (
  row: TWire
) => TRow

/** Runtime metadata for one contract table. */
export interface ContractTableDescriptor<TRow> {
  /** ABI table name. */
  name: NameType
  /** Type marker for generated table row data. */
  rowType: TRow | null
  /** Optional decoder applied to every ABI-decoded row, such as converting ABI `bool` fields. */
  deserialize?: ContractTableDeserializer<TRow>
}

/** Runtime metadata for a typed contract client. */
export interface ContractDescriptor<TActions extends object, TTables extends object> {
  /** Default account that hosts the contract. */
  account: NameType
  /** Action metadata keyed by friendly action name. */
  actions: {
    [K in ContractActionKey<TActions>]: ContractActionDescriptor<TActions[K]>
  }
  /** Table metadata keyed by friendly table name. */
  tables: {
    [K in ContractTableKey<TTables>]: ContractTableDescriptor<TTables[K]>
  }
}

/** Options for constructing a typed contract client. */
export interface ContractClientOptions<TActions extends object, TTables extends object> {
  /** Chain API client used for RPC reads. */
  client: APIClient
  /** Contract descriptor generated from, or aligned with, an ABI. */
  descriptor: ContractDescriptor<TActions, TTables>
  /** Optional account override for deployments that do not use the descriptor account. */
  contract?: NameType
}

/** Options for building one typed contract action. */
export interface ContractBuildActionOptions {
  /** Optional account override for this action only. */
  contract?: NameType
  /** Optional ABI used when action data has no runtime serializer. */
  abi?: ABIDef
}

/** Arguments accepted by `buildContractAction`. */
export interface BuildContractActionArgs<TData> extends ContractBuildActionOptions {
  /** Contract action metadata. */
  descriptor: ContractActionDescriptor<TData>
  /** Default contract account. */
  contract: NameType
  /** Permission levels authorizing the action. */
  authorization: ContractPermissionLevel[]
  /** Strongly typed action data. */
  data: TData
}

/** Table request fields a typed table reader sets itself, so its options omit them. */
export enum ContractTableBoundField {
  /** Contract account hosting the table. */
  code = "code",
  /** ABI table name. */
  table = "table",
  /** ABI decoding, which a typed table reader always requests. */
  json = "json"
}

/** Options for querying typed contract table rows. */
export type ContractTableRowsOptions<Index = TableIndexType | string> = Omit<
  GetTableRowsParams<Index>,
  `${ContractTableBoundField}`
>

/**
 * Thrown when a typed table read returns a page holding a row the node could
 * not ABI-decode with the deployed ABI and returned as the hex of its bytes.
 */
export class ContractTableRowDecodeError extends Error {
  /** The page as the node returned it: every row, `more`, `next_key` and `ram_payers`. */
  readonly page: GetTableRowsResponse<unknown, unknown>

  /**
   * Creates a table row decode error.
   *
   * @param page - The page as the node returned it.
   */
  constructor(page: GetTableRowsResponse<unknown, unknown>) {
    super(
      `The node could not ABI-decode ${page.rows.filter(isString).length} of ${page.rows.length} table row(s) and returned them as hex`
    )
    this.name = "ContractTableRowDecodeError"
    this.page = page
  }
}

/**
 * Thrown when an untyped caller passes `json` to a typed table read, which
 * always reads ABI-decoded rows.
 */
export class ContractTableJsonOptionError extends Error {
  /** Creates a table `json` option error. */
  constructor() {
    super(
      "Typed table reads take no json option; read hex rows with client.v1.chain.get_table_rows"
    )
    this.name = "ContractTableJsonOptionError"
  }
}

/** Options for querying typed contract table scopes. */
export type ContractTableScopesOptions = Omit<
  GetTableByScopeParams,
  `${ContractTableBoundField}`
>

/** Typed action builder methods derived from a contract action map. */
export type ContractActionMethods<TActions extends object> = {
  [K in ContractActionKey<TActions>]: (
    data: TActions[K],
    authorization: ContractPermissionLevel[],
    options?: ContractBuildActionOptions
  ) => Action
}

/** Typed table clients derived from a contract table map. */
export type ContractTableClients<TTables extends object> = {
  [K in ContractTableKey<TTables>]: ContractTableClient<TTables[K]>
}

/** Builds an ABI action from contract metadata and strongly typed data. */
export function buildContractAction<TData>(
  args: BuildContractActionArgs<TData>
): Action {
  const data = args.descriptor.serialize
    ? args.descriptor.serialize(args.data)
    : args.data

  return Action.from(
    {
      account: args.contract,
      name: args.descriptor.name,
      authorization: args.authorization.map(value =>
        PermissionLevel.from(value as PermissionLevelType | string)
      ),
      data
    },
    args.abi
  )
}

/**
 * Throws `ContractTableJsonOptionError` when typed table-read options carry
 * `json`, which only an untyped caller can pass.
 *
 * @param options - Options passed to a typed table read.
 */
export function assertNoTableJsonOption(options: object): void {
  if (Object.hasOwn(options, ContractTableBoundField.json)) {
    throw new ContractTableJsonOptionError()
  }
}

/**
 * Applies a table's JSON row decoder to every row of one `get_table_rows` page
 * read with `json: true`. Every typed table's ABI row type is a struct, so a
 * string row is one the node could not ABI-decode and returned as hex.
 *
 * @param page - One page as `get_table_rows` returned it for a `json: true` read.
 * @param deserialize - Decoder for one ABI-decoded JSON row.
 * @returns The page with its decoded rows; `more`, `next_key` and
 *   `ram_payers` as returned.
 * @throws ContractTableRowDecodeError carrying the page when a row is a string.
 */
export function deserializeTableRows<Index, TWire, TRow>(
  page: GetTableRowsResponse<Index, TWire>,
  deserialize: ContractTableDeserializer<TRow, TWire>
): GetTableRowsResponse<Index, TRow> {
  if (page.rows.some(isString)) {
    throw new ContractTableRowDecodeError(page)
  }
  return { ...page, rows: page.rows.map(row => deserialize(row)) }
}

/** Typed table reader for one contract table. */
export class ContractTableClient<TRow> {
  /** Table metadata. */
  readonly descriptor: ContractTableDescriptor<TRow>

  private readonly contractClient: ContractClient<any, any>

  /** Creates a typed table client. */
  constructor(
    contractClient: ContractClient<any, any>,
    descriptor: ContractTableDescriptor<TRow>
  ) {
    this.contractClient = contractClient
    this.descriptor = descriptor
  }

  /**
   * Reads ABI-decoded rows from this table, returning the generated row type.
   * The descriptor's `deserialize`, when set, decodes each row. Throws
   * `ContractTableRowDecodeError` when the page holds a row the node could not
   * ABI-decode, and `ContractTableJsonOptionError` when given `json`.
   */
  async rows<Index = TableIndexType | string>(
    options: ContractTableRowsOptions<Index> = {}
  ): Promise<GetTableRowsResponse<Index, TRow>> {
    assertNoTableJsonOption(options)
    const page = (await this.contractClient.client.v1.chain.get_table_rows({
        code: this.contractClient.contract,
        table: this.descriptor.name,
        scope: this.contractClient.contract,
        json: true,
        ...options
      } as any)) as GetTableRowsResponse<Index, unknown>,
      { deserialize = identity } = this.descriptor

    return deserializeTableRows(page, deserialize)
  }

  /**
   * Reads the first row from this table, as is even when it is falsy, or null
   * when the page holds no row.
   */
  async first<Index = TableIndexType | string>(
    options: ContractTableRowsOptions<Index> = {}
  ): Promise<TRow | null> {
    const result = await this.rows({
      ...options,
      limit: options.limit || 1
    })

    return result.rows.length > 0 ? result.rows[0] : null
  }

  /** Lists scopes that currently contain rows for this table. */
  async scopes(options: ContractTableScopesOptions = {}): Promise<string[]> {
    const result = await this.contractClient.client.v1.chain.get_table_by_scope({
      code: this.contractClient.contract,
      table: this.descriptor.name,
      ...options
    })

    return result.rows.map(row => row.scope.toString())
  }
}

/** Generic typed contract client backed by generated action and table maps. */
export class ContractClient<TActions extends object, TTables extends object> {
  /** Chain API client used for RPC reads. */
  readonly client: APIClient

  /** Contract account used by this client. */
  readonly contract: NameType

  /** Contract metadata. */
  readonly descriptor: ContractDescriptor<TActions, TTables>

  /** Typed action builder methods. */
  readonly actions: ContractActionMethods<TActions>

  /** Typed table readers. */
  readonly tables: ContractTableClients<TTables>

  /** Creates a typed contract client. */
  constructor(options: ContractClientOptions<TActions, TTables>) {
    this.client = options.client
    this.contract = options.contract || options.descriptor.account
    this.descriptor = options.descriptor
    this.actions = this.createActionMethods()
    this.tables = this.createTableClients()
  }

  /** Builds one action by descriptor key. */
  buildAction<K extends ContractActionKey<TActions>>(
    action: K,
    data: TActions[K],
    authorization: ContractPermissionLevel[],
    options: ContractBuildActionOptions = {}
  ): Action {
    return buildContractAction({
      ...options,
      contract: options.contract || this.contract,
      descriptor: this.descriptor.actions[action],
      authorization,
      data
    })
  }

  /** Returns a typed table reader by descriptor key. */
  table<K extends ContractTableKey<TTables>>(
    table: K
  ): ContractTableClient<TTables[K]> {
    return this.tables[table]
  }

  private createActionMethods(): ContractActionMethods<TActions> {
    const methods: Partial<ContractActionMethods<TActions>> = {},
      mutableMethods = methods as any

    Object.keys(this.descriptor.actions).forEach(action => {
      const key = action as ContractActionKey<TActions>
      mutableMethods[key] = (
        data: TActions[typeof key],
        authorization: ContractPermissionLevel[],
        options: ContractBuildActionOptions = {}
      ) => this.buildAction(key, data, authorization, options)
    })

    return methods as ContractActionMethods<TActions>
  }

  private createTableClients(): ContractTableClients<TTables> {
    const tables: Partial<ContractTableClients<TTables>> = {},
      mutableTables = tables as any

    Object.keys(this.descriptor.tables).forEach(table => {
      const key = table as ContractTableKey<TTables>
      mutableTables[key] = new ContractTableClient(
        this,
        this.descriptor.tables[key]
      )
    })

    return tables as ContractTableClients<TTables>
  }
}

/** Creates a typed contract client from a descriptor. */
export function createContractClient<
  TActions extends object,
  TTables extends object
>(options: ContractClientOptions<TActions, TTables>): ContractClient<TActions, TTables> {
  return new ContractClient(options)
}
