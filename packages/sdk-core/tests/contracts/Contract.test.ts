import lodash from "lodash"

import { API, contracts, Name, SysioContracts } from "@wireio/sdk-core"

const { identity } = lodash

interface ProposalContractActions {
  approve: SysioContracts.SysioMsigApproveAction
}

interface ProposalContractTables {
  proposal: SysioContracts.SysioMsigProposalType
}

interface FlagContractTables {
  flag: boolean
}

interface WordContractTables {
  word: string
}

/** Minimal fixture for the standalone descriptor-backed contract client. */
const ProposalContractDescriptor: contracts.ContractDescriptor<
  ProposalContractActions,
  ProposalContractTables
> = {
  account: "sysio.msig",
  actions: {
    approve: {
      name: "approve",
      serialize: data => contracts.sysio.msig.MsigApprove.from(data)
    }
  },
  tables: {
    proposal: {
      name: "proposal",
      rowType: null,
      structRows: true
    }
  }
}

/** A table whose ABI row type is a string, so a decoded row can look like hex. */
function wordContractDescriptor(
  deserialize?: contracts.ContractTableDeserializer<string>
): contracts.ContractDescriptor<ProposalContractActions, WordContractTables> {
  return {
    account: "sysio.msig",
    actions: ProposalContractDescriptor.actions,
    tables: { word: { name: "word", rowType: null, deserialize } }
  }
}

/** Creates the API surface used by the generic contract client. */
function mockApi(rows: unknown[] = []) {
  return {
    v1: {
      chain: {
        get_table_rows: jest.fn(async () => ({ rows, more: false })),
        get_table_by_scope: jest.fn(async () => ({
          rows: [{ scope: "alice" }],
          more: ""
        }))
      }
    }
  } as any
}

describe("generic contract client", () => {
  test("builds encoded actions from a typed descriptor", () => {
    const client = contracts.createContractClient({
        client: mockApi(),
        descriptor: ProposalContractDescriptor
      }),
      action = client.actions.approve(
        {
          proposer: "alice",
          proposal_name: "upgrade1",
          level: { actor: "bob", permission: "active" },
          proposal_hash: null
        },
        ["bob@active"]
      ),
      decoded = action.decodeData(contracts.sysio.msig.MsigApprove)

    expect(action.account.toString()).toBe("sysio.msig")
    expect(action.name.toString()).toBe("approve")
    expect(action.authorization.map(String)).toEqual(["bob@active"])
    expect(decoded.proposer.toString()).toBe("alice")
    expect(decoded.proposal_name.toString()).toBe("upgrade1")
  })

  test("reads typed rows and the first matching row", async () => {
    const row: SysioContracts.SysioMsigProposalType = {
        proposal_name: "upgrade1",
        packed_transaction: "",
        earliest_exec_time: null,
        chunk_count: null,
        total_size: null,
        trx_hash: null
      },
      api = mockApi([row]),
      client = contracts.createContractClient({
        client: api,
        descriptor: ProposalContractDescriptor
      }),
      result = await client.tables.proposal.rows({
        scope: "alice",
        limit: 5
      }),
      first = await client.tables.proposal.first({ scope: "alice" })

    expect(result.rows).toEqual([row])
    expect(first).toEqual(row)
    expect(api.v1.chain.get_table_rows).toHaveBeenCalledWith({
      code: "sysio.msig",
      table: "proposal",
      scope: "alice",
      json: true,
      limit: 5
    })
  })

  test("lists table scopes", async () => {
    const api = mockApi(),
      client = contracts.createContractClient({
        client: api,
        descriptor: ProposalContractDescriptor
      })

    await expect(client.table("proposal").scopes()).resolves.toEqual(["alice"])
    expect(api.v1.chain.get_table_by_scope).toHaveBeenCalledWith({
      code: "sysio.msig",
      table: "proposal"
    })
  })

  test("decodes JSON rows with the table descriptor's deserializer", async () => {
    const deserialize = jest.fn((row: unknown) => ({
        ...(row as SysioContracts.SysioMsigProposalType),
        proposal_name: "decoded"
      })),
      descriptor: contracts.ContractDescriptor<
        ProposalContractActions,
        ProposalContractTables
      > = {
        ...ProposalContractDescriptor,
        tables: { proposal: { name: "proposal", rowType: null, deserialize } }
      },
      client = contracts.createContractClient({
        client: mockApi([{ proposal_name: "upgrade1" }]),
        descriptor
      })

    await expect(client.tables.proposal.rows()).resolves.toEqual({
      rows: [{ proposal_name: "decoded" }],
      more: false,
      raw_rows: []
    })
    await expect(client.tables.proposal.first()).resolves.toEqual({
      proposal_name: "decoded"
    })
    expect(deserialize).toHaveBeenCalledTimes(2)
  })

  test("requests ABI-decoded rows even when an untyped caller passes json: false", async () => {
    const api = mockApi([{ proposal_name: "upgrade1" }, "00ff"]),
      client = contracts.createContractClient({
        client: api,
        descriptor: ProposalContractDescriptor
      }),
      untyped: object = { json: false }

    await expect(client.tables.proposal.rows(untyped)).resolves.toEqual({
      rows: [{ proposal_name: "upgrade1" }],
      raw_rows: [{ hex: "00ff" }],
      more: false
    })
    expect(api.v1.chain.get_table_rows).toHaveBeenCalledWith(
      expect.objectContaining({ json: true })
    )
  })

  test("returns boolean sysio.chains registry flags through the published descriptor", async () => {
    const client = contracts.createContractClient({
        client: mockApi([
          { code: "WIRE", is_depot: 1, active: 1 },
          { code: "SOLANA", is_depot: 0, active: 0 }
        ]),
        descriptor: contracts.sysio.chains.descriptor
      }),
      rows: SysioContracts.SysioChainsChainRowType[] = (
        await client.tables.chains.rows()
      ).rows

    expect(rows.map(row => [row.is_depot, row.active])).toEqual([
      [true, true],
      [false, false]
    ])
  })

  test("returns an undecoded row in raw_rows with its payer, keeping ram_payers aligned with rows", async () => {
    const api = mockApi(),
      client = contracts.createContractClient({
        client: api,
        descriptor: contracts.sysio.chains.descriptor
      })
    api.v1.chain.get_table_rows.mockResolvedValueOnce({
      rows: [
        { code: "WIRE", is_depot: 1, active: 1 },
        "0a1b",
        { code: "SOLANA", is_depot: 0, active: 1 }
      ],
      more: true,
      next_key: "TRON",
      ram_payers: ["alice", "bob", "carol"]
    })

    await expect(
      client.tables.chains.rows({ show_payer: true })
    ).resolves.toEqual({
      rows: [
        { code: "WIRE", is_depot: true, active: true },
        { code: "SOLANA", is_depot: false, active: true }
      ],
      ram_payers: ["alice", "carol"],
      raw_rows: [{ hex: "0a1b", payer: "bob" }],
      more: true,
      next_key: "TRON"
    })
  })

  test("passes every row of a table whose decoded rows can be strings to its deserializer", async () => {
    const deserialize = jest.fn((row: unknown) => `decoded ${row}`),
      decoded = contracts.createContractClient({
        client: mockApi(["cafe", "tea"]),
        descriptor: wordContractDescriptor(deserialize)
      }),
      plain = contracts.createContractClient({
        client: mockApi(["cafe", "tea"]),
        descriptor: wordContractDescriptor()
      })

    await expect(decoded.tables.word.rows()).resolves.toEqual({
      rows: ["decoded cafe", "decoded tea"],
      raw_rows: [],
      more: false
    })
    expect(deserialize.mock.calls.map(([row]) => row)).toEqual(["cafe", "tea"])
    await expect(plain.tables.word.rows()).resolves.toEqual({
      rows: ["cafe", "tea"],
      raw_rows: [],
      more: false
    })
  })

  test("returns the first decoded row as is, even when falsy, null for an empty page, and a decode error for an undecoded row", async () => {
    const descriptor: contracts.ContractDescriptor<
        ProposalContractActions,
        FlagContractTables
      > = {
        account: "sysio.msig",
        actions: ProposalContractDescriptor.actions,
        tables: {
          flag: { name: "flag", rowType: null, deserialize: row => row === 1 }
        }
      },
      unset = contracts.createContractClient({
        client: mockApi([0]),
        descriptor
      }),
      empty = contracts.createContractClient({
        client: mockApi([]),
        descriptor
      }),
      emptyWord = contracts.createContractClient({
        client: mockApi([""]),
        descriptor: wordContractDescriptor()
      }),
      undecoded = contracts.createContractClient({
        client: mockApi([""]),
        descriptor: ProposalContractDescriptor
      })

    await expect(unset.tables.flag.first()).resolves.toBe(false)
    await expect(empty.tables.flag.first()).resolves.toBeNull()
    await expect(emptyWord.tables.word.first()).resolves.toBe("")
    await expect(undecoded.tables.proposal.first()).rejects.toThrow(
      contracts.ContractTableRowDecodeError
    )
    await expect(undecoded.tables.proposal.first()).rejects.toMatchObject({
      name: "ContractTableRowDecodeError",
      rawRows: [{ hex: "" }]
    })
  })
})

describe("deserializeTableRows", () => {
  /** A page mixing ABI-decoded rows with rows the node returned as hex. */
  const MixedPage: API.v1.GetTableRowsResponse<string> = {
    rows: [{ id: 1 }, "00ff", "", { id: 2 }],
    more: true,
    next_key: "3",
    ram_payers: [Name.from("alice"), Name.from("bob"), undefined, undefined]
  }

  test("splits a struct-row page's hex rows and their payers into raw_rows, in page order", () => {
    const deserialize = jest.fn((row: unknown) => ({
      ...(row as Record<string, number>),
      decoded: true
    }))

    expect(
      contracts.deserializeTableRows(MixedPage, deserialize, true)
    ).toEqual({
      rows: [
        { id: 1, decoded: true },
        { id: 2, decoded: true }
      ],
      ram_payers: [Name.from("alice"), undefined],
      raw_rows: [
        { hex: "00ff", payer: Name.from("bob") },
        { hex: "", payer: undefined }
      ],
      more: true,
      next_key: "3"
    })
    expect(deserialize.mock.calls.map(([row]) => row)).toEqual([
      { id: 1 },
      { id: 2 }
    ])
  })

  test("leaves ram_payers and raw-row payers unset for a read without show_payer", () => {
    const page = contracts.deserializeTableRows(
      { rows: [{ id: 1 }, "00ff"], more: false },
      identity,
      true
    )

    expect(page.ram_payers).toBeUndefined()
    expect(page.raw_rows).toEqual([{ hex: "00ff" }])
    expect(page.raw_rows[0].payer).toBeUndefined()
  })

  test("passes a string that is not the node's hex encoding to the decoder", () => {
    const deserialize = jest.fn((row: unknown) => `decoded ${row}`),
      page = contracts.deserializeTableRows(
        { rows: ["0x00ff", "abc", "zz"], more: false },
        deserialize,
        true
      )

    expect(page.rows).toEqual(["decoded 0x00ff", "decoded abc", "decoded zz"])
    expect(page.raw_rows).toEqual([])
  })

  test("passes every row of a table that is not a struct-row table to the decoder", () => {
    const deserialize = jest.fn((row: unknown) => `decoded ${row}`),
      page = contracts.deserializeTableRows(
        { rows: ["cafe", "tea", "", "00ff"], more: true, next_key: "beef" },
        deserialize,
        false
      )

    expect(page).toEqual({
      rows: ["decoded cafe", "decoded tea", "decoded ", "decoded 00ff"],
      raw_rows: [],
      more: true,
      next_key: "beef"
    })
  })
})

describe("findTableRow", () => {
  const RawRow: contracts.ContractTableRawRow = {
    hex: "00ff",
    payer: Name.from("bob")
  }

  test("returns the first decoded row matching the predicate, even beside undecoded rows", () => {
    const read = { rows: [{ id: 1 }, { id: 2 }], raw_rows: [RawRow] }

    expect(contracts.findTableRow(read)).toBe(read.rows[0])
    expect(contracts.findTableRow(read, row => row.id === 2)).toBe(read.rows[1])
  })

  test("returns a falsy decoded row as is", () => {
    expect(contracts.findTableRow({ rows: [0, 1], raw_rows: [] })).toBe(0)
    expect(contracts.findTableRow({ rows: [""], raw_rows: [RawRow] })).toBe("")
  })

  test("returns null when no decoded row matches and every row was decoded", () => {
    expect(contracts.findTableRow({ rows: [], raw_rows: [] })).toBeNull()
    expect(
      contracts.findTableRow({ rows: [{ id: 1 }], raw_rows: [] }, row => !row)
    ).toBeNull()
  })

  test("throws a decode error carrying the undecoded rows when no decoded row matches", () => {
    const read = { rows: [{ id: 1 }], raw_rows: [RawRow] }

    expect(() => contracts.findTableRow(read, row => row.id === 2)).toThrow(
      contracts.ContractTableRowDecodeError
    )
    expect(() => contracts.findTableRow(read, row => row.id === 2)).toThrow(
      expect.objectContaining({
        name: "ContractTableRowDecodeError",
        rawRows: [RawRow]
      })
    )
    expect(() =>
      contracts.findTableRow({ rows: [], raw_rows: [RawRow] })
    ).toThrow(contracts.ContractTableRowDecodeError)
  })
})
