import { match } from "ts-pattern"
import { Base58 } from "../Base58.js"
import { hexToArray, isInstanceOf } from "../Utils.js"

import { getPublic } from "../crypto/GetPublic.js"
import { sharedSecret } from "../crypto/SharedSecret.js"
import { sign } from "../crypto/Sign.js"
import { generate } from "../crypto/Generate.js"

import type { ec as EC } from "elliptic"

import { ethers } from "../EthersCompat.js"

import { Bytes, BytesType } from "./Bytes.js"
import { Checksum256, Checksum256Type } from "./Checksum.js"
import { Checksum512 } from "./Checksum.js"
import { KeyType } from "./KeyType.js"
import { PublicKey } from "./PublicKey.js"
import { Signature } from "./Signature.js"
import { getCurve } from "../crypto/Curves.js"
import { blsEncode, blsDecode } from "../crypto/BLSSerdes.js"
import {
  blsKeyGen,
  blsProofOfPossession,
  skFromLE,
  skToLE
} from "../crypto/BLS.js"

/** The `0x` / `0X` prefix libfc's `trim_hex_prefix` strips from an EM secret. */
const HexPrefixPattern = /^0x/i
/** Hex digits per byte; libfc left-pads an odd-length EM secret to a whole byte. */
const HexDigitsPerByte = 2
/** The digit libfc prepends to an odd-length EM secret. */
const HexPadDigit = "0"

export type PrivateKeyType = PrivateKey | string

export class PrivateKey {
  type: KeyType
  data: Bytes

  /** Create PrivateKey object from representing types. */
  static from(value: PrivateKeyType) {
    if (isInstanceOf(value, PrivateKey)) {
      return value
    } else {
      return this.fromString(value)
    }
  }

  /**
   * Create PrivateKey object from a string representation.
   * Accepts WIF (5...) and Antelope/SYSIO (PVT_...) style private keys.
   */
  static fromString(string: string, ignoreChecksumError = false) {
    try {
      const { type, data } = decodeKey(string)
      return new this(type, data)
    } catch (error: any) {
      error.message = `Invalid private key (${error.message})`

      if (
        ignoreChecksumError &&
        isInstanceOf(error, Base58.DecodingError) &&
        error.code === Base58.ErrorCode.E_CHECKSUM
      ) {
        // Only K1/R1 strings carry a checksum.
        const type = string.startsWith("PVT_R1") ? KeyType.R1 : KeyType.K1
        const data = new Bytes(error.info.data)

        if (data.length === 33) {
          data.dropFirst()
        }

        data.zeropad(32, true)
        return new this(type, data)
      }

      throw error
    }
  }
  /**
   * Create PrivateKey object from elliptic key pair.
   * @param privKey - Elliptic key pair.
   * @param keyType - Key type.
   * @param _ec - Optional curve parameter, retained for the existing call signature.
   * @returns PrivateKey object.
   */
  static fromElliptic(
    privKey: EC.KeyPair,
    keyType: KeyType,
    _ec?: EC
  ): PrivateKey {
    return new PrivateKey(
      keyType,
      new Bytes(
        new Uint8Array(privKey.getPrivate().toArrayLike(Array as any, "be", 32))
      )
    )
  }

  /**
   * Create PrivateKey object from mnemonic phrase.
   * @param phrase - Mnemonic phrase.
   * @returns PrivateKey object.
   */
  static fromMnemonic(phrase: Array<string> | string) {
    const p = Array.isArray(phrase) ? phrase.join(" ") : phrase
    const wallet = ethers.Wallet.fromMnemonic(p)
    const privateKey = new PrivateKey(
      KeyType.K1,
      new Bytes(hexToArray(wallet.privateKey.slice(2)))
    )

    return {
      username: "",
      address: wallet.address,
      private_key: privateKey
    }
  }

  /**
   * Generate new PrivateKey.
   */
  static generate(type: KeyType) {
    return new PrivateKey(KeyType.from(type), new Bytes(generate(type)))
  }

  /**
   * Regenerate PrivateKey from seed.
   *
   * @param type - Key type.
   * @param seed - Key data.
   */
  static regenerate(type: KeyType, seed: Bytes | ArrayLike<number>) {
    if (type === KeyType.BLS) {
      //const seed = sha256("wire")
      let seedData: Uint8Array
      if (seed instanceof Bytes) seedData = seed.array
      else if (seed instanceof Uint8Array) seedData = seed
      else seedData = new Uint8Array(seed)

      const skBE = blsKeyGen(seedData)
      const skLE = skToLE(skBE)
      return new PrivateKey(KeyType.BLS, new Bytes(skLE))
    }
    const data = Bytes.from(seed)

    return new PrivateKey(type, data)
  }

  /** @internal */
  constructor(type: KeyType, data: Bytes) {
    if (
      (type === KeyType.K1 ||
        type === KeyType.R1 ||
        type === KeyType.EM ||
        type === KeyType.BLS) &&
      data.length !== 32
    ) {
      throw new Error("Invalid private key length")
    }

    if (type === KeyType.ED && data.length !== 64) {
      throw new Error("Invalid private key length for ED25519")
    }

    this.type = type
    this.data = data
  }

  get proofOfPossessionData(): Uint8Array {
    if (this.type === KeyType.BLS) {
      const skBE = skFromLE(this.data.array)
      return blsProofOfPossession(skBE)
    }
    throw new Error("Proof of possession is only available for BLS keys")
  }

  get proofOfPossessionString(): string {
    if (this.type === KeyType.BLS) {
      return "SIG_BLS_" + blsEncode(this.proofOfPossessionData)
    }
    throw new Error("Proof of possession is only available for BLS keys")
  }

  get proofOfPossessionSignature(): Signature {
    if (this.type === KeyType.BLS) {
      return Signature.from(this.proofOfPossessionString)
    }
    throw new Error("Proof of possession is only available for BLS keys")
  }

  /**
   * Sign a raw message with this key's native message-signing domain.
   * ED25519/BLS sign the raw bytes, EM signs an EIP-191 personal message,
   * and K1/R1 sign the SHA-256 digest.
   */
  signMessage(message: BytesType) {
    const raw = Bytes.from(message).array

    if (this.type === KeyType.ED || this.type === KeyType.BLS) {
      return Signature.from(sign(this.data.array, raw, this.type))
    }

    if (this.type === KeyType.EM) {
      return Signature.from(sign(this.data.array, raw, this.type))
    }

    // K1/R1: hash first
    return this.signDigest(Checksum256.hash(message))
  }

  /** Sign a 32-byte digest with this key's native digest-signing domain. */
  signDigest(digest: Checksum256Type) {
    digest = Checksum256.from(digest)
    const message =
      this.type === KeyType.ED
        ? Bytes.from(digest.hexString, "utf8").array
        : digest.array
    return Signature.from(sign(this.data.array, message, this.type))
  }

  /**
   * Derive the shared secret between this private key and given public key.
   */
  sharedSecret(publicKey: PublicKey) {
    const shared = sharedSecret(
      this.data.array,
      publicKey.data.array,
      this.type
    )
    return Checksum512.hash(shared)
  }

  /**
   * Get the corresponding public key.
   */
  toPublic() {
    const compressed = getPublic(this.data.array, this.type)
    return PublicKey.from({ compressed, type: this.type })
  }

  /**
   * Return WIF representation of this private key.
   */
  toWif() {
    if (this.type !== KeyType.K1 && this.type !== KeyType.EM) {
      throw new Error("Unable to generate WIF for non-k1/em key")
    }

    return Base58.encodeCheck(Bytes.from([0x80]).appending(this.data))
  }

  toElliptic(): EC.KeyPair {
    if (this.type === KeyType.BLS) {
      throw new Error("BLS keys are not elliptic curve keys")
    }
    const ec = getCurve(this.type)
    return ec.keyFromPrivate(this.data.array)
  }

  /**
   * Return the key as `PVT_<type>_<payload>`, the form libfc's `private_key::to_string` writes:
   * base58check for K1/R1, `0x` hex for EM, plain base58 of the 64-byte secret for ED, and
   * the BLS encoding for BLS.
   */
  toString() {
    return match(this.type)
      .with(KeyType.BLS, () => `PVT_BLS_${blsEncode(this.data.array)}`)
      .with(
        KeyType.EM,
        KeyType.ED,
        () => `PVT_${this.type}_${this.toNativeString()}`
      )
      .otherwise(
        () =>
          `PVT_${this.type}_${Base58.encodeRipemd160Check(this.data, this.type)}`
      )
  }

  /**
   * Return the private key in the native format expected by the
   * signature_provider_manager_plugin's KEY: spec.
   *
   * - K1/R1: WIF string
   * - EM (Ethereum): hex string (0x-prefixed)
   * - ED (Solana): raw base58 of the 64-byte secret key
   * - BLS: PVT_BLS_... encoded string
   */
  toNativeString(): string {
    return match(this.type)
      .with(KeyType.K1, KeyType.R1, () => this.toWif())
      .with(KeyType.EM, () => "0x" + this.data.hexString)
      .with(KeyType.ED, () => Base58.encode(this.data))
      .with(KeyType.BLS, () => `PVT_BLS_${blsEncode(this.data.array)}`)
      .otherwise(() => this.toString())
  }

  toJSON() {
    return this.toString()
  }
}

/** @internal */
function decodeKey(value: string) {
  const type = typeof value

  if (type !== "string") {
    throw new Error(`Expected string, got ${type}`)
  }

  if (value.startsWith("PVT_")) {
    // Antelope/SYSIO format. Split on the FIRST TWO underscores only — never
    // `split("_")` with a 3-part check: a BLS payload is base64url, whose
    // alphabet INCLUDES "_", so ~50% of `PVT_BLS_…` keys carry one and would be
    // rejected as "Invalid PVT format" despite being perfectly valid. This
    // mirrors `PublicKey.from`, which has always parsed it this way.
    const firstUnderscore = value.indexOf("_"),
      secondUnderscore = value.indexOf("_", firstUnderscore + 1)

    if (firstUnderscore === -1 || secondUnderscore === -1) {
      throw new Error("Invalid PVT format")
    }

    const typeString = value.substring(firstUnderscore + 1, secondUnderscore),
      payload = value.substring(secondUnderscore + 1),
      type = KeyType.from(typeString)

    if (type === KeyType.BLS) {
      const data = new Bytes(blsDecode(payload, 32))
      return { type, data }
    }

    // The payloads libfc's `private_key::from_string` parses: EM is hex with an
    // optional 0x/0X, ED is base58 of the 64-byte secret, K1/R1 are base58check.
    const data = match(type)
      .with(KeyType.EM, () => decodeKeyEM(payload))
      .with(KeyType.ED, () => Base58.decode(payload))
      .with(KeyType.K1, KeyType.R1, () =>
        Base58.decodeRipemd160Check(payload, 32, type)
      )
      .otherwise(() => {
        throw new Error(`Unsupported private key type ${type}`)
      })
    return { type, data }
  } else {
    // WIF format
    const type = KeyType.K1
    const data = Base58.decodeCheck(value)

    if (data.array[0] !== 0x80) {
      throw new Error("Invalid WIF")
    }

    return { type, data: data.droppingFirst() }
  }
}

/**
 * Decode a `PVT_EM_` payload as libfc's `to_em_private_key` does: strip an optional `0x`/`0X`
 * prefix, left-pad an odd digit count with one `0`, then decode the hex. The constructor
 * enforces the 32-byte length.
 *
 * @internal
 */
function decodeKeyEM(payload: string): Bytes {
  const hex = payload.replace(HexPrefixPattern, ""),
    paddedLength = Math.ceil(hex.length / HexDigitsPerByte) * HexDigitsPerByte

  return new Bytes(hexToArray(hex.padStart(paddedLength, HexPadDigit)))
}
