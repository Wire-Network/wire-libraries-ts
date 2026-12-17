import { getAddress, MaxUint256, type Provider } from "ethers"
import {
  LiqETHSplitParityPool__factory,
  type LiqETHSplitParityPool
} from "@wireio/outpost-ethereum-artifacts-v0-6-0-preview-1"

import {
  NativePoolName,
  type OutpostDeploymentProfile
} from "../../deployments/index.js"
import type { EthereumContractMap } from "./Types.js"

/** An exact-input pool view, in wei or liqETH atoms. No execution or gas estimate. */
export interface EthereumNativePoolQuote {
  /** Observed height for this price, contract links and both pause flags. */
  blockNumber: number
  /** Nominal output before recipient share rounding. */
  output: bigint
  /** Unspent ETH from a purchase. */
  nativeRefund: bigint
  /** ETH used to mint inventory, already included in the purchase cost. */
  nativeToStaking: bigint
  /** Total liqETH minted during refill, distinct from the buyer's output. */
  liqMinted: bigint
}

/** Read only the pool bound to the verified outpost and its companion contracts. */
export class EthereumNativePoolClient {
  private readonly pool: LiqETHSplitParityPool

  /** Constructed by the verified Ethereum client when the pool is present. */
  constructor(
    private readonly provider: Provider,
    private readonly contracts: OutpostDeploymentProfile["ethereum"]["contracts"],
    private readonly token: EthereumContractMap["LiqEthToken"]
  ) {
    this.pool = LiqETHSplitParityPool__factory.connect(
      contracts[NativePoolName.LiqETHSplitParityPool].address,
      provider
    )
  }

  private async assertReady(blockTag: number): Promise<void> {
    const overrides = { blockTag },
      [token, manager, queue, poolPaused, tokenPaused] = await Promise.all([
        this.pool.token(overrides),
        this.pool.depositManager(overrides),
        this.pool.withdrawalQueue(overrides),
        this.pool.paused(overrides),
        this.token.paused(overrides)
      ])
    if (
      getAddress(token) !== this.contracts.LiqEthToken.address ||
      getAddress(manager) !== this.contracts.DepositManager?.address ||
      getAddress(queue) !== this.contracts.WithdrawalQueue?.address
    )
      throw new Error(
        "Native pool does not match the verified liqETH contracts"
      )
    if (poolPaused || tokenPaused)
      throw new Error("Native pool or liqETH is paused")
  }

  private async quoteAtBlock<T>(
    amount: bigint,
    read: (blockTag: number) => Promise<T>
  ) {
    if (typeof amount !== "bigint" || amount <= 0n || amount > MaxUint256)
      throw new Error("Pool input must be a positive uint256")
    const blockNumber = await this.provider.getBlockNumber(),
      [result] = await Promise.all([
        read(blockNumber),
        this.assertReady(blockNumber)
      ])
    return { blockNumber, result }
  }

  /** Buy the most liqETH the given ETH budget affords, including any refill. */
  async quoteNativeToLiq(budget: bigint): Promise<EthereumNativePoolQuote> {
    const {
      blockNumber,
      result: { tokenOut, plan }
    } = await this.quoteAtBlock(budget, blockTag =>
      this.pool.quoteBuyExactIn(budget, { blockTag })
    )
    if (tokenOut <= 0n || plan.cost <= 0n || plan.cost > budget)
      throw new Error("Invalid native pool purchase plan")
    return {
      blockNumber,
      output: tokenOut,
      nativeRefund: budget - plan.cost,
      nativeToStaking: plan.conversion,
      liqMinted: plan.minted
    }
  }

  /** Sell liqETH for ETH using the pool's assured-amount view. */
  async quoteLiqToNative(amount: bigint): Promise<EthereumNativePoolQuote> {
    const { blockNumber, result: output } = await this.quoteAtBlock(
      amount,
      blockTag => this.pool.quoteSellExactIn(amount, { blockTag })
    )
    if (output <= 0n) throw new Error("Native pool sale has no output")
    return {
      blockNumber,
      output,
      nativeRefund: 0n,
      nativeToStaking: 0n,
      liqMinted: 0n
    }
  }
}
