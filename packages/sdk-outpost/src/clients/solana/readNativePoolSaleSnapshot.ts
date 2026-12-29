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
  StakeProgram,
  TransactionMessage,
  VersionedTransaction
} from "@solana/web3.js"

import {
  type LiqSwap,
  type LiqsolCore,
  liqSwapIdl
} from "@wireio/outpost-solana-artifacts-v0-6-0-preview-3"

import { decodeDepositPricing } from "./SolanaSyndicationClient.js"
import { priceSolanaAcquisition } from "../../quotes/priceSolanaAcquisition.js"
import { NativePoolName } from "../../deployments/index.js"
import type { SolanaSaleSnapshot } from "../../quotes/createSolanaSalePricing.js"
import { SolanaSeeds, solanaProgramAddress } from "./Addresses.js"
import type { SolanaOutpostClient } from "./SolanaOutpostClient.js"

const EpochRewards = new PublicKey(
    "SysvarEpochRewards1111111111111111111111111"
  ),
  EpochActiveOffset = 80,
  LiquidDecimals = 9,
  AccountStorageOverhead = 128n,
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
  recipient?: PublicKey,
  simulationFeePayer = authority
) {
  const { snapshot } = await simulatePool(
    client,
    authority,
    simulationFeePayer,
    recipient
  )
  return snapshot
}

/**
 * Compare staking and purchase for a fresh account at one slot.
 * Supply a funded public key for the unsigned simulation, independent of pool identity.
 */
export async function quoteSolanaAcquisition(
  client: SolanaOutpostClient,
  authority: PublicKey,
  budget: bigint,
  simulationFeePayer: PublicKey
) {
  const quoter = client.nativePool,
    { snapshot, conversion } = await simulatePool(
      client,
      authority,
      simulationFeePayer,
      undefined,
      true
    )
  if (!conversion) throw new Error("Missing conversion snapshot")
  return {
    slot: snapshot.slot,
    minimumDeposit: conversion.pricing.minUserDeposit,
    quote: priceSolanaAcquisition(quoter, budget, snapshot, conversion)
  }
}

/** Keep simulated fees out of the observed vault and recipient balances. */
async function simulatePool(
  client: SolanaOutpostClient,
  authority: PublicKey,
  simulationFeePayer: PublicKey,
  recipient?: PublicKey,
  buying = false
) {
  const program = new PublicKey(
      client.profile.solana.programs[NativePoolName.liqSwap].address
    ),
    pool = solanaProgramAddress(program, PoolSeed, authority.toBuffer()),
    vault = solanaProgramAddress(program, NativeVaultSeed, pool.toBuffer())
  if (!simulationFeePayer)
    throw new Error("Missing Solana simulation fee payer")
  if (simulationFeePayer.equals(vault))
    throw new Error("The pool vault cannot be the simulation payer")
  if (recipient?.equals(simulationFeePayer) || recipient?.equals(vault))
    throw new Error(
      "The recipient cannot be the simulation payer or pool vault"
    )

  const shares = solanaProgramAddress(program, ShareMintSeed, pool.toBuffer()),
    { syndication, provider } = client,
    core = syndication.program,
    {
      globalConfig,
      payRateHistory,
      reservePool,
      payoutState,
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
    poolRecord = solanaProgramAddress(
      core.programId,
      SolanaSeeds.userRecord,
      userAta.toBuffer()
    ),
    claim = await core.methods
      .claimRewards()
      .accountsStrict({
        user: vault,
        userAta,
        userRecord: poolRecord,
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
    message = new TransactionMessage({
      payerKey: simulationFeePayer,
      recentBlockhash: PublicKey.default.toBase58(),
      instructions: [claim]
    }),
    addresses = [pool, vault, shares, userAta, SYSVAR_RENT_PUBKEY].map(String),
    poolAccountCount = addresses.length
  if (buying)
    addresses.push(
      ...[
        globalConfig,
        payRateHistory,
        reservePool,
        liqsolMint,
        bucketTokenAccount,
        payoutState,
        distributionState,
        poolRecord,
        EpochRewards
      ].map(String)
    )
  if (recipient) addresses.push(recipient.toBase58())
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
  if (buying) {
    const [
        config,
        history,
        reserve,
        token,
        bucket,
        payout,
        distribution,
        record,
        epoch
      ] = value.accounts.slice(poolAccountCount),
      owned = (account: SimulatedTransactionAccountInfo, role: string) => {
        if (!account || account.owner !== core.programId.toBase58())
          throw new Error(`Missing or invalid Solana ${role}`)
        return decodeAccount(account).data
      },
      decode = <K extends keyof IdlAccounts<LiqsolCore>>(
        role: K,
        account: SimulatedTransactionAccountInfo
      ) =>
        core.coder.accounts.decode<IdlAccounts<LiqsolCore>[K]>(
          role,
          owned(account, role)
        ),
      pricing = decodeDepositPricing(
        core,
        context.slot,
        owned(config, "globalConfig"),
        owned(history, "payRateHistory")
      ),
      fees = decode("payoutState", payout),
      rewards = decode("distributionState", distribution),
      holder = decode("userRecord", record)
    if (!token) throw new Error("Missing liqSOL mint")
    if (!bucket) throw new Error("Missing liqSOL fee bucket")
    const coin = unpackMint(
        liqsolMint,
        decodeAccount(token),
        TOKEN_2022_PROGRAM_ID
      ),
      inventory = unpackAccount(
        bucketTokenAccount,
        decodeAccount(bucket),
        TOKEN_2022_PROGRAM_ID
      )
    if (
      !coin.isInitialized ||
      coin.decimals !== LiquidDecimals ||
      !inventory.isInitialized ||
      inventory.isFrozen ||
      !inventory.owner.equals(bucketAuthority) ||
      !inventory.mint.equals(liqsolMint)
    )
      throw new Error("Invalid liqSOL mint or fee bucket")
    if (
      !reserve ||
      reserve.owner !== StakeProgram.programId.toBase58() ||
      reserve.executable ||
      !Number.isSafeInteger(reserve.lamports) ||
      reserve.lamports < 0
    )
      throw new Error("Missing or invalid stake reserve")
    // Bincode EpochRewards.active follows the two u64 counters, hash, u128 points and two reward counters.
    // Core treats an absent sysvar as inactive. A malformed record is never evidence of absence.
    const epochInfo = epoch === null ? null : decodeAccount(epoch)
    if (
      epochInfo &&
      (!epochInfo.owner.equals(SysvarOwner) ||
        epochInfo.data.length <= EpochActiveOffset ||
        epochInfo.data[EpochActiveOffset] > 1)
    )
      throw new Error("Invalid epoch rewards sysvar")
    return {
      snapshot,
      conversion: {
        pricing,
        peakSurchargeBps: settings.peakSurchargeBps,
        epochActive: epochInfo?.data[EpochActiveOffset] === 1,
        reserve: BigInt(reserve.lamports),
        mintSupply: coin.supply,
        bucket: inventory.amount,
        feesDeposited: BigInt(fees.totalFeesDeposited.toString()),
        feesRemaining: BigInt(fees.feesRemainingToDistribute.toString()),
        totalShares: BigInt(rewards.totalShares.toString()),
        index: BigInt(rewards.currentIndex.toString()),
        poolShares: BigInt(holder.shares.toString()),
        tracked: BigInt(holder.trackedBalance.toString())
      }
    }
  }
  if (!recipient) return { snapshot }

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
  return {
    snapshot: { ...snapshot, recipientLamports: BigInt(owner.lamports) }
  }
}
