import pako from "pako"

import { Bytes } from "@wireio/sdk-core/chain/Bytes"
import { KeyType } from "@wireio/sdk-core/chain/KeyType"
import { PrivateKey } from "@wireio/sdk-core/chain/PrivateKey"
import { Signature } from "@wireio/sdk-core/chain/Signature"
import { SigningPurpose } from "@wireio/sdk-core/chain/SigningPurpose"
import { Serializer } from "@wireio/sdk-core/serializer"
import * as Base64u from "@wireio/sdk-core/signing/Base64u"
import { ChainName } from "@wireio/sdk-core/signing/ChainId"
import {
  IdentityProof,
  PlaceholderAuth,
  SigningRequest,
  SigningRequestCompression
} from "@wireio/sdk-core/signing/SigningRequest"
import {
  EthereumSigningVector,
  SigningVectors,
  SolanaSigningVector
} from "../support/signing.js"
import { createEmptyTransaction } from "../support/transactions.js"

const SigningRequestCompressionFlag = 1 << 7
const SigningRequestScheme = "esr:"
const LargeInfoKey = "large"
const SigningRequestInflateLimitMessage = /Signing request zlib output exceeds/
const InvalidInflateLimitMessage =
  /Signing request inflate limit must be a non-negative safe integer/
const InvalidRequestDataMessage = /Invalid signing request data/
const IdentityScope = "wire"
const EmptySignature = new Signature(KeyType.K1, new Uint8Array(65))
const IdentityPermission = { actor: "alice", permission: "active" }
const TransferAction = {
  account: "sysio.token",
  name: "transfer",
  authorization: [IdentityPermission],
  data: "00"
}
const SigningKeys = SigningVectors.map(
  ({ privateKey }) => [privateKey.type, privateKey] as const
)

/** Create a raw-deflated signing request byte stream. */
function createCompressedRequestBytes(
  payload: Uint8Array,
  version = 2
): Uint8Array {
  const compressedPayload = pako.deflateRaw(payload) as Uint8Array
  const data = new Uint8Array(1 + compressedPayload.byteLength)
  data[0] = version | SigningRequestCompressionFlag
  data.set(compressedPayload, 1)
  return data
}

/** Create a raw-deflated signing request URI. */
function createCompressedRequestUri(payload: Uint8Array, version = 2): string {
  return `${SigningRequestScheme}//${Base64u.encode(
    createCompressedRequestBytes(payload, version)
  )}`
}

describe("SigningRequest", () => {
  describe("from", () => {
    it("decodes compressed signing request URIs with bounded raw zlib inflation", () => {
      const transaction = createEmptyTransaction()
      const serializedTransaction = Serializer.encode({ object: transaction })
      const request = SigningRequest.fromTransaction(
        ChainName.SYS,
        serializedTransaction
      )
      const uri = createCompressedRequestUri(request.getData(), request.version)

      const parsedRequest = SigningRequest.from(uri)

      expect(parsedRequest.data.req.variantName).toBe("transaction")
      expect(parsedRequest.getRawTransaction().equals(transaction)).toBe(true)
    })
  })

  describe("fromData", () => {
    it("rejects compressed request payloads above the default inflated byte limit", () => {
      const payload = new Uint8Array(
        SigningRequestCompression.DefaultMaxInflatedBytes + 1
      )
      const data = createCompressedRequestBytes(payload)

      expect(() => SigningRequest.fromData(data)).toThrow(
        SigningRequestInflateLimitMessage
      )
    })

    it("honors custom compressed request inflated byte limits", () => {
      const transaction = createEmptyTransaction()
      const serializedTransaction = Serializer.encode({ object: transaction })
      const request = SigningRequest.fromTransaction(
        ChainName.SYS,
        serializedTransaction
      )
      const payload = request.getData()
      const data = createCompressedRequestBytes(payload, request.version)

      expect(() =>
        SigningRequest.fromData(data, {
          maxInflatedBytes: payload.byteLength - 1
        })
      ).toThrow(SigningRequestInflateLimitMessage)
    })

    it("parses valid compressed requests above the default limit when explicitly raised", () => {
      const transaction = createEmptyTransaction()
      const largeInfoValue = Bytes.from(
        "A".repeat(SigningRequestCompression.DefaultMaxInflatedBytes + 1),
        "utf8"
      )
      const request = SigningRequest.createSync({
        transaction,
        info: {
          [LargeInfoKey]: largeInfoValue
        }
      })
      const payload = request.getData()
      const data = createCompressedRequestBytes(payload, request.version)

      expect(() => SigningRequest.fromData(data)).toThrow(
        SigningRequestInflateLimitMessage
      )

      const parsedRequest = SigningRequest.fromData(data, {
        maxInflatedBytes: payload.byteLength
      })

      expect(parsedRequest.getRawTransaction().equals(transaction)).toBe(true)
      expect(parsedRequest.data.info[0].key).toBe(LargeInfoKey)
      expect(parsedRequest.data.info[0].value.equals(largeInfoValue)).toBe(true)
    })

    it.each([Number.NaN, -1, 1.5])(
      "rejects invalid maxInflatedBytes value %s",
      maxInflatedBytes => {
        const transaction = createEmptyTransaction()
        const serializedTransaction = Serializer.encode({ object: transaction })
        const request = SigningRequest.fromTransaction(
          ChainName.SYS,
          serializedTransaction
        )
        const data = createCompressedRequestBytes(
          request.getData(),
          request.version
        )

        expect(() =>
          SigningRequest.fromData(data, { maxInflatedBytes })
        ).toThrow(InvalidInflateLimitMessage)
      }
    )
  })

  describe("getRawActions", () => {
    it("returns the actions of action, action list and transaction requests", () => {
      const transaction = {
          ...createEmptyTransaction(),
          actions: [TransferAction]
        },
        requests = [
          SigningRequest.createSync({ action: TransferAction }),
          SigningRequest.createSync({
            actions: [TransferAction, TransferAction]
          }),
          SigningRequest.createSync({ transaction })
        ]

      expect(
        requests.map(request =>
          request.getRawActions().map(action => action.name.toString())
        )
      ).toEqual([["transfer"], ["transfer", "transfer"], ["transfer"]])
      requests.forEach(request =>
        expect(request.getRawTransaction().actions).toHaveLength(
          request.getRawActions().length
        )
      )
    })

    it.each([undefined, IdentityScope])(
      "returns one placeholder identity action for scope %s",
      scope => {
        const request = SigningRequest.identity({ callback: "", scope }),
          actions = request.getRawActions()

        expect(actions).toHaveLength(1)
        expect(actions[0].name.toString()).toBe("identity")
        expect(actions[0].authorization).toEqual([PlaceholderAuth])
        expect(request.getRawTransaction().actions).toHaveLength(1)
      }
    )

    it("rejects an unknown request variant", () => {
      const request = SigningRequest.createSync({ action: TransferAction })
      Object.defineProperty(request.data.req, "variantName", {
        value: "unknown"
      })

      expect(() => request.getRawActions()).toThrow(InvalidRequestDataMessage)
      expect(() => request.getRawTransaction()).toThrow(
        InvalidRequestDataMessage
      )
    })
  })

  describe("getRawInfo", () => {
    it("returns every info pair by key", () => {
      const request = SigningRequest.createSync({
        action: TransferAction,
        info: { first: Bytes.from("01"), second: Bytes.from("02") }
      })

      expect(request.getRawInfo()).toEqual({
        first: Bytes.from("01"),
        second: Bytes.from("02")
      })
    })

    it("returns an empty object for a request without info", () => {
      expect(
        SigningRequest.createSync({ action: TransferAction }).getRawInfo()
      ).toEqual({})
    })
  })

  describe("sign", () => {
    it.each(SigningKeys)(
      "hands an %s signature provider a message digest",
      (_type, privateKey) => {
        const request = SigningRequest.createSync(
            { action: TransferAction },
            {
              signatureProvider: {
                sign: digest => ({
                  signer: IdentityPermission.actor,
                  signature: privateKey.signDigest(
                    digest,
                    SigningPurpose.message
                  )
                })
              }
            }
          ),
          { signature } = SigningRequest.from(request.encode()).signature

        expect(
          signature.verifyDigest(
            request.getSignatureDigest(),
            privateKey.toPublic(),
            SigningPurpose.message
          )
        ).toBe(true)
      }
    )
  })

  describe("fromTransaction", () => {
    it("encodes the transaction request variant through the generic varuint writer", () => {
      const transaction = createEmptyTransaction()
      const serializedTransaction = Serializer.encode({ object: transaction })
      const request = SigningRequest.fromTransaction(
        ChainName.SYS,
        serializedTransaction
      )

      expect(request.data.req.variantName).toBe("transaction")
      expect(request.getRawTransaction().equals(transaction)).toBe(true)
    })
  })
})

describe("IdentityProof", () => {
  /** Create a proof whose signature signs its transaction for `purpose`. */
  function createIdentityProof(
    privateKey: PrivateKey,
    purpose: SigningPurpose
  ): IdentityProof {
    const fields = {
        chainId: ChainName.SYS,
        scope: IdentityScope,
        expiration: "2027-01-01T00:00:00",
        signer: IdentityPermission
      },
      unsigned = IdentityProof.from({
        ...fields,
        signature: EmptySignature
      }),
      { msgDigest } = unsigned.transaction.signingDigest(unsigned.chainId)

    return IdentityProof.from({
      ...fields,
      signature: privateKey.signDigest(msgDigest, purpose)
    })
  }

  describe("recover", () => {
    it.each(SigningKeys)(
      "recovers the %s key that signed the proof's transaction",
      (_type, privateKey) => {
        const proof = createIdentityProof(
          privateKey,
          SigningPurpose.transaction
        )

        expect(proof.recover().equals(privateKey.toPublic())).toBe(true)
        expect(
          IdentityProof.from(proof.toString())
            .recover()
            .equals(privateKey.toPublic())
        ).toBe(true)
      }
    )

    it("does not recover the signer of a message signature", () => {
      const proof = createIdentityProof(
        EthereumSigningVector.privateKey,
        SigningPurpose.message
      )

      expect(
        proof.recover().equals(EthereumSigningVector.privateKey.toPublic())
      ).toBe(false)
    })

    it("rejects an ED message signature", () => {
      const proof = createIdentityProof(
        SolanaSigningVector.privateKey,
        SigningPurpose.message
      )

      expect(() => proof.recover()).toThrow("Invalid ED signature")
    })
  })
})
