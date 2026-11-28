import lodash from "lodash"

import type { APIClient } from "../api/Client.js"
import type { ABIDef } from "../chain/Abi.js"
import { Action } from "../chain/Action.js"
import type { Name, NameType } from "../chain/Name.js"
import { PermissionLevel, type PermissionLevelType } from "../chain/PermissionLevel.js"
import { ChainAPI } from "../api/v1/Chain.js"
import type {
  GetTableByScopeParams,
  GetTableRowsParams,
  GetTableRowsResponse,
  TableIndexType
} from "../api/v1/Types.js"

const { identity, stubTrue } = lodash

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
  /**
   * True when the table's ABI row type is a struct, so every row the node
   * ABI-decodes is a JSON object and a hex string row is one it could not
   * decode; reads return those rows in `raw_rows`. Absent or false, every row
   * reaches `deserialize`, as a table whose decoded rows can be strings needs.
   */
  structRows?: boolean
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

/** A row of a struct-row table that the node could not ABI-decode. */
export interface ContractTableRawRow {
  /** The hex string of the row's bytes, as the node returned it. */
  hex: string
  /**
   * The row's RAM payer, as in `ram_payers`; undefined when the read did not
   * set `show_payer`.
   */
  payer?: Name
}

/** The decoded rows and the undecoded rows of one or more typed table reads. */
export interface ContractTableRows<TRow> {
  /** Decoded rows. */
  rows: TRow[]
  /** Rows the node could not ABI-decode, in read order. */
  raw_rows: ContractTableRawRow[]
}

/**
 * One `get_table_rows` page read through a typed table reader. `rows` holds the
 * decoded rows and `ram_payers`, when the read set `show_payer`, their payers,
 * so `ram_payers[i]` belongs to `rows[i]`; each `raw_rows` entry carries its
 * own payer. `more` and `next_key` are the page's as returned.
 */
export interface ContractTableRowsResponse<Index, TRow>
  extends GetTableRowsResponse<Index, TRow>, ContractTableRows<TRow> {}

/**
 * Thrown when a table lookup matches no decoded row but read rows the node
 * could not ABI-decode, one of which may be the row it looked for.
 */
export class ContractTableRowDecodeError extends Error {
  /** The rows the node could not ABI-decode. */
  readonly rawRows: ContractTableRawRow[]

  /**
   * Creates a table row decode error.
   *
   * @param rawRows - The rows the node could not ABI-decode.
   */
  constructor(rawRows: ContractTableRawRow[]) {
    super(
      `No decoded table row matched, and the node could not ABI-decode ${rawRows.length} row(s) read`
    )
    this.name = "ContractTableRowDecodeError"
    this.rawRows = rawRows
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
 * Applies a table's JSON row decoder to one ABI-decoded `get_table_rows` page.
 * For a struct-row table, a hex string row is one the node could not
 * ABI-decode: it goes to `raw_rows` with its payer, and every other row
 * reaches `deserialize`, its payer staying aligned in `ram_payers`. For any
 * other table, every row reaches `deserialize`. The page's `more` and
 * `next_key` are kept as returned.
 *
 * @param page - One page as `get_table_rows` returned it for a `json: true` read.
 * @param deserialize - Decoder for one ABI-decoded JSON row.
 * @param structRows - True when the table's ABI row type is a struct.
 * @returns The page with its decoded rows and their payers in `rows` and
 *   `ram_payers`, and its undecoded rows in `raw_rows`.
 */
export function deserializeTableRows<Index, TWire, TRow>(
  page: GetTableRowsResponse<Index, TWire>,
  deserialize: ContractTableDeserializer<TRow, TWire>,
  structRows: boolean
): ContractTableRowsResponse<Index, TRow> {
  const { rows, ram_payers } = page,
    isRawRow = (row: TWire): row is TWire & string =>
      structRows && ChainAPI.isBinaryTableValue(row),
    isDecodedAt = (_value: unknown, index: number) => !isRawRow(rows[index])

  return {
    ...page,
    rows: rows.filter(isDecodedAt).map(row => deserialize(row)),
    ram_payers: ram_payers?.filter(isDecodedAt),
    raw_rows: rows.flatMap((row, index) =>
      isRawRow(row) ? [{ hex: row, payer: ram_payers?.[index] }] : []
    )
  }
}

/**
 * Finds the row a table lookup asks for. A lookup that matches no decoded row
 * but read rows the node could not ABI-decode cannot report the row absent,
 * since one of those rows may be it.
 *
 * @param read - The decoded and undecoded rows the lookup read.
 * @param predicate - Selects the row looked for; by default, the first row.
 * @returns The first decoded row matching `predicate`, as is even when falsy,
 *   or null when none matches and `read.raw_rows` is empty.
 * @throws ContractTableRowDecodeError when no decoded row matches and
 *   `read.raw_rows` is not empty.
 */
export function findTableRow<TRow>(
  read: ContractTableRows<TRow>,
  predicate: (row: TRow) => boolean = stubTrue
): TRow {
  const { rows, raw_rows } = read,
    index = rows.findIndex(row => predicate(row))

  if (index < 0 && raw_rows.length > 0) {
    throw new ContractTableRowDecodeError(raw_rows)
  }
  return index < 0 ? null : rows[index]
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
   * The descriptor's `deserialize`, when set, decodes each row the node
   * ABI-decoded. For a `structRows` table, a row the node returned as hex is
   * returned in `raw_rows` with its payer.
   */
  async rows<Index = TableIndexType | string>(
    options: ContractTableRowsOptions<Index> = {}
  ): Promise<ContractTableRowsResponse<Index, TRow>> {
    const page = (await this.contractClient.client.v1.chain.get_table_rows({
        code: this.contractClient.contract,
        table: this.descriptor.name,
        scope: this.contractClient.contract,
        ...options,
        json: true
      } as any)) as GetTableRowsResponse<Index, unknown>,
      { deserialize = identity, structRows = false } = this.descriptor

    return deserializeTableRows(page, deserialize, structRows)
  }

  /**
   * Reads the first decoded row from this table, as is even when it is falsy,
   * or null when the page holds no row. Throws `ContractTableRowDecodeError`
   * when the page holds only rows the node could not ABI-decode.
   */
  async first<Index = TableIndexType | string>(
    options: ContractTableRowsOptions<Index> = {}
  ): Promise<TRow | null> {
    return findTableRow(
      await this.rows({
        ...options,
        limit: options.limit || 1
      })
    )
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
