import { match } from "ts-pattern"

import { Checksum256 } from "../../../chain/Checksum.js"

import type { MsigProposal } from "./Structs.js"
import type { MsigCapabilities, ProposalHashVerification } from "./Types.js"

/** Refusal of a proposal whose contents cannot be named; followed by the proposal and why. */
const UNAPPROVABLE_PROPOSAL_ERROR =
  "Cannot name the contents of multisig proposal"

function checksumOrNull(value: Checksum256 | null): Checksum256 | null {
  return value ? Checksum256.from(value) : null
}

function numberFromOptionalUInt32(value: unknown): number {
  if (value == null) {
    return 0
  }

  if (typeof value === "number") {
    return value
  }

  if (
    typeof value === "object" &&
    value !== null &&
    "toNumber" in value &&
    typeof value.toNumber === "function"
  ) {
    return value.toNumber()
  }

  return Number(value)
}

/** Returns the packed transaction byte size on a proposal row or return value. */
export function getProposalPackedTransactionSize(proposal: MsigProposal): number {
  return proposal.packed_transaction ? proposal.packed_transaction.array.length : 0
}

/** Returns true when a proposal row points at chunked storage. */
export function isChunkedProposal(proposal: MsigProposal): boolean {
  return numberFromOptionalUInt32(proposal.chunk_count) > 0
}

/**
 * Hashes the proposal packed transaction bytes when they are available, null
 * otherwise. The hash is the proposed transaction's ID.
 */
export function hashProposalPackedTransaction(
  proposal: MsigProposal
): Checksum256 | null {
  if (getProposalPackedTransactionSize(proposal) === 0) {
    return null
  }

  return Checksum256.hash(proposal.packed_transaction)
}

/** Verifies packed proposal bytes against the proposal's `trx_hash` field. */
export function verifyProposalHash(
  proposal: MsigProposal,
  capabilities: MsigCapabilities | null = null
): ProposalHashVerification {
  const actual = hashProposalPackedTransaction(proposal),
    expected = checksumOrNull(proposal.trx_hash ?? null)

  return match({
    profileSupportsHash: capabilities ? capabilities.supports.proposalHash : true,
    hasActual: !!actual,
    hasExpected: !!expected
  })
    .with({ profileSupportsHash: false }, () => ({
      status: "unavailable" as const,
      actual,
      expected,
      matches: null,
      reason: "profile-does-not-support-hash" as const
    }))
    .with({ hasActual: false }, () => ({
      status: "unavailable" as const,
      actual,
      expected,
      matches: null,
      reason: "missing-packed-transaction" as const
    }))
    .with({ hasExpected: false }, () => ({
      status: "unavailable" as const,
      actual,
      expected,
      matches: null,
      reason: "missing-expected-hash" as const
    }))
    .otherwise(() => ({
      status: actual!.equals(expected!) ? "verified" : "mismatch",
      actual,
      expected,
      matches: actual!.equals(expected!),
      reason: null
    }))
}

/**
 * The `proposal_hash` an approval of `proposal` names: the hash of the packed
 * transaction the approver read, which is the proposed transaction's ID. Pass
 * the proposal the approver reviewed: the approval then names those contents,
 * and `sysio.msig::approve` records it only while the proposal holds them.
 *
 * @param proposal - The proposal the approver read, with its packed transaction
 *   and `trx_hash`.
 * @returns The hash of the packed transaction, equal to the proposal's `trx_hash`.
 * @throws Error when the packed transaction or `trx_hash` is missing, or the
 *   packed transaction's hash differs from `trx_hash`.
 */
export function assertProposalHash(proposal: MsigProposal): Checksum256 {
  return match(verifyProposalHash(proposal))
    .with({ status: "verified" }, ({ actual }) => actual)
    .otherwise(({ status, reason, actual, expected }) => {
      throw new Error(
        `${UNAPPROVABLE_PROPOSAL_ERROR} ${proposal.proposal_name}: ${reason ?? status} ` +
          `(packed transaction hash ${actual}, trx_hash ${expected})`
      )
    })
}
