import { contracts, SlugName } from "@wireio/sdk-core"
import { SysioChainsChainkind } from "@wireio/sdk-core/types/SysioContractTypes"

const { ChainsClient } = contracts.sysio.chains

const CHAIN_ROWS = [
  {
    code: "ETHEREUM",
    kind: "CHAIN_KIND_EVM",
    external_chain_id: 31337,
    name: "Ethereum (anvil)",
    description: "Local EVM outpost",
    is_depot: false,
    active: true,
    registered_at_ms: "1784345978000",
    activated_at_ms: "1784345978000"
  },
  {
    code: "SOLANA",
    kind: SysioChainsChainkind.CHAIN_KIND_SVM,
    external_chain_id: 0,
    name: "Solana",
    description: "Local SVM outpost",
    is_depot: false,
    active: false,
    registered_at_ms: "1784345979000",
    activated_at_ms: "0"
  },
  {
    code: "WIRE",
    kind: "CHAIN_KIND_WIRE",
    external_chain_id: 0,
    name: "Wire",
    description: "Depot",
    is_depot: true,
    active: true,
    registered_at_ms: "1784345977000",
    activated_at_ms: "1784345977000"
  }
]

/** A registry page as the node returns it, possibly holding undecoded hex rows. */
interface RegistryPage {
  rows: unknown[]
  more: boolean
  next_key?: string
}

/** Creates a client that reads the given registry pages in order. */
function registryClient(...pages: RegistryPage[]) {
  const getTableRows = jest.fn(async (): Promise<RegistryPage> => pages.shift())

  return new ChainsClient({
    client: { v1: { chain: { get_table_rows: getTableRows } } } as any
  })
}

function clientFixture() {
  const getTableRows = jest.fn(async () => ({
      rows: CHAIN_ROWS,
      more: false,
      next_key: ""
    })),
    client = new ChainsClient({
      client: {
        v1: { chain: { get_table_rows: getTableRows } }
      } as any
    })

  return { client, getTableRows }
}

describe("ChainsClient", () => {
  test("normalizes active non-depot chains from generated rows", async () => {
    const { client, getTableRows } = clientFixture(),
      chains = await client.listChains({
        activeOnly: true,
        includeDepot: false
      })

    expect(chains).toHaveLength(1)
    expect(chains[0]).toMatchObject({
      code: "ETHEREUM",
      codeValue: SlugName.from("ETHEREUM"),
      kind: SysioChainsChainkind.CHAIN_KIND_EVM,
      externalChainId: 31337,
      active: true,
      isDepot: false,
      registeredAtMs: 1784345978000n
    })
    expect(getTableRows).toHaveBeenCalledWith({
      code: "sysio.chains",
      table: "chains",
      scope: "sysio.chains",
      json: true,
      limit: 500
    })
  })

  test("returns boolean lifecycle flags from node-encoded 0/1 rows", async () => {
    const getTableRows = jest.fn(async () => ({
        rows: CHAIN_ROWS.map(row => ({
          ...row,
          is_depot: Number(row.is_depot),
          active: Number(row.active)
        })),
        more: false
      })),
      client = new ChainsClient({
        client: { v1: { chain: { get_table_rows: getTableRows } } } as any
      }),
      chains = await client.listChains()

    expect(
      chains.map(chain => [chain.code, chain.isDepot, chain.active])
    ).toEqual([
      ["ETHEREUM", false, true],
      ["SOLANA", false, false],
      ["WIRE", true, true]
    ])
    expect(chains[2].raw.is_depot).toBe(true)
    await expect(
      client.listChains({ activeOnly: true, includeDepot: false })
    ).resolves.toEqual([expect.objectContaining({ code: "ETHEREUM" })])
  })

  test("filters by chain kind and reads one exact chain", async () => {
    const { client } = clientFixture()

    await expect(
      client.listChains({ kind: SysioChainsChainkind.CHAIN_KIND_SVM })
    ).resolves.toEqual([
      expect.objectContaining({ code: "SOLANA", active: false })
    ])
    await expect(client.getChain("WIRE")).resolves.toEqual(
      expect.objectContaining({ code: "WIRE", isDepot: true })
    )
    await expect(client.getChain("MISSING")).resolves.toBeNull()
  })

  test("reports an undecodable registry row instead of an absent chain", async () => {
    await expect(
      registryClient({ rows: ["0a1b"], more: false }).getChain("WIRE")
    ).rejects.toThrow(contracts.ContractTableRowDecodeError)
    await expect(
      registryClient(
        { rows: [""], more: true, next_key: "ETHEREUM" },
        { rows: [CHAIN_ROWS[0]], more: false }
      ).getChain("WIRE")
    ).rejects.toThrow(contracts.ContractTableRowDecodeError)
    await expect(
      registryClient({ rows: [CHAIN_ROWS[0], "0a1b"], more: false }).getChain(
        "ETHEREUM"
      )
    ).resolves.toEqual(expect.objectContaining({ code: "ETHEREUM" }))
    await expect(
      registryClient({ rows: [], more: false }).getChain("WIRE")
    ).resolves.toBeNull()
  })

  test("exposes chain tables through the root sysio proxy", async () => {
    const { client } = clientFixture(),
      proxy = contracts.sysio.createClient({
        client: client.client
      }),
      result = await proxy.chains.tables.chains.rows()

    expect(proxy.chains.account.toString()).toBe("sysio.chains")
    expect(result.rows).toEqual(CHAIN_ROWS)
  })

  test("creates actions with the client contract override", () => {
    const { client } = clientFixture(),
      custom = new ChainsClient({
        client: client.client,
        contract: "chain.admin"
      }),
      register = custom.createRegisterChainAction({
        registration: {
          kind: SysioChainsChainkind.CHAIN_KIND_EVM,
          code: "MONAD",
          externalChainId: 143,
          name: "Monad",
          description: "Monad EVM outpost"
        },
        authorization: ["chain.admin@active"]
      }),
      activate = custom.createActivateChainAction({
        code: "MONAD",
        authorization: ["chain.admin@active"]
      })

    expect(register.account.toString()).toBe("chain.admin")
    expect(activate.account.toString()).toBe("chain.admin")
  })
})

describe("chain registry pagination completeness", () => {
  test.each(["missing", "repeated", "cycle"])(
    "rejects %s continuation",
    async scenario => {
      const { client, getTableRows } = clientFixture()
      const cursors =
        scenario === "missing"
          ? [""]
          : scenario === "cycle"
            ? ["a", "b", "a"]
            : ["a", "a"]
      cursors.forEach(next_key =>
        getTableRows.mockResolvedValueOnce({ rows: [], more: true, next_key })
      )
      await expect(client.listChains()).rejects.toThrow(
        scenario === "missing" ? "cursor is missing" : "cursor did not advance"
      )
      expect(getTableRows).toHaveBeenCalledTimes(cursors.length)
    }
  )

  test("returns the caller's requested limit without requiring another page", async () => {
    const { client, getTableRows } = clientFixture()
    getTableRows.mockResolvedValueOnce({
      rows: CHAIN_ROWS,
      more: true,
      next_key: ""
    })
    expect(await client.listChains({ limit: 1 })).toHaveLength(1)
    expect(getTableRows).toHaveBeenCalledTimes(1)
  })
})
