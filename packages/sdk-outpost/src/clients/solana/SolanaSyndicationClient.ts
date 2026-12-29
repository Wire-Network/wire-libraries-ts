import type {
  LiqDepositPricingInput,
  LiqSwapQuoter
} from "@wireio/outpost-solana-artifacts-v0-6-0-preview-3"
import {
  NativeDepositRejected,
  type NativeDepositBudgetQuote
} from "../../quotes/index.js"
import { SolanaSeeds as Seed, solanaProgramAddress } from "./Addresses.js"
import { MaximumTokenAmount, MinimumPositiveAmount } from "./amounts.js"
import { deriveLiqsolMint } from "./deriveLiqsolMint.js"
import { BN } from "./AnchorCompat.js"
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  unpackAccount
} from "@solana/spl-token"
import {
  ComputeBudgetProgram,
  PublicKey,
  StakeProgram,
  SystemProgram,
  SYSVAR_CLOCK_PUBKEY,
  SYSVAR_INSTRUCTIONS_PUBKEY,
  SYSVAR_RENT_PUBKEY,
  SYSVAR_STAKE_HISTORY_PUBKEY
} from "@solana/web3.js"
import { SlugName } from "@wireio/sdk-core"
import type { SolanaCoreProgram } from "./Types.js"
import type { OutpostDeploymentProfile } from "../../deployments/index.js"

const DepositComputeUnitLimit = 1_000_000,
  SyndicationComputeUnitLimit = 800_000,
  DepositsEnabled = 1,
  LiquidDecimals = 9,
  EphemeralStakePrefix = "ephemeral_",
  MaximumSeed = 0xffffffff,
  DepositPayRateCount = 5,
  DepositFeeScale = 1_000_000_000_000n,
  MaximumFeeNumerator = (1n << 128n) - 1n,
  LiquidTokenCode = BigInt(SlugName.from("LIQSOL"))

/** PayRateHistory ring in account order, before selecting an averaging window. */
export type SolanaPayRateHistory = LiqDepositPricingInput["history"]

/** Decoded producer inputs in on-chain ring order from one RPC context. */
export interface SolanaDepositPricingSnapshot extends LiqDepositPricingInput {
  /** Slot of both pricing accounts. */
  slot: number
}

/** Native deposit cost in lamports; transaction fees and account rent are additional. */
export interface SolanaDepositQuote {
  /** Requested liqSOL amount, minted one-for-one before share rounding. */
  amount: bigint
  /** Protocol fee charged in SOL on top of the requested amount. */
  fee: bigint
  /** Requested amount plus the protocol fee. */
  totalDebit: bigint
}

/** Validate the producer's native amount domain before reads or arithmetic. */
function assertDepositAmount(amount: bigint): void {
  if (typeof amount !== "bigint" || amount <= 0n || amount > MaximumTokenAmount)
    throw new Error("Deposit amount must be a positive u64")
}

/** Shared producer-parity fee calculation for principal and budget quotes. */
function quoteDepositAtRate(amount: bigint, rate: bigint): SolanaDepositQuote {
  const numerator = rate * amount,
    fee = (numerator + DepositFeeScale - 1n) / DepositFeeScale,
    totalDebit = amount + fee
  if (
    rate < 0n ||
    numerator > MaximumFeeNumerator ||
    totalDebit > MaximumTokenAmount
  )
    throw new Error(
      "Deposit including the protocol fee exceeds the contract limit"
    )
  return { amount, fee, totalDebit }
}

/** Deployed companion programs selected alongside the verified core program. */
export type SolanaLiqsolDeployment = NonNullable<
  OutpostDeploymentProfile["solana"]["liqsol"]
>

/** Wallet funds and on-chain admission gates; no readiness is inferred from an RPC URL. */
export interface SolanaSyndicationState {
  /** Native SOL balance in lamports, before fees and rent. */
  nativeBalance: bigint
  /** External liqSOL balance in token base units. */
  liquidBalance: bigint
  /** Liquid token decimal precision. */
  decimals: number
  /** Minimum native deposit in lamports. */
  minimumDeposit: bigint
  /** Minimum liqSOL base units; legacy Testnet requires only a positive amount. */
  minimumSyndication: bigint
  /** Maximum liqSOL base units allowed in one syndication. */
  maximumSyndication: bigint
  /** Native deposits are enabled by the core feature flag. */
  depositEnabled: boolean
  /** OPP syndication is in PostLaunch mode. */
  postLaunch: boolean
  /** OPP has the exact liqSOL mint and decimal precision. */
  mapped: boolean
  /** The core is paused or frozen. */
  paused: boolean
}

/** Browser-safe transaction construction for the current liqsol-core contract. */
export class SolanaSyndicationClient {
  /** Accept the verified core and explicit companion identities; no private keys or admin actions. */
  constructor(
    /** Producer-generated client for the verified core program. */
    readonly program: SolanaCoreProgram,
    private readonly deployment: SolanaLiqsolDeployment,
    private readonly pricing?: () => LiqSwapQuoter
  ) {}

  private coreAddress(seed: string, ...rest: Buffer[]): PublicKey {
    return solanaProgramAddress(this.program.programId, seed, ...rest)
  }

  /** Derive the canonical Token-2022 and core account set for a wallet. */
  addresses(user: PublicKey) {
    const liqsolProgram = new PublicKey(this.deployment.tokenProgramAddress),
      transferHookProgram = new PublicKey(
        this.deployment.transferHookProgramAddress
      ),
      core = this.coreAddress.bind(this),
      liqsolMint = deriveLiqsolMint(liqsolProgram),
      poolAuthority = core(Seed.poolAuthority),
      bucketAuthority = core(Seed.bucketAuthority),
      userAta = getAssociatedTokenAddressSync(
        liqsolMint,
        user,
        false,
        TOKEN_2022_PROGRAM_ID
      ),
      liqsolPoolAta = getAssociatedTokenAddressSync(
        liqsolMint,
        poolAuthority,
        true,
        TOKEN_2022_PROGRAM_ID
      ),
      bucketTokenAccount = getAssociatedTokenAddressSync(
        liqsolMint,
        bucketAuthority,
        true,
        TOKEN_2022_PROGRAM_ID
      )
    return {
      user,
      userAta,
      liqsolProgram,
      transferHookProgram,
      liqsolMint,
      poolAuthority,
      bucketAuthority,
      liqsolPoolAta,
      bucketTokenAccount,
      globalState: core(Seed.globalState),
      globalConfig: core(Seed.globalConfig),
      distributionState: core(Seed.distributionState),
      depositAuthority: core(Seed.depositAuthority),
      payRateHistory: core(Seed.payRateHistory),
      reservePool: core(Seed.reservePool),
      vault: core(Seed.vault),
      controllerState: core(Seed.controllerState),
      payoutState: core(Seed.payoutState),
      config: core(Seed.config),
      outboundMessageBuffer: core(Seed.outboundMessageBuffer),
      liqsolMintAuthority: PublicKey.findProgramAddressSync(
        [Buffer.from(Seed.mintAuthority)],
        liqsolProgram
      )[0],
      userRecord: core(Seed.userRecord, userAta.toBuffer()),
      bucketUserRecord: core(Seed.userRecord, bucketTokenAccount.toBuffer()),
      receiverUserRecord: core(Seed.userRecord, liqsolPoolAta.toBuffer()),
      extraAccountMetaList: PublicKey.findProgramAddressSync(
        [Buffer.from(Seed.extraAccountMetaList), liqsolMint.toBuffer()],
        transferHookProgram
      )[0]
    }
  }

  /** Read exact balances and launch/mint/precision gates without submitting anything. */
  async read(user: PublicKey): Promise<SolanaSyndicationState> {
    const addresses = this.addresses(user),
      connection = this.program.provider.connection,
      [
        config,
        state,
        outpost,
        distribution,
        account,
        nativeBalance,
        companions
      ] = await Promise.all([
        this.program.account.globalConfig.fetch(addresses.globalConfig),
        this.program.account.globalState.fetch(addresses.globalState),
        this.program.account.outpostConfig.fetch(addresses.config),
        this.program.account.distributionState.fetch(
          addresses.distributionState
        ),
        connection.getAccountInfo(addresses.userAta),
        connection.getBalance(user),
        connection.getMultipleAccountsInfo([
          addresses.liqsolProgram,
          addresses.transferHookProgram
        ])
      ])
    if (
      companions.some(program => !program?.executable) ||
      !distribution.liqsolMint.equals(addresses.liqsolMint)
    ) {
      throw new Error(
        "The deployed liqSOL mint or companion programs do not match the deployment profile"
      )
    }
    const mapped =
      outpost.tokenAddressesByCode.some(
        entry =>
          BigInt(entry.tokenCode.toString()) === LiquidTokenCode &&
          entry.mint.equals(addresses.liqsolMint)
      ) &&
      outpost.precisionByTokenCode.some(
        entry =>
          BigInt(entry.tokenCode.toString()) === LiquidTokenCode &&
          entry.decimals === LiquidDecimals
      )
    return {
      nativeBalance: BigInt(nativeBalance),
      liquidBalance:
        account == null
          ? 0n
          : unpackAccount(addresses.userAta, account, TOKEN_2022_PROGRAM_ID)
              .amount,
      decimals: LiquidDecimals,
      minimumDeposit: BigInt(config.minUserDeposit.toString()),
      // TEMPORARY Testnet fallback: remove when its verified IDL gains the RC field.
      minimumSyndication:
        "minSyndicationPerTransfer" in config
          ? BigInt(config.minSyndicationPerTransfer.toString())
          : MinimumPositiveAmount,
      maximumSyndication: BigInt(config.maxSyndicationPerTransfer.toString()),
      depositEnabled: (config.featureFlags & DepositsEnabled) !== 0,
      postLaunch: "postLaunch" in state.wireState,
      mapped,
      paused: state.paused || state.frozen
    }
  }

  /** Read both pricing PDAs from one bank and decode with the verified core IDL. */
  async readDepositPricing(): Promise<SolanaDepositPricingSnapshot> {
    const { programId, provider } = this.program,
      {
        context,
        value: [configInfo, historyInfo]
      } = await provider.connection.getMultipleAccountsInfoAndContext([
        this.coreAddress(Seed.globalConfig),
        this.coreAddress(Seed.payRateHistory)
      ])
    if (!Number.isSafeInteger(context.slot) || context.slot < 0)
      throw new Error("Invalid liqSOL pricing slot")
    if (
      !configInfo?.owner.equals(programId) ||
      configInfo.executable ||
      !historyInfo?.owner.equals(programId) ||
      historyInfo.executable
    )
      throw new Error("Missing or invalid liqSOL pricing account")

    const { slot, depositFeeMultiplier, minUserDeposit, history } =
      decodeDepositPricing(
        this.program,
        context.slot,
        configInfo.data,
        historyInfo.data
      )
    return { slot, depositFeeMultiplier, minUserDeposit, history }
  }

  /** Use producer math when available. Retained releases predate its WASM export. */
  private async depositPricing() {
    const quoter = this.pricing?.(),
      snapshot = await this.readDepositPricing()
    if (quoter) {
      const { mintRatio } = quoter.getDepositPricing(snapshot)
      if (mintRatio.denominator !== DepositFeeScale)
        throw new Error("Unexpected liqSOL mint ratio scale")
      return { snapshot, rate: mintRatio.numerator - mintRatio.denominator }
    }
    const { history, depositFeeMultiplier } = snapshot,
      initialized = history.totalEntriesAdded === 0n,
      count = Math.min(
        DepositPayRateCount,
        history.maxEntries,
        history.scaledRates.length
      ),
      rates = Array.from({ length: count }, (_, offset) => {
        const index = initialized
          ? offset
          : (history.currentIndex - 1 - offset + history.maxEntries) %
            history.maxEntries
        return history.scaledRates[index]
      }).filter(rate => rate > 0n),
      average =
        rates.length === 0
          ? 0n
          : (rates.reduce((sum, rate) => sum + rate, 0n) +
              BigInt(rates.length) -
              1n) /
            BigInt(rates.length)
    return { snapshot, rate: average * BigInt(depositFeeMultiplier) }
  }

  /** Quote the fee with ceiling rounding. The preview requires options.quoteWasm. */
  async quoteDeposit(amount: bigint): Promise<SolanaDepositQuote> {
    assertDepositAmount(amount)
    const { rate } = await this.depositPricing()
    return quoteDepositAtRate(amount, rate)
  }

  /**
   * Find the largest principal whose fee-inclusive debit fits this SOL budget.
   * The preview requires options.quoteWasm.
   * Uses one fee-state read and exact inversion, not repeated RPC/binary search.
   * Unused budget stays in the wallet; gas, rent and mint rounding are separate.
   */
  async quoteDepositBudget(budget: bigint): Promise<NativeDepositBudgetQuote> {
    return (await this.quoteDepositBudgetWithSlot(budget)).quote
  }

  /** Return the budget quote, observed slot and deposit minimum from one read. */
  async quoteDepositBudgetWithSlot(budget: bigint) {
    assertDepositAmount(budget)
    const { snapshot, rate } = await this.depositPricing(),
      amount = (budget * DepositFeeScale) / (DepositFeeScale + rate)
    if (amount === 0n)
      throw new NativeDepositRejected(
        "SOL budget cannot fund a positive u64 deposit after fees"
      )
    assertDepositAmount(amount)
    const { fee, totalDebit } = quoteDepositAtRate(amount, rate),
      quote: NativeDepositBudgetQuote = {
        budget,
        depositAmount: amount,
        protocolFee: fee,
        nativeDebit: totalDebit,
        expectedLiquidAmount: amount,
        unspentBudget: budget - totalDebit
      }
    return {
      quote,
      slot: snapshot.slot,
      minimumDeposit: snapshot.minUserDeposit
    }
  }

  /** Build a native deposit after rechecking its fee. The preview requires options.quoteWasm. The caller signs and confirms. */
  async deposit(user: PublicKey, amount: bigint, seed: number) {
    const state = await this.read(user)
    if (!state.depositEnabled || state.paused)
      throw new Error("Solana deposits are disabled or paused")
    if (
      amount <= 0n ||
      amount < state.minimumDeposit ||
      amount >= state.nativeBalance
    )
      throw new Error(
        "Deposit must meet the minimum and leave SOL for fees and rent"
      )
    if (!Number.isInteger(seed) || seed < 0 || seed > MaximumSeed)
      throw new Error("Invalid unique deposit seed")
    const quote = await this.quoteDeposit(amount)
    if (quote.totalDebit >= state.nativeBalance)
      throw new Error(
        "Deposit plus protocol fee must leave SOL for transaction fees and account rent"
      )
    const addresses = this.addresses(user),
      ephemeralStake = await PublicKey.createWithSeed(
        user,
        `${EphemeralStakePrefix}${seed}`,
        StakeProgram.programId
      )
    return this.program.methods
      .solToLiqsol(new BN(amount.toString()), seed)
      .accountsStrict({
        user,
        depositAuthority: addresses.depositAuthority,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        liqsolProgram: addresses.liqsolProgram,
        payRateHistory: addresses.payRateHistory,
        stakeProgram: StakeProgram.programId,
        liqsolMint: addresses.liqsolMint,
        userAta: addresses.userAta,
        liqsolMintAuthority: addresses.liqsolMintAuthority,
        reservePool: addresses.reservePool,
        vault: addresses.vault,
        ephemeralStake,
        controllerState: addresses.controllerState,
        payoutState: addresses.payoutState,
        bucketAuthority: addresses.bucketAuthority,
        bucketTokenAccount: addresses.bucketTokenAccount,
        userRecord: addresses.userRecord,
        distributionState: addresses.distributionState,
        globalConfig: addresses.globalConfig,
        instructionsSysvar: SYSVAR_INSTRUCTIONS_PUBKEY,
        clock: SYSVAR_CLOCK_PUBKEY,
        stakeHistory: SYSVAR_STAKE_HISTORY_PUBKEY,
        rent: SYSVAR_RENT_PUBKEY
      })
      .preInstructions([
        ComputeBudgetProgram.setComputeUnitLimit({
          units: DepositComputeUnitLimit
        })
      ])
      .transaction()
  }

  /** Build PostLaunch custody; never falls back to the prelaunch local-position instruction shape. */
  async syndicate(user: PublicKey, amount: bigint) {
    const state = await this.read(user)
    if (!state.postLaunch)
      throw new Error("Solana syndication requires PostLaunch")
    if (!state.mapped)
      throw new Error("Solana LIQSOL mint and precision are not configured")
    if (state.paused) throw new Error("Solana syndication is paused or frozen")
    if (
      amount <= 0n ||
      amount < state.minimumSyndication ||
      amount > state.liquidBalance ||
      amount > state.maximumSyndication
    )
      throw new Error(
        "Syndication must meet the minimum, wallet balance and configured limit"
      )
    const addresses = this.addresses(user)
    return this.program.methods
      .synd(new BN(amount.toString()))
      .accountsStrict({
        user,
        globalConfig: addresses.globalConfig,
        liqsolMint: addresses.liqsolMint,
        globalState: addresses.globalState,
        distributionState: addresses.distributionState,
        userAta: addresses.userAta,
        poolAuthority: addresses.poolAuthority,
        bucketAuthority: addresses.bucketAuthority,
        bucketTokenAccount: addresses.bucketTokenAccount,
        bucketUserRecord: addresses.bucketUserRecord,
        senderUserRecord: addresses.userRecord,
        receiverUserRecord: addresses.receiverUserRecord,
        extraAccountMetaList: addresses.extraAccountMetaList,
        liqsolCoreProgram: this.program.programId,
        transferHookProgram: addresses.transferHookProgram,
        liqsolPoolAta: addresses.liqsolPoolAta,
        outpostAccount: null,
        pretokenPurchaseHistory: null,
        outboundMessageBuffer: addresses.outboundMessageBuffer,
        config: addresses.config,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId
      })
      .preInstructions([
        ComputeBudgetProgram.setComputeUnitLimit({
          units: SyndicationComputeUnitLimit
        })
      ])
      .transaction()
  }
}

/** Decode the verified deposit PDAs from a single bank or post-claim simulation. */
export function decodeDepositPricing(
  program: SolanaCoreProgram,
  slot: number,
  configData: Buffer,
  historyData: Buffer
) {
  const { coder } = program
  const config = coder.accounts.decode<
      Awaited<ReturnType<typeof program.account.globalConfig.fetch>>
    >("globalConfig", configData),
    history = coder.accounts.decode<
      Awaited<ReturnType<typeof program.account.payRateHistory.fetch>>
    >("payRateHistory", historyData)
  if (
    history.currentIndex >= history.maxEntries ||
    history.entries.length > history.maxEntries
  )
    throw new Error("Invalid liqSOL pay-rate history")
  return {
    slot,
    depositEnabled: (config.featureFlags & DepositsEnabled) !== 0,
    depositFeeMultiplier: config.depositFeeMultiplier,
    minUserDeposit: BigInt(config.minUserDeposit.toString()),
    history: {
      currentIndex: history.currentIndex,
      totalEntriesAdded: BigInt(history.totalEntriesAdded.toString()),
      maxEntries: history.maxEntries,
      scaledRates: history.entries.map(entry =>
        BigInt(entry.scaledRate.toString())
      )
    }
  }
}
