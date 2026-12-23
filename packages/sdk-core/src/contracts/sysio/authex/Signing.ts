import { ethers } from "../../../EthersCompat.js"
import { SlugName } from "../../../SlugName.js"

import { Checksum256, type Checksum256Type } from "../../../chain/Checksum.js"
import { KeyType } from "../../../chain/KeyType.js"
import { Name, type NameType } from "../../../chain/Name.js"
import { PublicKey, type PublicKeyType } from "../../../chain/PublicKey.js"
import { Signature } from "../../../chain/Signature.js"
import {
  signingPayload,
  SigningPurpose
} from "../../../chain/SigningPurpose.js"
import type { SignerProvider } from "../../../signing/SignerProvider.js"
import type * as SysioContracts from "../../../types/SysioContractTypes.js"
import {
  SysioAuthexChainkind,
  SysioContractDefinitions,
  SysioContractName
} from "../../../types/SysioContractTypes.js"

import {
  AUTHEX_CREATE_LINK_AUTH_SUFFIX,
  SOLANA_DIGEST_PRINTABLE_MIN,
  SOLANA_DIGEST_PRINTABLE_RANGE
} from "./Constants.js"
import type {
  AuthexSupportedLinkChainKind,
  PreparedCreateLink,
  PrepareCreateLinkOptions,
  SignedCreateLinkProof
} from "./Types.js"

/** Returns true when the chain kind can be created by the user-facing link flow. */
export function isSupportedCreateLinkChainKind(
  chainKind: SysioContracts.SysioAuthexChainkind
): chainKind is AuthexSupportedLinkChainKind {
  return (
    chainKind === SysioAuthexChainkind.CHAIN_KIND_EVM ||
    chainKind === SysioAuthexChainkind.CHAIN_KIND_SVM
  )
}

/** Normalizes and validates a user-facing create-link chain kind. */
export function assertSupportedCreateLinkChainKind(
  chainKind: SysioContracts.SysioAuthexChainkind
): AuthexSupportedLinkChainKind {
  if (!isSupportedCreateLinkChainKind(chainKind)) {
    throw new Error("AuthEx create-link supports only EVM(2) and SVM(3).")
  }

  return chainKind
}

/** Builds the exact `sysio.authex::createlink` message before chain-specific hashing. */
export function buildCreateLinkMessage(
  publicKey: PublicKeyType,
  account: NameType,
  chainKind: SysioContracts.SysioAuthexChainkind,
  nonce: number,
  wireChainId: Checksum256Type
): string {
  return [
    PublicKey.from(publicKey).toString(),
    Name.from(account).toString(),
    assertSupportedCreateLinkChainKind(chainKind),
    nonce,
    Checksum256.from(wireChainId).toString(),
    AUTHEX_CREATE_LINK_AUTH_SUFFIX
  ].join("|")
}

/** Validates that the supplied public key curve matches the link chain kind. */
export function assertCreateLinkPublicKeyMatchesChain(
  publicKey: PublicKey,
  chainKind: AuthexSupportedLinkChainKind
): void {
  if (
    chainKind === SysioAuthexChainkind.CHAIN_KIND_EVM &&
    publicKey.type !== KeyType.EM
  ) {
    throw new Error("EVM AuthEx links require a PUB_EM public key.")
  }

  if (
    chainKind === SysioAuthexChainkind.CHAIN_KIND_SVM &&
    publicKey.type !== KeyType.ED
  ) {
    throw new Error("SVM AuthEx links require a PUB_ED public key.")
  }
}

/**
 * Returns the byte payload the external wallet signs for a proof message: the
 * {@link SigningPurpose.message} text over the message's digest. The digest is
 * keccak256 for EVM, and sha256 mapped into printable ASCII for SVM.
 */
export function createLinkSigningPayload(
  message: string,
  chainKind: AuthexSupportedLinkChainKind
): Uint8Array {
  if (chainKind === SysioAuthexChainkind.CHAIN_KIND_EVM) {
    return signingPayload(
      SigningPurpose.message,
      ethers.utils.arrayify(
        ethers.utils.keccak256(ethers.utils.toUtf8Bytes(message))
      ),
      KeyType.EM
    )
  }

  const hashBytes = ethers.utils.arrayify(
      ethers.utils.sha256(ethers.utils.toUtf8Bytes(message))
    ),
    mapped = new Uint8Array(hashBytes.length)

  hashBytes.forEach((byte, index) => {
    mapped[index] =
      SOLANA_DIGEST_PRINTABLE_MIN + (byte % SOLANA_DIGEST_PRINTABLE_RANGE)
  })

  return signingPayload(SigningPurpose.message, mapped, KeyType.ED)
}

/** Prepares create-link message and wallet-signing payload without signing it. */
export function prepareCreateLink(
  options: PrepareCreateLinkOptions
): PreparedCreateLink {
  const { nonce = Date.now() } = options
  const chainKind = assertSupportedCreateLinkChainKind(options.chainKind),
    publicKey = PublicKey.from(options.publicKey),
    account = Name.from(options.account).toString(),
    wireChainId = Checksum256.from(options.wireChainId).toString()

  assertCreateLinkPublicKeyMatchesChain(publicKey, chainKind)

  const publicKeyString = publicKey.toString(),
    message = buildCreateLinkMessage(
      publicKeyString,
      account,
      chainKind,
      nonce,
      wireChainId
    )

  return {
    account,
    chainKind,
    publicKey: publicKeyString,
    nonce,
    wireChainId,
    message,
    signingPayload: createLinkSigningPayload(message, chainKind)
  }
}

/** Converts an external-wallet raw signature into the Wire signature expected by AuthEx. */
export function createLinkSignatureFromRaw(
  rawSignature: Uint8Array,
  publicKey: PublicKeyType,
  chainKind: AuthexSupportedLinkChainKind
): Signature {
  const key = PublicKey.from(publicKey)

  assertCreateLinkPublicKeyMatchesChain(key, chainKind)

  if (chainKind === SysioAuthexChainkind.CHAIN_KIND_EVM) {
    return Signature.fromRaw(rawSignature, KeyType.EM)
  }

  return Signature.fromRaw(rawSignature, KeyType.ED, key)
}

/** Options for {@link signCreateLink} — the create-link inputs plus the external signer. */
export interface SignCreateLinkOptions extends Omit<
  PrepareCreateLinkOptions,
  "publicKey"
> {
  signer: SignerProvider
  publicKey?: PublicKeyType
}

/** Signs the create-link proof with the supplied external-wallet signer. */
export async function signCreateLink(
  options: SignCreateLinkOptions
): Promise<SignedCreateLinkProof> {
  const prepared = prepareCreateLink({
      account: options.account,
      chainKind: options.chainKind,
      publicKey: options.publicKey || options.signer.pubKey,
      nonce: options.nonce,
      wireChainId: options.wireChainId
    }),
    signature = createLinkSignatureFromRaw(
      await options.signer.sign(prepared.signingPayload),
      prepared.publicKey,
      prepared.chainKind
    )

  return {
    ...prepared,
    signature: signature.toString()
  }
}

/** Ethereum wallet roles whose proofs cannot be reused as each other. */
export enum EvmWalletRole {
  /** Authorizes a withdrawal destination on the Ethereum outpost. */
  Payout = "Payout",
  /** Authorizes an Ethereum signer for a batch operator. */
  BatchOperator = "BatchOperator"
}

const evmRoleActions = {
  [EvmWalletRole.Payout]: {
    contract: SysioContractDefinitions[SysioContractName.synd].account,
    action: "setevmpayout"
  },
  [EvmWalletRole.BatchOperator]: {
    contract: SysioContractDefinitions[SysioContractName.opreg].account,
    action: "setevmopkey"
  }
} as const

/** Parameters for an Ethereum role proof bound to a WIRE account and deployment. */
export interface SignEvmWalletRoleOptions {
  /** WIRE account assigning the Ethereum role. */
  account: NameType
  /** Target Ethereum outpost's chain code. */
  chainCode: string
  /** Genesis chain ID of the WIRE deployment verifying the proof. */
  wireChainId: Checksum256Type
  /** Role assigned to the Ethereum signer. */
  role: EvmWalletRole
  /** Ethereum signer whose address the proof assigns. */
  signer: SignerProvider
  /** Millisecond nonce. Defaults to `Date.now()`. */
  nonce?: number
}

/** Signs an Ethereum destination or operator assignment for one WIRE account and outpost. */
export async function signEvmWalletRole(options: SignEvmWalletRoleOptions) {
  const { role, signer, nonce = Date.now() } = options
  const account = Name.from(options.account).toString(),
    chainCode = SlugName.toString(
      SlugName.from(options.chainCode.trim().toUpperCase())
    ),
    { contract, action } = evmRoleActions[role]
  if (!account) {
    throw new Error("A WIRE account is required.")
  }
  if (
    signer.pubKey.type !== KeyType.EM ||
    !Number.isSafeInteger(nonce) ||
    nonce < 0
  ) {
    throw new Error(
      "An Ethereum signer and a valid millisecond nonce are required."
    )
  }

  const address = ethers.utils
    .computeAddress(ethers.utils.hexlify(signer.pubKey.data.array))
    .slice(2)
    .toLowerCase()
  const message = [
    "WIRE Ethereum wallet proof v2",
    Checksum256.from(options.wireChainId).toString(),
    contract,
    action,
    account,
    chainCode,
    address,
    nonce
  ].join("|")
  const payload = createLinkSigningPayload(
    message,
    SysioAuthexChainkind.CHAIN_KIND_EVM
  )
  const proof = Signature.fromRaw(
    await signer.sign(payload),
    KeyType.EM
  ).toString()
  return { account, chainCode, address, proof, nonce }
}
