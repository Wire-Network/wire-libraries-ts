import { APIClient } from "../../../api/Client.js"
import { ethers } from "../../../EthersCompat.js"
import type { TransactionExtraOptions } from "../../../api/Types.js"
import type { Action } from "../../../chain/Action.js"
import { Bytes } from "../../../chain/Bytes.js"
import { Checksum256 } from "../../../chain/Checksum.js"
import { KeyType } from "../../../chain/KeyType.js"
import { Name, type NameType } from "../../../chain/Name.js"
import { PublicKey, type PublicKeyType } from "../../../chain/PublicKey.js"
import {
  SysioAuthexChainkind,
  SysioContractName
} from "../../../types/SysioContractTypes.js"
import type { ContractTableRowsOptions } from "../../Contract.js"
import { getSysioContract, type SysioContractClient } from "../Client.js"

import { buildCreateLinkAction } from "./Actions.js"
import {
  AUTHEX_FUNDING_BY_ADDRESS_INDEX,
  AUTHEX_LINKS_BY_NAME_INDEX,
  AUTHEX_LINKS_BY_PUBLIC_KEY_INDEX,
  DEFAULT_AUTHEX_CONTRACT
} from "./Constants.js"
import { signCreateLink } from "./Signing.js"
import type {
  AuthexClientOptions,
  BuildCreateLinkActionOptions,
  CreateLinkActionResult,
  CreateLinkWithSignerOptions,
  ListLinksOptions,
  PushCreateLinkOptions
} from "./Types.js"
import type * as SysioContracts from "../../../types/SysioContractTypes.js"

function accountString(value: NameType): string {
  return Name.from(value).toString()
}

/** Canonicalizes EM keys to the compressed form used by the live bypubkey index. */
export function canonicalExternalPublicKey(value: PublicKeyType): PublicKey {
  const key = PublicKey.from(value)
  if (key.type !== KeyType.EM) return key

  return new PublicKey(
    KeyType.EM,
    ethers.utils.arrayify(
      ethers.utils.computePublicKey(ethers.utils.hexlify(key.data.array), true)
    )
  )
}

/** Creates the deployed AuthEx bypubkey checksum for an external key. */
function publicKeyHash(value: PublicKeyType): Checksum256 {
  const key = canonicalExternalPublicKey(value)
  return Checksum256.hash(Bytes.from(key.toString(), "utf8"))
}

/** Encodes a wire-sysio KV secondary-index bound. */
function jsonIndexBound(indexName: string, value: string): string {
  return JSON.stringify({ [indexName]: value })
}

/** Compares external keys while tolerating compressed/uncompressed EM rendering. */
function externalPublicKeysEqual(
  left: PublicKeyType,
  right: PublicKeyType
): boolean {
  return canonicalExternalPublicKey(left).equals(
    canonicalExternalPublicKey(right)
  )
}

/** Normalizes a generated AuthEx enum name or number to its numeric value. */
function authExChainKindValue(
  value: SysioContracts.SysioAuthexLinksSType["chain_kind"]
): SysioContracts.SysioAuthexChainkind {
  return typeof value === "number" ? value : SysioAuthexChainkind[value]
}

/** UI-neutral client for reading and building `sysio.authex` link actions. */
export class AuthexClient {
  /** Chain API client used for RPC calls. */
  readonly client: APIClient

  /** AuthEx contract account. */
  readonly contract: NameType

  /** Generic typed contract client for direct action/table access. */
  readonly contractClient: SysioContractClient<SysioContractName.authex>

  /** Creates an AuthEx client. */
  constructor(config: AuthexClientOptions) {
    this.client = config.client
    this.contract = config.contract || DEFAULT_AUTHEX_CONTRACT
    this.contractClient = getSysioContract(SysioContractName.authex, {
      client: config.client,
      contract: this.contract
    })
  }

  /** Builds an unsigned `sysio.authex::createlink` action from a completed proof. */
  buildCreateLinkAction(options: BuildCreateLinkActionOptions): Action {
    return buildCreateLinkAction({
      contract: this.contract,
      ...options
    })
  }

  /** Signs the external-wallet proof and builds an unsigned Wire create-link action. */
  async createLink(
    options: CreateLinkWithSignerOptions
  ): Promise<CreateLinkActionResult> {
    const { chain_id: wireChainId } = await this.client.v1.chain.get_info()
    if (
      options.wireChainId !== undefined &&
      !wireChainId.equals(options.wireChainId)
    ) {
      throw new Error("Wire RPC identity does not match the selected network.")
    }

    const proof = await signCreateLink({ ...options, wireChainId }),
      action = this.buildCreateLinkAction({
        account: proof.account,
        chainKind: proof.chainKind,
        signature: proof.signature,
        publicKey: proof.publicKey,
        nonce: proof.nonce,
        permission: options.permission,
        contract: options.contract || this.contract
      })

    return { proof, action }
  }

  /** Signs the external-wallet proof, builds the action, and pushes it with this client's signer. */
  async pushCreateLink(
    options: PushCreateLinkOptions,
    pushOptions: TransactionExtraOptions = options.pushOptions || {}
  ): Promise<Awaited<ReturnType<APIClient["pushTransaction"]>>> {
    const result = await this.createLink(options)
    return this.client.pushTransaction(result.action, pushOptions)
  }

  /** Lists AuthEx link rows. */
  async listLinks(
    options: ContractTableRowsOptions = {}
  ): Promise<SysioContracts.SysioAuthexLinksSType[]> {
    const result = await this.contractClient.tables.links.query({
      limit: 100,
      ...options
    })

    return result.rows
  }

  /** Reads all links for one Wire account using the `byname` secondary index. */
  async getLinks(
    account: NameType,
    options: ListLinksOptions = {}
  ): Promise<SysioContracts.SysioAuthexLinksSType[]> {
    const name = accountString(account),
      nameValue = Name.from(account).value.toString(),
      result = await this.contractClient.tables.links.query<string>({
        index_name: AUTHEX_LINKS_BY_NAME_INDEX,
        lower_bound: jsonIndexBound(AUTHEX_LINKS_BY_NAME_INDEX, nameValue),
        limit: options.limit || 100
      })

    return result.rows.filter(row => accountString(row.username) === name)
  }

  /** Reads the link for one Wire account and chain kind, when present. */
  async getLink(
    account: NameType,
    chainKind: SysioContracts.SysioAuthexChainkind
  ): Promise<SysioContracts.SysioAuthexLinksSType> {
    const links = await this.getLinks(account)
    return (
      links.find(row => authExChainKindValue(row.chain_kind) === chainKind) ||
      null
    )
  }

  /** Reads the permanent funding account for an Ethereum address. */
  async getEthereumFundingAccount(address: string): Promise<string> {
    return (await this.getEthereumFundingRow(address))?.account ?? null
  }

  /**
   * Lists linked accounts using the key hash in the address's funding row.
   * An absent funding row yields an empty array even if a link exists, for
   * example when a trusted link was recorded before its account existed or
   * when the link predated funding rows on the connected chain.
   */
  async getLinksByEthereumAddress(
    address: string
  ): Promise<SysioContracts.SysioAuthexLinksSType[]> {
    const funding = await this.getEthereumFundingRow(address)
    return funding
      ? this.getLinksByKeyHash(Checksum256.from(funding.pubkey_hash))
      : []
  }

  /** Reads every WIRE account linked to an external public key. */
  async getLinksByPublicKey(
    publicKey: PublicKeyType
  ): Promise<SysioContracts.SysioAuthexLinksSType[]> {
    return this.getLinksByKeyHash(publicKeyHash(publicKey))
  }

  private async getEthereumFundingRow(address: string) {
    const addressBytes = ethers.utils.arrayify(address)
    if (addressBytes.length !== 20) {
      throw new Error("Expected a 20-byte Ethereum address.")
    }

    const hash = Checksum256.hash(addressBytes)
    const row = await this.contractClient.tables.funding.first<string>({
      index_name: AUTHEX_FUNDING_BY_ADDRESS_INDEX,
      lower_bound: jsonIndexBound(
        AUTHEX_FUNDING_BY_ADDRESS_INDEX,
        hash.toString()
      )
    })
    return row && hash.equals(row.address_hash) ? row : null
  }

  private async getLinksByKeyHash(
    hash: Checksum256
  ): Promise<SysioContracts.SysioAuthexLinksSType[]> {
    const rows: SysioContracts.SysioAuthexLinksSType[] = []
    let lowerBound = jsonIndexBound(
      AUTHEX_LINKS_BY_PUBLIC_KEY_INDEX,
      hash.toString()
    )

    for (;;) {
      const page = await this.contractClient.tables.links.query<string>({
        index_name: AUTHEX_LINKS_BY_PUBLIC_KEY_INDEX,
        lower_bound: lowerBound,
        limit: 100
      })
      for (const row of page.rows) {
        if (!hash.equals(publicKeyHash(row.pub_key))) return rows
        rows.push(row)
      }
      if (!page.more) return rows
      if (!page.next_key || page.next_key === lowerBound) {
        throw new Error("AuthEx link query returned an invalid continuation.")
      }
      lowerBound = page.next_key
    }
  }

  /** Reads the first matching link. Use the funding query for wallet-addressed credits. */
  async getLinkByPublicKey(
    publicKey: PublicKeyType
  ): Promise<SysioContracts.SysioAuthexLinksSType> {
    const key = PublicKey.from(publicKey),
      hash = publicKeyHash(key),
      result = await this.contractClient.tables.links.query<string>({
        index_name: AUTHEX_LINKS_BY_PUBLIC_KEY_INDEX,
        lower_bound: jsonIndexBound(
          AUTHEX_LINKS_BY_PUBLIC_KEY_INDEX,
          hash.toString()
        ),
        limit: 5
      })

    return (
      result.rows.find(row => externalPublicKeysEqual(row.pub_key, key)) || null
    )
  }
}
