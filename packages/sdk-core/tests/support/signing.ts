import nacl from "tweetnacl"

import { KeyType } from "@wireio/sdk-core/chain/KeyType"
import { PrivateKey } from "@wireio/sdk-core/chain/PrivateKey"
import { SigningPurpose } from "@wireio/sdk-core/chain/SigningPurpose"

/** Known answers for one key over {@link SigningVectorDigest}. */
export interface SigningVector {
  /** Key that produced the signatures. */
  privateKey: PrivateKey
  /** Its public key. */
  publicKey: string
  /** Signature for each purpose, as libfc writes it. */
  signatures: Record<SigningPurpose, string>
  /** Signature over the digest without the signing text, as libfc writes it. */
  bareDigestSignature: string
}

/** Digest every {@link SigningVectors} entry signs. */
export const SigningVectorDigest =
  "7358248b67726c147e6b100d188dec3b5be0bdc08735378b6146ec0207cf58c4"

/** EIP-191 hash of each purpose's text over {@link SigningVectorDigest}. */
export const SigningVectorEthereumHashes: Record<SigningPurpose, string> = {
  [SigningPurpose.transaction]:
    "0xa3a9918668cd9a2c1fa246c75dd9f88e19a3b88375602cda597d928e55a5df69",
  [SigningPurpose.message]:
    "0x6956a2ba63528fe07255e587a194f89b6e256b87a9b2563c30fccee72fa73d10"
}

/** EM key 0x46 * 32. Signatures generated with ethers `Wallet.signMessage`. */
export const EthereumSigningVector: SigningVector = {
  privateKey: PrivateKey.regenerate(KeyType.EM, new Uint8Array(32).fill(0x46)),
  publicKey:
    "PUB_EM_024bc2a31265153f07e70e0bab08724e6b85e217f8cd628ceb62974247bb493382",
  signatures: {
    [SigningPurpose.transaction]:
      "SIG_EM_0xd962b9cf1af63191b44224bb555cd6d973361648e247ebf2a9bdcad4170dc45e5d6958e0ecc6cc790ee54dbd57afbf26ccf9a99eb8580460669dfce61ff6122f1c",
    [SigningPurpose.message]:
      "SIG_EM_0xef4e7f26570668c7d6fd922c877b7047bcc7f485d9b4a0e75056a01739dc29921e92eca8cf378b35cda2b775f715c6325de003bb38bcdf8ed06cad17faad97181c"
  },
  bareDigestSignature:
    "SIG_EM_0xea0847dc6f2c9a189b85f01e9a1d51931ac92ee381b67641384b52314a803fd5064a69f67b5967f2cac3fa3b9cf3f4f0be9f08e282e0e71ed0ce13d202a892b71b"
}

/** ED seed 0x01..0x20. Signatures generated with tweetnacl. */
export const SolanaSigningVector: SigningVector = {
  privateKey: PrivateKey.regenerate(
    KeyType.ED,
    nacl.sign.keyPair.fromSeed(
      Uint8Array.from({ length: 32 }, (_, index) => index + 1)
    ).secretKey
  ),
  publicKey: "PUB_ED_9C6hybhQ6Aycep9jaUnP6uL9ZYvDjUp1aSkFWPUFJtpj",
  signatures: {
    [SigningPurpose.transaction]:
      "SIG_ED_ivgGc8ismkQ6a83ZZQbDcigJvHZd8vpuDcjDsQUAGXe99tgT2NmHJkiJhAS95BmALusek9M6WMa7ZuyrUgrdYgt1t9cLa45ZahfQByiMsyisZdjHree6t8UJxRSjPvZPgC3",
    [SigningPurpose.message]:
      "SIG_ED_ivgGc8ismkQ6a83ZZQbDcigJvHZd8vpuDcjDsQUAGXeCRVoJ1ewST5DxXTaLCzi3rZwqmEhAXZ491bkFoR4Zku2rLSkGpXc9UpKzHiQXB2xVEkGSNo3LBPhdSdBBapbVUct"
  },
  bareDigestSignature:
    "SIG_ED_ivgGc8ismkQ6a83ZZQbDcigJvHZd8vpuDcjDsQUAGXe8TXxLCdpsEAzpyTjMRWy5dEKXAmCteQk5ZiTPSZqRwH68g4MkgFe5MtaMbv1p5YiwRr2hR5zGMD3PLUQC1eEGBpz"
}

/** Vectors of both key types whose signatures depend on the purpose. */
export const SigningVectors = [EthereumSigningVector, SolanaSigningVector]

/**
 * Convert a signature string written by libfc to the SDK's form: libfc puts
 * `0x` in front of an EM signature's hex, the SDK does not.
 */
export function fromLibfcSignature(signature: string): string {
  return signature.replace(/^SIG_EM_0x/, "SIG_EM_")
}

/** Return the purpose a signature made for `purpose` must not verify for. */
export function otherPurpose(purpose: SigningPurpose): SigningPurpose {
  return Object.values(SigningPurpose).find(value => value !== purpose)
}
