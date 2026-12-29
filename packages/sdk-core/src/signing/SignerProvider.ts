import lodash from "lodash"
import { Option } from "@3fv/prelude-ts"
import { match } from "ts-pattern"
import { ethers } from "../EthersCompat.js"
import { PrivateKey, type PrivateKeyType } from "../chain/PrivateKey.js"
import { KeyType } from "../chain/KeyType.js"
import { PublicKey } from "../chain/PublicKey.js"
import { SigningPurpose } from "../chain/SigningPurpose.js"
import { hexToArray } from "../Utils.js"

/** Preserve the identity function from the CommonJS package export. */
const { identity } = lodash

export interface SignerProvider {
  /**
   * Public key of the signer in wire format
   */
  pubKey: PublicKey

  /**
   * Sign an arbitrary message payload.
   * Returns raw sig bytes as Uint8Array.
   */
  sign(msg: string | Uint8Array): Promise<Uint8Array>
}

const toMessageBytes = (
  msg: string | Uint8Array,
  mapStringValue: (value: string) => Uint8Array
) => {
  return Option.of(msg)
    .filter((value): value is string => typeof value === "string")
    .map(mapStringValue)
    .match({
      None: () => (msg instanceof Uint8Array ? msg : undefined),
      Some: identity
    })
}

/**
 * Create an Ethereum signer provider.
 * @param signer The ethers.js JsonRpcSigner instance.
 * @param pubKey The public key of the signer.
 * @returns A SignerProvider for Ethereum signing.
 */
export const createEmSigner = (
  signer: ethers.providers.JsonRpcSigner,
  pubKey: PublicKey
): SignerProvider => {
  return {
    pubKey,
    async sign(msg) {
      const msgBytes = toMessageBytes(msg, ethers.utils.toUtf8Bytes)

      const sigHex = await signer.signMessage(msgBytes)
      const sigBytes = ethers.utils.arrayify(sigHex)
      return sigBytes
    }
  }
}

/**
 * Create an ED25519 signer provider.
 * @param adapter The Phantom adapter for signing messages.
 * @param pubKey The public key of the signer.
 * @returns A SignerProvider for ED25519 signing.
 */
export const createEdSigner = (
  adapter: SupportedAdapters,
  pubKey: PublicKey
): SignerProvider => {
  return {
    pubKey,
    async sign(msg) {
      const msgBytes = toMessageBytes(msg, value =>
        new TextEncoder().encode(value)
      )

      const sigBytes = await adapter.signMessage(msgBytes)
      return sigBytes
    }
  }
}

/**
 * Create a local-key signer provider for K1, R1, EM or ED keys.
 *
 * This signer expects a prepared payload, such as
 * `transaction.signingDigest(chainId, keyType).msgBytes`, and does not hash or
 * label it. EM signs the given bytes as an EIP-191 message and ED signs them
 * directly, as an external wallet does; K1 and R1 sign a 32-byte digest.
 *
 * ED returns `[public key||signature]`. Other curves return raw `[r||s||v]`
 * format so callers can pass them into `Signature.fromRaw(...)` without
 * additional conversion.
 *
 * @param privateKey Private key in any supported `PrivateKeyType` representation.
 * @returns A `SignerProvider` for local-key signing.
 */
export function createClassicSigner(
  privateKey: PrivateKeyType
): SignerProvider {
  const privKey = PrivateKey.from(privateKey)

  return {
    pubKey: privKey.toPublic(),
    async sign(msg) {
      const payload = toMessageBytes(msg, hexToArray)
      const signature = match(privKey.type)
        .with(KeyType.EM, KeyType.ED, () => privKey.signMessage(payload))
        // K1 and R1 ignore the purpose.
        .otherwise(() =>
          privKey.signDigest(payload, SigningPurpose.transaction)
        )
      return hexToArray(signature.toHex().slice(2))
    }
  }
}

/** @Internal */
interface SupportedAdapters {
  // Placeholder for solana adapter type
  signMessage: (msg: Uint8Array) => Promise<Uint8Array>
}
