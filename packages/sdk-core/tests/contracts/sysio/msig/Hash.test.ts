import { Checksum256 } from "@wireio/sdk-core/chain/Checksum"
import { Transaction } from "@wireio/sdk-core/chain/Transaction"
import { Serializer } from "@wireio/sdk-core/serializer"
import { contracts } from "@wireio/sdk-core"

const { assertProposalHash, buildApproveAction, MsigApprove, MsigProposal } =
  contracts.sysio.msig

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

  test("refuses a proposal read without its trx_hash", () => {
    const proposal = MsigProposal.from({
      proposal_name: "upgrade1",
      packed_transaction: packedTransaction
    })

    expect(() => assertProposalHash(proposal)).toThrow(
      /Cannot name the contents of multisig proposal upgrade1: missing-expected-hash/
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
