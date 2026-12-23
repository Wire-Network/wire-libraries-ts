import { hashMessage } from "@ethersproject/hash"

import { Bytes } from "@wireio/sdk-core/chain/Bytes"
import { KeyType } from "@wireio/sdk-core/chain/KeyType"
import { PrivateKey } from "@wireio/sdk-core/chain/PrivateKey"
import { Signature } from "@wireio/sdk-core/chain/Signature"
import {
  signingPayload,
  SigningPurpose,
  signingText
} from "@wireio/sdk-core/chain/SigningPurpose"
import { hexToArray } from "@wireio/sdk-core/Utils"
import {
  fromLibfcSignature,
  otherPurpose,
  SigningVectorDigest,
  SigningVectorEthereumHashes,
  SigningVectors
} from "../support/signing.js"
import { createEmptyTransaction } from "../support/transactions.js"

const Purposes = Object.values(SigningPurpose)
const TextKeyTypes = [KeyType.EM, KeyType.ED]
const DigestKeyTypes = [KeyType.K1, KeyType.R1, KeyType.BLS]
const ShortDigest = SigningVectorDigest.slice(2)
const DigestSizeMessage = /Checksum size mismatch/
const ChainId = "ab".repeat(32)

/** Each vector paired with each purpose, named for the test title. */
const VectorCases = SigningVectors.flatMap(vector =>
  Purposes.map(purpose => [vector.privateKey.type, purpose, vector] as const)
)

describe("signingText", () => {
  test.each([
    [SigningPurpose.transaction, `WIRE transaction\n${SigningVectorDigest}`],
    [SigningPurpose.message, `WIRE message\n${SigningVectorDigest}`]
  ])("names WIRE and %s above the digest", (purpose, expected) => {
    expect(signingText(purpose, SigningVectorDigest)).toBe(expected)
  })

  test("writes the digest in lowercase", () => {
    expect(
      signingText(SigningPurpose.message, SigningVectorDigest.toUpperCase())
    ).toBe(signingText(SigningPurpose.message, SigningVectorDigest))
  })

  test("rejects a digest that is not 32 bytes", () => {
    expect(() => signingText(SigningPurpose.message, ShortDigest)).toThrow(
      DigestSizeMessage
    )
  })

  test("rejects a missing purpose", () => {
    expect(() => signingText(undefined, SigningVectorDigest)).toThrow()
  })
})

describe("signingPayload", () => {
  test.each(TextKeyTypes)("returns the text bytes for %s", type => {
    Purposes.forEach(purpose =>
      expect(signingPayload(purpose, SigningVectorDigest, type)).toEqual(
        Bytes.from(signingText(purpose, SigningVectorDigest), "utf8").array
      )
    )
  })

  test.each([...DigestKeyTypes, undefined])(
    "returns the digest itself for key type %s",
    type => {
      Purposes.forEach(purpose =>
        expect(signingPayload(purpose, SigningVectorDigest, type)).toEqual(
          hexToArray(SigningVectorDigest)
        )
      )
    }
  )

  test.each(Purposes)("matches the EIP-191 hash of the %s text", purpose => {
    expect(
      hashMessage(signingPayload(purpose, SigningVectorDigest, KeyType.EM))
    ).toBe(SigningVectorEthereumHashes[purpose])
  })

  test("rejects a digest that is not 32 bytes for every key type", () => {
    ;[...TextKeyTypes, ...DigestKeyTypes].forEach(type =>
      expect(() =>
        signingPayload(SigningPurpose.message, ShortDigest, type)
      ).toThrow(DigestSizeMessage)
    )
  })
})

describe("digest signatures by purpose", () => {
  test.each(VectorCases)(
    "%s signs a digest for %s as an external wallet does",
    (_type, purpose, vector) => {
      const signature = vector.privateKey.signDigest(
        SigningVectorDigest,
        purpose
      )

      expect(vector.privateKey.toPublic().toString()).toBe(vector.publicKey)
      expect(signature.toString()).toBe(
        fromLibfcSignature(vector.signatures[purpose])
      )
    }
  )

  test.each(VectorCases)(
    "%s verifies and recovers a digest signed for %s",
    (_type, purpose, vector) => {
      const publicKey = vector.privateKey.toPublic(),
        signature = Signature.from(
          fromLibfcSignature(vector.signatures[purpose])
        )

      expect(
        signature.verifyDigest(SigningVectorDigest, publicKey, purpose)
      ).toBe(true)
      expect(
        signature.recoverDigest(SigningVectorDigest, purpose).toString()
      ).toBe(vector.publicKey)
      expect(
        signature.verifyMessage(
          Bytes.from(signingText(purpose, SigningVectorDigest), "utf8"),
          publicKey
        )
      ).toBe(true)
    }
  )

  test.each(VectorCases)(
    "%s does not verify a digest signed for %s under the other purpose",
    (_type, purpose, vector) => {
      const signature = Signature.from(
        fromLibfcSignature(vector.signatures[purpose])
      )

      expectRefused(signature, otherPurpose(purpose), vector.privateKey)
    }
  )

  test.each(VectorCases)(
    "%s does not verify a signature over the digest alone for %s",
    (_type, purpose, vector) => {
      const signature = Signature.from(
        fromLibfcSignature(vector.bareDigestSignature)
      )

      expectRefused(signature, purpose, vector.privateKey)
    }
  )

  test.each([KeyType.K1, KeyType.R1])(
    "%s signs the digest itself for either purpose",
    type => {
      const privateKey = PrivateKey.regenerate(
          type,
          new Uint8Array(32).fill(1)
        ),
        publicKey = privateKey.toPublic(),
        signature = privateKey.signDigest(
          SigningVectorDigest,
          SigningPurpose.transaction
        )

      expect(
        privateKey
          .signDigest(SigningVectorDigest, SigningPurpose.message)
          .equals(signature)
      ).toBe(true)
      Purposes.forEach(purpose => {
        expect(
          signature.verifyDigest(SigningVectorDigest, publicKey, purpose)
        ).toBe(true)
        expect(
          signature
            .recoverDigest(SigningVectorDigest, purpose)
            .equals(publicKey)
        ).toBe(true)
      })
    }
  )
})

describe("Transaction.signingDigest", () => {
  test.each(TextKeyTypes)("returns the transaction text bytes for %s", type => {
    const { msgDigest, msgBytes } = createEmptyTransaction().signingDigest(
      ChainId,
      type
    )

    expect(Bytes.from(msgBytes).utf8String).toBe(
      `WIRE transaction\n${msgDigest.hexString}`
    )
  })

  test.each([...DigestKeyTypes, undefined])(
    "returns the digest bytes for key type %s",
    type => {
      const { msgDigest, msgBytes } = createEmptyTransaction().signingDigest(
        ChainId,
        type
      )

      expect(msgBytes).toEqual(msgDigest.array)
    }
  )

  test("returns the same digest for every key type", () => {
    const transaction = createEmptyTransaction(),
      { msgDigest } = transaction.signingDigest(ChainId)

    ;[...TextKeyTypes, ...DigestKeyTypes].forEach(type =>
      expect(
        transaction.signingDigest(ChainId, type).msgDigest.equals(msgDigest)
      ).toBe(true)
    )
  })

  test("rejects a chain ID that is not 32 bytes", () => {
    expect(() =>
      createEmptyTransaction().signingDigest(ChainId.slice(2), KeyType.EM)
    ).toThrow(DigestSizeMessage)
  })
})

/**
 * Expect `signature` to be refused for `purpose`: verification is false, an EM
 * signature recovers another key and an ED signature recovers none.
 */
function expectRefused(
  signature: Signature,
  purpose: SigningPurpose,
  privateKey: PrivateKey
): void {
  const publicKey = privateKey.toPublic()

  expect(signature.verifyDigest(SigningVectorDigest, publicKey, purpose)).toBe(
    false
  )
  if (signature.type === KeyType.ED) {
    expect(() => signature.recoverDigest(SigningVectorDigest, purpose)).toThrow(
      "Invalid ED signature"
    )
  } else {
    expect(
      signature.recoverDigest(SigningVectorDigest, purpose).equals(publicKey)
    ).toBe(false)
  }
}
