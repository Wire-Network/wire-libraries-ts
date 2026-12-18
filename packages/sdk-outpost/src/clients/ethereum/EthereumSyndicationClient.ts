import {
  computeAddress,
  getAddress,
  getBytes,
  type ContractTransactionResponse,
  type Provider,
  type Signer
} from "ethers"

import type { EthereumOutpostArtifactSuite } from "../../artifacts/Registry.js"
import {
  NativeDepositRejected,
  type NativeDepositBudgetQuote
} from "../../quotes/index.js"
import type { EthereumContractMap } from "./Types.js"
import { assertEthereumSigner, ethereumProvider } from "./Connection.js"

/** Additional contract checks for a deposit that will be syndicated. */
export interface EthereumDepositQuoteOptions {
  /** Verify the custody pool's liquid token at the pricing block. */
  syndicate?: boolean
  /** Pin entry pricing to the same block as the caller's policy reads. */
  blockTag?: number
}

/** Exact external-wallet balances and configured deposit/syndication limits. */
export interface EthereumSyndicationState {
  /** Spendable native ETH in wei, before gas. */
  nativeBalance: bigint
  /** External liqETH balance in token base units. */
  liquidBalance: bigint
  /** Current token allowance granted to the syndication pool. */
  allowance: bigint
  /** Liquid token decimal precision. */
  decimals: number
  /** Minimum native deposit in wei. */
  minimumDeposit: bigint
  /** Minimum credited syndication expressed in external liqETH base units. */
  minimumSyndication: bigint
  /** Maximum liqETH base units allowed in one syndication. */
  maximumSyndication: bigint
  /** Token minting is paused. */
  depositPaused: boolean
  /** Token transfers or pool syndication are paused. */
  syndicationPaused: boolean
}
const CompressedPublicKeyLength = 33,
  MaximumTokenAmount = (1n << 256n) - 1n,
  MaxDepotDecimals = 9

/** User operations only; never bootstraps pools or claims Wire settlement. */
export class EthereumSyndicationClient {
  /** Construct from producer-generated contracts in a verified deployment. */
  constructor(
    /** Verified native-deposit contract. */
    readonly depositManager: EthereumContractMap["DepositManager"],
    /** Verified external liqETH contract. */
    readonly token: EthereumContractMap["LiqEthToken"],
    /** Verified syndication custody contract. */
    readonly pool: EthereumContractMap["SyndicationPool"],
    private readonly connection: Provider | Signer,
    private readonly suite: EthereumOutpostArtifactSuite
  ) {}

  /** Convert the contract's minimum credited depot units to external LIQ base units. */
  private async minimumSyndication(blockTag?: number): Promise<bigint> {
    if (!("minSyndication" in this.pool)) return 1n
    const [minimum, precision] = await Promise.all([
      this.pool.minSyndication({ blockTag }),
      this.pool.liqTokenPrecision({ blockTag })
    ])
    const scale =
      10n ** BigInt(Math.max(0, Number(precision) - MaxDepotDecimals))
    // The pool rejects zero credited depot units even when no minimum is set.
    return (BigInt(minimum) || 1n) * scale
  }

  private async assertToken(syndicate: boolean, blockTag?: number) {
    const [token, managerToken, poolToken] = await Promise.all([
      this.token.getAddress(),
      this.depositManager.liqEth({ blockTag }),
      syndicate ? this.pool.liqETH({ blockTag }) : null
    ])
    if (
      getAddress(managerToken) !== getAddress(token) ||
      (syndicate && getAddress(poolToken) !== getAddress(token))
    )
      throw new Error(
        "Deposit and syndication contracts do not match the verified liqETH token"
      )
  }

  /** Read balances and verify deposit and custody use the same liquid token. */
  async read(
    owner: string,
    blockTag?: number
  ): Promise<EthereumSyndicationState> {
    const provider = ethereumProvider(this.connection),
      [
        nativeBalance,
        liquidBalance,
        allowance,
        decimals,
        minimumDeposit,
        minimumSyndication,
        maximumSyndication,
        tokenPaused,
        poolPaused
      ] = await Promise.all([
        provider.getBalance(owner, blockTag),
        this.token.balanceOf(owner, { blockTag }),
        this.token.allowance(owner, await this.pool.getAddress(), { blockTag }),
        this.token.decimals({ blockTag }),
        this.depositManager.minDeposit({ blockTag }),
        this.minimumSyndication(blockTag),
        this.pool.maxSyndicationPerTransfer({ blockTag }),
        this.token.paused({ blockTag }),
        this.pool.paused({ blockTag }),
        this.assertToken(true, blockTag)
      ])
    return {
      nativeBalance,
      liquidBalance,
      allowance,
      decimals: Number(decimals),
      minimumDeposit,
      minimumSyndication,
      maximumSyndication,
      depositPaused: tokenPaused,
      syndicationPaused: tokenPaused || poolPaused
    }
  }

  /** Estimate liqETH before share rounding using supply and fee at one block height. */
  async quoteDeposit(
    amount: bigint,
    options: EthereumDepositQuoteOptions = {}
  ): Promise<bigint> {
    return (await this.depositPricing(amount, options)).expectedLiquidAmount
  }

  private async depositPricing(
    amount: bigint,
    { syndicate = false, blockTag: requestedBlock }: EthereumDepositQuoteOptions
  ) {
    if (
      typeof amount !== "bigint" ||
      amount <= 0n ||
      amount > MaximumTokenAmount
    )
      throw new Error("Deposit amount must be a positive uint256")
    const blockTag =
        requestedBlock ??
        (await ethereumProvider(this.connection).getBlockNumber()),
      overrides = { blockTag }
    const [supply] = await Promise.all([
      this.token.totalSupply(overrides),
      this.assertToken(syndicate, blockTag)
    ])
    if (supply === 0n)
      return {
        expectedLiquidAmount: amount,
        ...(syndicate && this.suite.capDepositFeeAtTotalShares
          ? { expectedReceipt: amount }
          : {})
      }

    // Older managers also expose procFee, but do not bound it by holder shares.
    if (!this.suite.capDepositFeeAtTotalShares)
      return {
        expectedLiquidAmount:
          amount - (await this.depositManager.procFee(amount, overrides))
      }
    if (!("totalShares" in this.token))
      throw new Error("Missing liqETH totalShares binding for capped deposits")
    const [fee, shares] = await Promise.all([
      this.depositManager.procFee(amount, overrides),
      this.token.totalShares(overrides)
    ])
    const charged = fee > shares ? shares : fee,
      expectedLiquidAmount = amount - charged
    if (!syndicate || expectedLiquidAmount <= 0n)
      return { expectedLiquidAmount }
    if (!shares || supply + amount > MaximumTokenAmount)
      throw new Error("Invalid liqETH supply or shares for custody")
    // DepositManager credits the fee to existing holders before minting.
    // The direct gateway values only newly minted shares at the post-mint index.
    const minted = (expectedLiquidAmount * shares) / (supply + charged)
    if (!minted)
      throw new NativeDepositRejected("Deposit would mint zero liqETH shares")
    if (shares + minted > MaximumTokenAmount)
      throw new NativeDepositRejected("Deposit exceeds the liqETH share range")
    const expectedReceipt = (minted * (supply + amount)) / (shares + minted)
    if (!expectedReceipt)
      throw new NativeDepositRejected("Deposit would credit zero liqETH")
    return { expectedLiquidAmount, expectedReceipt }
  }

  /**
   * Quote an ETH budget through the existing deposit fee view. No wallet or
   * signing is needed. With syndicate enabled the capped manager also returns
   * the projected direct custody receipt after both share conversions.
   */
  async quoteDepositBudget(
    budget: bigint,
    options: EthereumDepositQuoteOptions = {}
  ): Promise<NativeDepositBudgetQuote> {
    const pricing = await this.depositPricing(budget, options),
      { expectedLiquidAmount } = pricing
    if (expectedLiquidAmount <= 0n)
      throw new NativeDepositRejected(
        "Deposit fee must leave positive LIQ within the budget"
      )
    if (expectedLiquidAmount > budget)
      throw new Error("Quoted liqETH exceeds the native deposit budget")
    return {
      budget,
      depositAmount: budget,
      protocolFee: budget - expectedLiquidAmount,
      nativeDebit: budget,
      ...pricing,
      unspentBudget: 0n
    }
  }

  /** Submit one deposit; callers save the hash before waiting for confirmation. */
  async deposit(amount: bigint): Promise<ContractTransactionResponse> {
    const signer = assertEthereumSigner(this.connection, "Deposit"),
      state = await this.read(await signer.getAddress())
    if (state.depositPaused) throw new Error("Liquid staking is paused")
    if (
      amount <= 0n ||
      amount < state.minimumDeposit ||
      amount >= state.nativeBalance
    ) {
      throw new Error(
        "Deposit must meet the minimum and leave ETH for transaction fees"
      )
    }
    return this.depositManager.deposit({ value: amount })
  }

  /** Approve only the reviewed amount; no unlimited allowance. */
  async approve(amount: bigint): Promise<ContractTransactionResponse> {
    assertEthereumSigner(this.connection, "Syndication approval")
    if (amount <= 0n) throw new Error("Syndication amount must be positive")
    return this.token.approve(await this.pool.getAddress(), amount)
  }

  /** Submit measured LIQ custody with the wallet's compressed public key. */
  async syndicate(
    amount: bigint,
    compressedPublicKey: string
  ): Promise<ContractTransactionResponse> {
    const signer = assertEthereumSigner(this.connection, "Syndication"),
      owner = await signer.getAddress(),
      state = await this.read(owner)
    if (
      getBytes(compressedPublicKey).length !== CompressedPublicKeyLength ||
      getAddress(computeAddress(compressedPublicKey)) !== getAddress(owner)
    ) {
      throw new Error(
        "Syndication public key does not match the signing wallet"
      )
    }
    if (state.syndicationPaused) throw new Error("Syndication is paused")
    if (amount < state.minimumSyndication)
      throw new Error("Syndication amount is below the configured minimum")
    if (
      amount <= 0n ||
      amount > state.liquidBalance ||
      amount > state.maximumSyndication
    ) {
      throw new Error(
        "Syndication exceeds the wallet balance or configured limit"
      )
    }
    if (state.allowance < amount)
      throw new Error("Approve the reviewed liqETH amount before syndicating")
    return this.pool.syndicate(amount, compressedPublicKey)
  }
}
