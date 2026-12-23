import { match } from "ts-pattern"

import { Bytes } from "./Bytes.js"
import { Checksum256, Checksum256Type } from "./Checksum.js"
import { KeyType } from "./KeyType.js"

/**
 * What a digest is signed for. EM and ED keys sign a text that names the
 * purpose, so a signature verifies only for the purpose it was made for. Other
 * key types sign the digest itself and ignore the purpose.
 */
export enum SigningPurpose {
  /** The signing digest of a WIRE transaction. */
  transaction = "transaction",
  /** Every other digest, such as link and wallet role proofs. */
  message = "message"
}

/**
 * Return the ASCII text an EM or ED key signs for a digest: a line naming WIRE
 * and the purpose, then the digest as 64 lowercase hex characters, with no
 * trailing newline.
 *
 * @param purpose What the digest is signed for.
 * @param digest 32-byte digest.
 * @returns The text to sign.
 */
export function signingText(
  purpose: SigningPurpose,
  digest: Checksum256Type
): string {
  const heading = match(purpose)
    .with(SigningPurpose.transaction, () => "WIRE transaction")
    .with(SigningPurpose.message, () => "WIRE message")
    .exhaustive()

  return `${heading}\n${Checksum256.from(digest).hexString}`
}

/**
 * Return the bytes a key signs for a digest: the {@link signingText} for EM and
 * ED keys, the digest itself for every other key type. An EM key signs these
 * bytes as an EIP-191 message.
 *
 * @param purpose What the digest is signed for.
 * @param digest 32-byte digest.
 * @param keyType Type of the signing key. Omit to get the digest itself.
 * @returns The payload to hand to the signing key.
 */
export function signingPayload(
  purpose: SigningPurpose,
  digest: Checksum256Type,
  keyType?: KeyType
): Uint8Array {
  return match(keyType)
    .with(
      KeyType.EM,
      KeyType.ED,
      () => Bytes.from(signingText(purpose, digest), "utf8").array
    )
    .otherwise(() => Checksum256.from(digest).array)
}
