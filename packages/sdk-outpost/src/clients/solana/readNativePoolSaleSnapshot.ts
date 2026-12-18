import { BorshAccountsCoder, type IdlAccounts } from "@coral-xyz/anchor"
import {
  getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID,
  unpackAccount,
  unpackMint
} from "@solana/spl-token"
import {
  PublicKey,
  type SimulatedTransactionAccountInfo,
  SYSVAR_RENT_PUBKEY,
  SystemProgram,
  TransactionMessage,
  VersionedTransaction
} from "@solana/web3.js"

import {
  type LiqSwap,
  liqSwapIdl
} from "@wireio/outpost-solana-artifacts-v0-6-0-preview-2"

import { NativePoolName } from "../../deployments/index.js"
import type { SolanaSaleSnapshot } from "../../quotes/createSolanaSalePricing.js"
import { SolanaSeeds, solanaProgramAddress } from "./Addresses.js"
import type { SolanaOutpostClient } from "./SolanaOutpostClient.js"

const AccountStorageOverhead = 128n,
  ShareDecimals = 9,
  PoolSeed = "pool",
  NativeVaultSeed = "native",
  ShareMintSeed = "lp_mint",
  SysvarOwner = new PublicKey("Sysvar1111111111111111111111111111111111111"),
  PoolCoder = new BorshAccountsCoder(liqSwapIdl)

function decodeAccount(account: SimulatedTransactionAccountInfo) {
  if (!account || account.executable || account.data[1] !== "base64")
    throw new Error("Invalid or missing simulated pool account")
  return {
    ...account,
    owner: new PublicKey(account.owner),
    data: Buffer.from(account.data[0], "base64")
  }
}

// The Rent sysvar starts with lamports per byte-year (u64) and exemption threshold (f64).
function vaultRent(data: Buffer): bigint {
  const bytes = data.readBigUInt64LE() * AccountStorageOverhead,
    threshold = data.readDoubleLE(BigUint64Array.BYTES_PER_ELEMENT),
    minimum = Math.trunc(Number(bytes) * threshold)
  if (!Number.isSafeInteger(minimum) || minimum <= 0)
    throw new Error("Invalid native vault rent")
  return BigInt(minimum)
}

/** Read the vault after the same claim_rewards instruction used by liq-swap settlement. */
export async function readNativePoolSaleSnapshot(
  client: SolanaOutpostClient,
  authority: PublicKey,
  recipient?: PublicKey
) {
  const program = new PublicKey(
      client.profile.solana.programs[NativePoolName.liqSwap].address
    ),
    pool = solanaProgramAddress(program, PoolSeed, authority.toBuffer()),
    vault = solanaProgramAddress(program, NativeVaultSeed, pool.toBuffer()),
    shares = solanaProgramAddress(program, ShareMintSeed, pool.toBuffer()),
    { syndication, provider } = client,
    core = syndication.program,
    {
      liqsolMint,
      bucketAuthority,
      bucketTokenAccount,
      bucketUserRecord,
      distributionState,
      extraAccountMetaList,
      transferHookProgram
    } = syndication.addresses(authority),
    userAta = getAssociatedTokenAddressSync(
      liqsolMint,
      vault,
      true,
      TOKEN_2022_PROGRAM_ID
    ),
    claim = await core.methods
      .claimRewards()
      .accountsStrict({
        user: vault,
        userAta,
        userRecord: solanaProgramAddress(
          core.programId,
          SolanaSeeds.userRecord,
          userAta.toBuffer()
        ),
        bucketUserRecord,
        distributionState,
        extraAccountMetaList,
        liqsolCoreProgram: core.programId,
        transferHookProgram,
        liqsolMint,
        bucketAuthority,
        bucketTokenAccount,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        systemProgram: SystemProgram.programId
      })
      .instruction(),
    // A simulated fee debit must never reduce the observed native vault.
    message = new TransactionMessage({
      payerKey: authority,
      recentBlockhash: PublicKey.default.toBase58(),
      instructions: [claim]
    }),
    addresses = [pool, vault, shares, userAta, SYSVAR_RENT_PUBKEY].map(String),
    poolAccountCount = addresses.length
  if (recipient) {
    // The simulated payer is debited fees and the vault is the payout source.
    if (recipient.equals(authority) || recipient.equals(vault))
      throw new Error(
        "The recipient cannot be the simulation payer or pool vault"
      )
    addresses.push(recipient.toBase58())
  }
  const { context, value } = await provider.connection.simulateTransaction(
    new VersionedTransaction(message.compileToV0Message()),
    {
      commitment: provider.opts.commitment,
      replaceRecentBlockhash: true,
      sigVerify: false,
      accounts: { encoding: "base64", addresses }
    }
  )

  if (value.err || value.accounts?.length !== addresses.length)
    throw new Error(
      `Incomplete pool simulation at slot ${context.slot}: ${JSON.stringify(value.err)}`
    )
  const [state, native, mint, liquid, rent] = value.accounts
      .slice(0, poolAccountCount)
      .map(decodeAccount),
    settings = PoolCoder.decode<IdlAccounts<LiqSwap>["pool"]>(
      "pool",
      state.data
    ),
    supply = unpackMint(shares, mint),
    balance = unpackAccount(userAta, liquid, TOKEN_2022_PROGRAM_ID)
  if (
    !Number.isSafeInteger(context.slot) ||
    context.slot < 0 ||
    !rent.owner.equals(SysvarOwner) ||
    !state.owner.equals(program) ||
    !settings.authority.equals(authority) ||
    !native.owner.equals(SystemProgram.programId) ||
    native.data.length !== 0 ||
    !Number.isSafeInteger(native.lamports) ||
    native.lamports < 0 ||
    !supply.isInitialized ||
    !supply.mintAuthority?.equals(pool) ||
    supply.decimals !== ShareDecimals ||
    !balance.isInitialized ||
    balance.isFrozen ||
    !balance.owner.equals(vault) ||
    !balance.mint.equals(liqsolMint)
  )
    throw new Error("Invalid native pool identity or reserves")

  const snapshot: Omit<SolanaSaleSnapshot, "recipientLamports"> = {
    slot: context.slot,
    closed: settings.closed,
    feeBps: settings.feeBps,
    nativeVaultLamports: BigInt(native.lamports),
    rentExemptMinimum: vaultRent(rent.data),
    postYieldLiq: balance.amount,
    shares: supply.supply
  }
  if (!recipient) return snapshot

  // A missing payout account says nothing about the pool's reserves.
  const owner = value.accounts[poolAccountCount]
  if (
    !owner ||
    owner.executable ||
    owner.owner !== SystemProgram.programId.toBase58() ||
    owner.data?.[1] !== "base64" ||
    !Number.isSafeInteger(owner.lamports) ||
    owner.lamports < 0
  )
    throw new Error("Invalid Solana payout recipient or balance")
  return { ...snapshot, recipientLamports: BigInt(owner.lamports) }
}
