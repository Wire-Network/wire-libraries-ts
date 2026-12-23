import { Bytes } from "@wireio/sdk-core/chain/Bytes"
import { Checksum256 } from "@wireio/sdk-core/chain/Checksum"
import { KeyType } from "@wireio/sdk-core/chain/KeyType"
import { PrivateKey } from "@wireio/sdk-core/chain/PrivateKey"
import { Signature } from "@wireio/sdk-core/chain/Signature"
import {
  signingPayload,
  SigningPurpose
} from "@wireio/sdk-core/chain/SigningPurpose"
import { createClassicSigner } from "@wireio/sdk-core/signing/SignerProvider"
import { arrayToHex } from "@wireio/sdk-core/Utils"
import {
  fromLibfcSignature,
  SigningVectorDigest,
  SigningVectors
} from "../support/signing.js"

describe("SignerProvider", () => {
  describe("createClassicSigner", () => {
    test("creates from private key string and signs digest bytes and hex", async () => {
      const privateKey = PrivateKey.generate(KeyType.K1)
      const signer = createClassicSigner(privateKey.toString())
      const digest = Checksum256.hash(Bytes.from("classic signer", "utf8")).array

      const sigFromBytes = await signer.sign(digest)
      const sigFromHex = await signer.sign(arrayToHex(digest))

      expect(sigFromBytes).toEqual(sigFromHex)
      expect(sigFromHex.length).toBe(65)

      const signature = Signature.fromRaw(sigFromHex, KeyType.K1)
      expect(
        signature.verifyDigest(
          digest,
          signer.pubKey,
          SigningPurpose.transaction
        )
      ).toBe(true)
    })

    test.each(SigningVectors.map(vector => [vector.privateKey.type, vector]))(
      "signs the given payload with an %s key as an external wallet does",
      async (type, { privateKey, signatures }) => {
        const signer = createClassicSigner(privateKey)

        await Promise.all(
          Object.values(SigningPurpose).map(async purpose => {
            const payload = signingPayload(purpose, SigningVectorDigest, type),
              sigFromBytes = await signer.sign(payload),
              sigFromHex = await signer.sign(arrayToHex(payload))

            expect(sigFromHex).toEqual(sigFromBytes)
            expect(
              Signature.fromRaw(sigFromBytes, type, signer.pubKey).toString()
            ).toBe(fromLibfcSignature(signatures[purpose]))
          })
        )
      }
    )

    test.each([KeyType.K1, KeyType.R1])(
      "rejects a payload that is not a 32-byte digest for %s",
      async type => {
        const signer = createClassicSigner(PrivateKey.generate(type)),
          payload = signingPayload(
            SigningPurpose.transaction,
            SigningVectorDigest,
            KeyType.EM
          )

        await expect(signer.sign(payload)).rejects.toThrow(
          /Checksum size mismatch/
        )
      }
    )
  })
})
