import { ABI } from "@wireio/sdk-core/chain/Abi"
import { Checksum256 } from "@wireio/sdk-core/chain/Checksum"
import { Transaction } from "@wireio/sdk-core/chain/Transaction"
import { Serializer } from "@wireio/sdk-core/serializer"
import { contracts } from "@wireio/sdk-core"

const {
  assertApproveAbiProposalHash,
  assertApproveProposalHash,
  assertProposalHash,
  buildApproveAction,
  hashProposalPackedTransaction,
  MsigApprove,
  MsigProposal
} = contracts.sysio.msig

/** The transaction every case proposes. */
const proposed = Transaction.from({
  expiration: "2026-06-16T16:00:00",
  ref_block_num: 1,
  ref_block_prefix: 2,
  context_free_actions: [],
  actions: [],
  transaction_extensions: []
})

/** The proposed transaction's serialized bytes, as a proposal row stores them. */
const packedTransaction = Serializer.encode({ object: proposed }).array

describe("assertProposalHash", () => {
  test("names a proposal by its transaction ID when the bytes match its trx_hash", () => {
    const proposal = MsigProposal.from({
      proposal_name: "upgrade1",
      packed_transaction: packedTransaction,
      trx_hash: proposed.id
    })

    expect(assertProposalHash(proposal).equals(proposed.id)).toBe(true)
  })

  test("is the proposal_hash an approval of the proposal carries", () => {
    const proposal = MsigProposal.from({
        proposal_name: "upgrade1",
        packed_transaction: packedTransaction,
        trx_hash: proposed.id
      }),
      data = buildApproveAction({
        proposer: "alice",
        proposalName: "upgrade1",
        level: "bob@active",
        proposalHash: assertProposalHash(proposal)
      }).decodeData(MsigApprove)

    expect(data.proposal_hash.equals(proposed.id)).toBe(true)
  })

  test("refuses a proposal read without its trx_hash, which its inline bytes still name", () => {
    const proposal = MsigProposal.from({
      proposal_name: "upgrade1",
      packed_transaction: packedTransaction
    })

    expect(() => assertProposalHash(proposal)).toThrow(
      /Cannot name the contents of multisig proposal upgrade1: missing-expected-hash/
    )
    expect(hashProposalPackedTransaction(proposal).equals(proposed.id)).toBe(
      true
    )
  })

  test("refuses a proposal whose bytes differ from its trx_hash", () => {
    const proposal = MsigProposal.from({
      proposal_name: "upgrade1",
      packed_transaction: packedTransaction,
      trx_hash: Checksum256.hash(new Uint8Array([1, 2, 3]))
    })

    expect(() => assertProposalHash(proposal)).toThrow(
      /Cannot name the contents of multisig proposal upgrade1: mismatch/
    )
  })

  test("refuses a proposal read without its packed transaction", () => {
    const proposal = MsigProposal.from({
      proposal_name: "upgrade1",
      packed_transaction: new Uint8Array(),
      chunk_count: 2,
      total_size: packedTransaction.length,
      trx_hash: proposed.id
    })

    expect(() => assertProposalHash(proposal)).toThrow(
      /Cannot name the contents of multisig proposal upgrade1: missing-packed-transaction/
    )
  })
})

describe("assertApproveProposalHash", () => {
  const approval = {
    proposer: "alice",
    proposal_name: "upgrade1",
    level: { actor: "bob", permission: "active" }
  }

  test("passes approve data that carries a proposal hash", () => {
    expect(() =>
      assertApproveProposalHash({
        ...approval,
        proposal_hash: proposed.id.toString()
      })
    ).not.toThrow()
  })

  test.each([
    ["absent", approval],
    ["null", { ...approval, proposal_hash: null }]
  ])("refuses approve data with an %s proposal hash", (_, data) => {
    expect(() =>
      assertApproveProposalHash(
        data as Parameters<typeof assertApproveProposalHash>[0]
      )
    ).toThrow(
      "sysio.msig::approve requires proposal_hash, the sha256 of the proposed transaction: alice/upgrade1"
    )
  })
})

describe("assertApproveAbiProposalHash", () => {
  const approveFields = [
    { name: "proposer", type: "name" },
    { name: "proposal_name", type: "name" },
    { name: "level", type: "permission_level" }
  ]

  /** A partial `sysio.msig` ABI: `approve` of struct `approve`, plus `structs`. */
  function abiWith(structs: ABI.Struct[]): Partial<ABI.Def> {
    return {
      structs,
      actions: [{ name: "approve", type: "approve", ricardian_contract: "" }]
    }
  }

  test.each(["checksum256", "checksum256$"])(
    "accepts an approve carrying proposal_hash as %s",
    type => {
      expect(() =>
        assertApproveAbiProposalHash(
          abiWith([
            {
              name: "approve",
              base: "",
              fields: [...approveFields, { name: "proposal_hash", type }]
            }
          ])
        )
      ).not.toThrow()
    }
  )

  test("accepts proposal_hash inherited from a base struct", () => {
    expect(() =>
      assertApproveAbiProposalHash(
        abiWith([
          {
            name: "approve_base",
            base: "",
            fields: [{ name: "proposal_hash", type: "checksum256" }]
          },
          { name: "approve", base: "approve_base", fields: approveFields }
        ])
      )
    ).not.toThrow()
  })

  test.each([
    ["has no proposal_hash", approveFields],
    [
      "types proposal_hash as an optional",
      [...approveFields, { name: "proposal_hash", type: "checksum256?" }]
    ]
  ])("refuses an approve that %s", (_, fields) => {
    expect(() =>
      assertApproveAbiProposalHash(
        abiWith([{ name: "approve", base: "", fields }])
      )
    ).toThrow(
      "sysio.msig::approve requires proposal_hash, which the supplied ABI cannot encode: approve type approve"
    )
  })

  test("refuses an ABI that declares no approve action", () => {
    expect(() =>
      assertApproveAbiProposalHash({ structs: [], actions: [] })
    ).toThrow(/which the supplied ABI cannot encode: approve type undefined/)
  })
})
