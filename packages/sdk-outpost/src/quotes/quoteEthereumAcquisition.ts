import { AcquisitionRoute, type NativeAcquisitionQuote } from "./Types.js"
import { NativeDepositRejected } from "./NativeDepositRejected.js"
import type { EthereumOutpostClient } from "../clients/ethereum/EthereumOutpostClient.js"

const TransferAllowance = 2n

/**
 * Compare the verified pool view and ordinary mint as in EthSwapOrigin.
 * The caller supplies the block used for policy and verifies its hash after pricing.
 * Unresolved pool reads must never silently select a deposit.
 */
export async function quoteEthereumAcquisition(
  client: EthereumOutpostClient,
  budget: bigint,
  blockTag: number
): Promise<NativeAcquisitionQuote> {
  const { syndication, nativePool } = client,
    { token } = syndication
  if (!("shareToToken" in token))
    throw new Error("Missing liqETH share conversion binding")
  const [minimum, maximum, oneShare, pool] = await Promise.all([
    syndication.depositManager.minDeposit({ blockTag }),
    syndication.pool.maxSyndicationPerTransfer({ blockTag }),
    token.shareToToken(1n, { blockTag }),
    nativePool.quoteNativeToLiq(budget, blockTag)
  ])
  if (pool.blockNumber !== blockTag)
    throw new Error("Ethereum acquisition block changed")
  const direct =
      budget >= minimum
        ? await syndication
            .quoteDepositBudget(budget, { syndicate: true, blockTag })
            .catch((error: unknown): undefined => {
              if (error instanceof NativeDepositRejected) return undefined
              throw error
            })
        : undefined,
    dust = oneShare + TransferAllowance,
    receipt =
      pool.output <= maximum && pool.output > dust ? pool.output - dust : 0n
  if (direct && direct.expectedReceipt === undefined)
    throw new Error("Missing liqETH deposit receipt")
  const minted = direct?.expectedReceipt ?? 0n
  if (direct && minted <= maximum && minted > 0n && minted >= receipt)
    return {
      ...direct,
      route: AcquisitionRoute.deposit
    } satisfies NativeAcquisitionQuote
  if (receipt <= 0n)
    throw new NativeDepositRejected("No eligible ETH acquisition")
  return {
    route: AcquisitionRoute.pool,
    budget,
    nativeDebit: budget - pool.nativeRefund,
    unspentBudget: pool.nativeRefund,
    expectedLiquidAmount: receipt,
    expectedReceipt: receipt,
    protocolFee: null
  } satisfies NativeAcquisitionQuote
}
