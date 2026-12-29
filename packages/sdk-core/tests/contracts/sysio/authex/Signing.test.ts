import { arrayify, hexlify, joinSignature } from "@ethersproject/bytes"
import { hashMessage } from "@ethersproject/hash"
import { keccak256 } from "@ethersproject/keccak256"
import { sha256 } from "@ethersproject/sha2"
import { SigningKey } from "@ethersproject/signing-key"
import { toUtf8Bytes } from "@ethersproject/strings"
import nacl from "tweetnacl"

import { Bytes } from "@wireio/sdk-core/chain/Bytes"
import { KeyType } from "@wireio/sdk-core/chain/KeyType"
import { PublicKey } from "@wireio/sdk-core/chain/PublicKey"
import { Signature } from "@wireio/sdk-core/chain/Signature"
import { SigningPurpose } from "@wireio/sdk-core/chain/SigningPurpose"
import { contracts } from "@wireio/sdk-core"
import { createClassicSigner } from "@wireio/sdk-core/signing/SignerProvider"
import { SysioAuthexChainkind } from "@wireio/sdk-core/types/SysioContractTypes"
import {
  EthereumSigningVector,
  fromLibfcSignature,
  SolanaSigningVector
} from "../../../support/signing.js"

const {
  assertCreateLinkPublicKeyMatchesChain,
  assertSupportedCreateLinkChainKind,
  buildCreateLinkMessage,
  createLinkSignatureFromRaw,
  createLinkSigningPayload,
  prepareCreateLink,
  signCreateLink,
  EvmWalletRole,
  signEvmWalletRole
} = contracts.sysio.authex

const EVM = SysioAuthexChainkind.CHAIN_KIND_EVM,
  SVM = SysioAuthexChainkind.CHAIN_KIND_SVM,
  NONCE = 1_720_000_000_000,
  WIRE_CHAIN_ID = "01".repeat(32),
  OTHER_CHAIN_ID = "02".repeat(32),
  EVM_PRIVATE_KEY = `0x${"01".repeat(32)}`

/** Link proof inputs and answers shared with wire-sysio's test_authex_link.cpp. */
const LinkVectorOptions = {
    account: "alice",
    nonce: 1_767_225_600_000,
    wireChainId: "0123456789abcdef".repeat(4)
  },
  LinkVectorMessageSuffix = `${LinkVectorOptions.nonce}|${LinkVectorOptions.wireChainId}|createlink auth v2`,
  LinkVectors = [
    {
      ...EthereumSigningVector,
      chainKind: EVM,
      message: `${EthereumSigningVector.publicKey}|alice|2|${LinkVectorMessageSuffix}`,
      digest:
        "9200d3bf28ddf5917976be86e1d8e84cae0bf87e88ac0fa75f0e10002350aa78",
      signature:
        "SIG_EM_0x18326dc43f563767c1acc0b7028a09c8ebbeb18df73e9d3b8b63f0788c8a1c875ec732ac2ac29c55cd9056270fb563f564b7fd6be44fe7c7de6e2c34ea3d5b4f1c"
    },
    {
      ...SolanaSigningVector,
      chainKind: SVM,
      message: `${SolanaSigningVector.publicKey}|alice|3|${LinkVectorMessageSuffix}`,
      digest:
        "44314e78742c314a605752256f742f26622f746b362a4a275a3b4e2f552d5266",
      signature:
        "SIG_ED_ivgGc8ismkQ6a83ZZQbDcigJvHZd8vpuDcjDsQUAGXe8qg1LKVZwVyrYZtLH1fjSgsj4FY7RuhUNVSoph1yXhedo1ASHfa99w4YQhuC2hpBjTxrbUqQMpA2z6rQqE9G21pF"
    }
  ] as const

/** Text a wallet signs for a proof digest given as `0x` hex. */
function proofPayload(digestHex: string): Uint8Array {
  return toUtf8Bytes(`WIRE message\n${digestHex.slice(2)}`)
}

/** Creates the deterministic compressed EM public key used by the vectors. */
function ethereumFixture() {
  const signingKey = new SigningKey(EVM_PRIVATE_KEY),
    publicKey = new PublicKey(
      KeyType.EM,
      arrayify(signingKey.compressedPublicKey)
    )

  return { signingKey, publicKey }
}

/** Signs a payload in the EIP-191 domain used by injected Ethereum wallets. */
function signEthereumPayload(
  signingKey: SigningKey,
  payload: Uint8Array
): Uint8Array {
  return arrayify(joinSignature(signingKey.signDigest(hashMessage(payload))))
}

/** Creates the deterministic ED key pair used by the vectors. */
function solanaFixture() {
  const pair = nacl.sign.keyPair.fromSeed(new Uint8Array(32).fill(7)),
    publicKey = new PublicKey(KeyType.ED, pair.publicKey)

  return { pair, publicKey }
}

describe("AuthEx create-link signing", () => {
  test("accepts only the generated EVM and SVM chain kinds", () => {
    expect(assertSupportedCreateLinkChainKind(EVM)).toBe(EVM)
    expect(assertSupportedCreateLinkChainKind(SVM)).toBe(SVM)
    expect(() =>
      assertSupportedCreateLinkChainKind(SysioAuthexChainkind.CHAIN_KIND_WIRE)
    ).toThrow("supports only EVM(2) and SVM(3)")
  })

  test("builds the exact deployed create-link message", () => {
    const { publicKey } = ethereumFixture()

    expect(
      buildCreateLinkMessage(publicKey, "alice", EVM, NONCE, WIRE_CHAIN_ID)
    ).toBe(
      `${publicKey.toString()}|alice|2|${NONCE}|${WIRE_CHAIN_ID}|createlink auth v2`
    )
  })

  test("prepares and verifies an EVM personal-sign proof", async () => {
    const { signingKey, publicKey } = ethereumFixture(),
      prepared = prepareCreateLink({
        account: "alice",
        chainKind: EVM,
        publicKey,
        wireChainId: WIRE_CHAIN_ID,
        nonce: NONCE
      }),
      expectedPayload = proofPayload(keccak256(toUtf8Bytes(prepared.message))),
      rawSignature = signEthereumPayload(signingKey, prepared.signingPayload),
      signature = createLinkSignatureFromRaw(rawSignature, publicKey, EVM)

    expect(prepared.signingPayload).toEqual(expectedPayload)
    expect(signature.type).toBe(KeyType.EM)
    expect(signature.data.length).toBe(65)
    expect(signature.verifyMessage(prepared.signingPayload, publicKey)).toBe(
      true
    )
  })

  test("prepares the text over the printable digest required by SVM recovery", () => {
    const { publicKey } = solanaFixture(),
      prepared = prepareCreateLink({
        account: "alice",
        chainKind: SVM,
        publicKey,
        wireChainId: WIRE_CHAIN_ID,
        nonce: NONCE
      }),
      digest = arrayify(sha256(toUtf8Bytes(prepared.message))),
      mapped = Uint8Array.from(digest, byte => 33 + (byte % 94)),
      expected = proofPayload(hexlify(mapped))

    expect(prepared.signingPayload).toEqual(expected)
  })

  test.each(LinkVectors.map(vector => [vector.privateKey.type, vector]))(
    "matches the %s link proof wire-sysio pins",
    async (_type, vector) => {
      const prepared = prepareCreateLink({
          ...LinkVectorOptions,
          chainKind: vector.chainKind,
          publicKey: vector.publicKey
        }),
        proof = await signCreateLink({
          ...LinkVectorOptions,
          chainKind: vector.chainKind,
          signer: createClassicSigner(vector.privateKey)
        }),
        signature = Signature.from(proof.signature),
        publicKey = vector.privateKey.toPublic()

      expect(prepared.message).toBe(vector.message)
      expect(prepared.signingPayload).toEqual(
        proofPayload(`0x${vector.digest}`)
      )
      expect(proof).toEqual({
        ...prepared,
        signature: fromLibfcSignature(vector.signature)
      })
      expect(
        signature.verifyDigest(vector.digest, publicKey, SigningPurpose.message)
      ).toBe(true)
      expect(
        signature.verifyDigest(
          vector.digest,
          publicKey,
          SigningPurpose.transaction
        )
      ).toBe(false)
    }
  )

  test("embeds the ED public key ahead of a Solana wallet signature", () => {
    const { pair, publicKey } = solanaFixture(),
      payload = createLinkSigningPayload("proof", SVM),
      rawSignature = nacl.sign.detached(payload, pair.secretKey),
      wireSignature = createLinkSignatureFromRaw(rawSignature, publicKey, SVM)

    expect(wireSignature.type).toBe(KeyType.ED)
    expect(wireSignature.data.length).toBe(96)
    expect(wireSignature.data.array.slice(0, 32)).toEqual(publicKey.data.array)
    expect(wireSignature.data.array.slice(32)).toEqual(rawSignature)
    expect(
      Signature.fromRaw(rawSignature, KeyType.ED, publicKey).verifyMessage(
        Bytes.from(payload),
        publicKey
      )
    ).toBe(true)
  })

  test("rejects public-key curves that do not match the external chain", () => {
    const { publicKey: ethereumPublicKey } = ethereumFixture(),
      { publicKey: solanaPublicKey } = solanaFixture()

    expect(() =>
      assertCreateLinkPublicKeyMatchesChain(solanaPublicKey, EVM)
    ).toThrow("PUB_EM")
    expect(() =>
      assertCreateLinkPublicKeyMatchesChain(ethereumPublicKey, SVM)
    ).toThrow("PUB_ED")
  })

  test("signs through a wallet-neutral signer provider", async () => {
    const { signingKey, publicKey } = ethereumFixture(),
      signer = {
        pubKey: publicKey,
        sign: jest.fn(async (payload: Uint8Array) =>
          signEthereumPayload(signingKey, payload)
        )
      },
      proof = await signCreateLink({
        account: "alice",
        chainKind: EVM,
        signer,
        wireChainId: WIRE_CHAIN_ID,
        nonce: NONCE
      })

    expect(signer.sign).toHaveBeenCalledWith(proof.signingPayload)
    expect(proof.signature).toMatch(/^SIG_EM_/)
    expect(proof.publicKey).toBe(publicKey.toString())
  })
})

describe("Ethereum wallet role proofs", () => {
  test.each(["ethereum2", "eth-main", "1eth", ""])(
    "rejects invalid outpost code %j before requesting a signature",
    async chainCode => {
      const { publicKey } = ethereumFixture(),
        signer = { pubKey: publicKey, sign: jest.fn() }

      await expect(
        signEvmWalletRole({
          wireChainId: WIRE_CHAIN_ID,
          account: "alice",
          chainCode,
          signer,
          nonce: NONCE,
          role: EvmWalletRole.Payout
        })
      ).rejects.toThrow("SlugName.from")
      expect(signer.sign).not.toHaveBeenCalled()
    }
  )

  test("binds the proof to the contract, role, account, outpost, address and nonce", async () => {
    const { signingKey, publicKey } = ethereumFixture()
    const signer = {
      pubKey: publicKey,
      sign: jest.fn(async (payload: Uint8Array) =>
        signEthereumPayload(signingKey, payload)
      )
    }
    const args = {
      wireChainId: WIRE_CHAIN_ID,
      account: "alice",
      chainCode: "ethereum",
      signer,
      nonce: NONCE
    }
    const payout = await signEvmWalletRole({
      ...args,
      role: EvmWalletRole.Payout
    })
    const operator = await signEvmWalletRole({
      ...args,
      role: EvmWalletRole.BatchOperator
    })
    const otherPayout = await signEvmWalletRole({
      ...args,
      wireChainId: OTHER_CHAIN_ID,
      role: EvmWalletRole.Payout
    })
    const ethereumAddress = "1a642f0e3c3af545e7acbd38b07251b3990914f1"
    expect(payout).toMatchObject({
      account: "alice",
      chainCode: "ETHEREUM",
      address: ethereumAddress,
      nonce: NONCE
    })
    const independentPayload = proofPayload(
      keccak256(
        toUtf8Bytes(
          [
            "WIRE Ethereum wallet proof v2",
            WIRE_CHAIN_ID,
            "sysio.synd",
            "setevmpayout",
            "alice",
            "ETHEREUM",
            ethereumAddress,
            NONCE
          ].join("|")
        )
      )
    )
    const operatorPayload = proofPayload(
      keccak256(
        toUtf8Bytes(
          [
            "WIRE Ethereum wallet proof v2",
            WIRE_CHAIN_ID,
            "sysio.opreg",
            "setevmopkey",
            "alice",
            "ETHEREUM",
            ethereumAddress,
            NONCE
          ].join("|")
        )
      )
    )
    expect(signer.sign).toHaveBeenNthCalledWith(2, operatorPayload)
    expect(
      Signature.from(operator.proof).verifyMessage(operatorPayload, publicKey)
    ).toBe(true)
    expect(signer.sign).toHaveBeenNthCalledWith(1, independentPayload)
    expect(
      Signature.from(otherPayout.proof).verifyMessage(
        independentPayload,
        publicKey
      )
    ).toBe(false)
    expect(
      Signature.from(payout.proof).verifyMessage(independentPayload, publicKey)
    ).toBe(true)
    expect(
      Signature.from(operator.proof).verifyMessage(
        independentPayload,
        publicKey
      )
    ).toBe(false)
  })
})
