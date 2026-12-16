import { arrayify, joinSignature } from "@ethersproject/bytes"
import { hashMessage } from "@ethersproject/hash"
import { SigningKey } from "@ethersproject/signing-key"

import type { GetTableRowsResponse } from "@wireio/sdk-core/api/v1/Types"
import { Checksum256 } from "@wireio/sdk-core/chain/Checksum"
import { KeyType } from "@wireio/sdk-core/chain/KeyType"
import { PublicKey } from "@wireio/sdk-core/chain/PublicKey"
import { contracts } from "@wireio/sdk-core"
import { SysioAuthexChainkind } from "@wireio/sdk-core/types/SysioContractTypes"

const { AuthexClient } = contracts.sysio.authex

const WIRE_CHAIN_ID = "01".repeat(32)
const EVM = SysioAuthexChainkind.CHAIN_KIND_EVM,
  COMPRESSED_PUBLIC_KEY =
    "PUB_EM_02b575daefdb5a3c1e3444ca791f091554e6736af32b19cf88f8575d0665a88502",
  UNCOMPRESSED_PUBLIC_KEY =
    "PUB_EM_04b575daefdb5a3c1e3444ca791f091554e6736af32b19cf88f8575d0665a8850219d9d0512711a75fdfa75e4b2b28a32339d0fb1fe8c253f9f4ca1ac866cdc054"

/** Creates a client backed by a programmable table reader. */
function clientFixture(rows: Array<Record<string, unknown>> = []) {
  const getTableRows = jest.fn<
      Promise<GetTableRowsResponse<string, Record<string, unknown>>>,
      []
    >(async () => ({ rows, more: false })),
    pushTransaction = jest.fn(async (_action: any) => ({
      transaction_id: "trx-id"
    })),
    client = new AuthexClient({
      client: {
        v1: {
          chain: {
            get_table_rows: getTableRows,
            get_info: async () => ({
              chain_id: Checksum256.from(WIRE_CHAIN_ID)
            })
          }
        },
        pushTransaction
      } as any
    })

  return { client, getTableRows, pushTransaction }
}

describe("AuthexClient", () => {
  test("checks the requested WIRE chain before prompting the external wallet", async () => {
    const { client } = clientFixture()
    const signer = {
      pubKey: PublicKey.from(COMPRESSED_PUBLIC_KEY),
      sign: jest.fn(async () => new Uint8Array())
    }
    await expect(
      client.createLink({
        account: "alice",
        chainKind: EVM,
        wireChainId: "02".repeat(32),
        signer
      })
    ).rejects.toThrow("Wire RPC identity does not match the selected network")
    expect(signer.sign).not.toHaveBeenCalled()
  })

  test("queries the deployed named KV index with a numeric Wire-name bound", async () => {
    const row = {
        key: 0,
        username: "wireno",
        chain_kind: "CHAIN_KIND_EVM",
        pub_key: UNCOMPRESSED_PUBLIC_KEY
      },
      { client, getTableRows } = clientFixture([row]),
      links = await client.getLinks("wireno")

    expect(links).toEqual([row])
    expect(getTableRows).toHaveBeenCalledWith({
      code: "sysio.authex",
      table: "links",
      scope: "sysio.authex",
      json: true,
      index_name: "byname",
      lower_bound: '{"byname":"16406237203375587328"}',
      limit: 100
    })
  })

  test("normalizes generated enum names when selecting one account link", async () => {
    const row = {
        key: 0,
        username: "wireno",
        chain_kind: "CHAIN_KIND_EVM",
        pub_key: UNCOMPRESSED_PUBLIC_KEY
      },
      { client } = clientFixture([row])

    await expect(client.getLink("wireno", EVM)).resolves.toEqual(row)
  })

  test("matches an uncompressed live EM row through the compressed bypubkey index", async () => {
    const row = {
        key: 0,
        username: "wireno",
        chain_kind: "CHAIN_KIND_EVM",
        pub_key: UNCOMPRESSED_PUBLIC_KEY
      },
      { client, getTableRows } = clientFixture([row]),
      link = await client.getLinkByPublicKey(COMPRESSED_PUBLIC_KEY)

    expect(link).toEqual(row)
    expect(getTableRows).toHaveBeenCalledWith({
      code: "sysio.authex",
      table: "links",
      scope: "sysio.authex",
      json: true,
      index_name: "bypubkey",
      lower_bound:
        '{"bypubkey":"5a5abc059055ee67077b7703dd3bec864f7d55f22aa780e1385d04f2c41b307e"}',
      limit: 5
    })
  })

  test("reads funding by address and rejects a neighboring wallet's row", async () => {
    const address = `0x${"12".repeat(20)}`
    const hash = Checksum256.hash(arrayify(address)).toString()
    const { client, getTableRows } = clientFixture([
      { account: "alice", address_hash: hash, pubkey_hash: "ab".repeat(32) }
    ])

    await expect(client.getEthereumFundingAccount(address)).resolves.toBe(
      "alice"
    )
    expect(getTableRows).toHaveBeenCalledWith({
      code: "sysio.authex",
      table: "funding",
      scope: "sysio.authex",
      json: true,
      index_name: "byaddress",
      lower_bound: JSON.stringify({ byaddress: hash }),
      limit: 1
    })
    await expect(
      client.getEthereumFundingAccount(`0x${"34".repeat(20)}`)
    ).resolves.toBeNull()
  })

  test("lists linked accounts by Ethereum address without recovering a wallet key", async () => {
    const address = `0x${"12".repeat(20)}`
    const addressHash = Checksum256.hash(arrayify(address)).toString()
    const publicKeyHash =
      "5a5abc059055ee67077b7703dd3bec864f7d55f22aa780e1385d04f2c41b307e"
    const primary = {
      key: 0,
      username: "bob",
      chain_kind: EVM,
      pub_key: COMPRESSED_PUBLIC_KEY
    }
    const second = { ...primary, key: 1, username: "alice" }
    const { client, getTableRows } = clientFixture()
    getTableRows
      .mockResolvedValueOnce({
        rows: [
          {
            account: "bob",
            address_hash: addressHash,
            pubkey_hash: publicKeyHash
          }
        ],
        more: false
      })
      .mockResolvedValueOnce({ rows: [primary, second], more: false })

    await expect(client.getLinksByEthereumAddress(address)).resolves.toEqual([
      primary,
      second
    ])
    expect(getTableRows).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        lower_bound: JSON.stringify({ bypubkey: publicKeyHash })
      })
    )
  })

  test("follows the KV cursor to list all links for a shared key", async () => {
    const first = {
      key: 0,
      username: "bob",
      chain_kind: EVM,
      pub_key: COMPRESSED_PUBLIC_KEY
    }
    const second = {
      ...first,
      key: 1,
      username: "alice",
      pub_key: UNCOMPRESSED_PUBLIC_KEY
    }
    const unrelated = {
      ...first,
      key: 2,
      pub_key: `PUB_EM_${new SigningKey(`0x${"01".repeat(32)}`).compressedPublicKey.slice(2)}`
    }
    const { client, getTableRows } = clientFixture()
    getTableRows
      .mockResolvedValueOnce({ rows: [first], more: true, next_key: "cursor" })
      .mockResolvedValueOnce({ rows: [second, unrelated], more: false })

    await expect(
      client.getLinksByPublicKey(COMPRESSED_PUBLIC_KEY)
    ).resolves.toEqual([first, second])
    expect(getTableRows).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ lower_bound: "cursor" })
    )
  })

  test("signs, builds, and pushes a create-link action", async () => {
    const signingKey = new SigningKey(`0x${"01".repeat(32)}`),
      publicKey = new PublicKey(
        KeyType.EM,
        arrayify(signingKey.compressedPublicKey)
      ),
      signer = {
        pubKey: publicKey,
        sign: jest.fn(async (payload: Uint8Array) =>
          arrayify(joinSignature(signingKey.signDigest(hashMessage(payload))))
        )
      },
      { client, pushTransaction } = clientFixture()

    const result = await client.pushCreateLink({
      account: "alice",
      chainKind: EVM,
      signer,
      nonce: 1_720_000_000_000
    })

    expect(result).toEqual({ transaction_id: "trx-id" })
    expect(pushTransaction).toHaveBeenCalledTimes(1)
    const action = pushTransaction.mock.calls[0][0]
    expect(action.account.toString()).toBe("sysio.authex")
    expect(action.name.toString()).toBe("createlink")
  })
})
