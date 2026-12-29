/** Supported external-chain client families. */
export enum OutpostChainFamily {
  ethereum = "ethereum",
  solana = "solana"
}

/** Optional pool identities. Retained suites only have the common contract and program keys. */
export enum NativePoolName {
  LiqETHSplitParityPool = "LiqETHSplitParityPool",
  liqSwap = "liqSwap"
}

/** Optional Ethereum gateways introduced with coordinated swap orders. */
export enum EthereumSwapEndpoint {
  EthSwapOrigin = "EthSwapOrigin",
  EthSwapSettlement = "EthSwapSettlement"
}

/** Ethereum contracts owned by the current outpost deployment. */
export enum EthereumContractName {
  BAR = "BAR",
  WithdrawalQueue = "WithdrawalQueue",
  DepositManager = "DepositManager",
  LiqEthToken = "LiqEthToken",
  SyndicationPool = "SyndicationPool",
  OPP = "OPP",
  OPPInbound = "OPPInbound"
}

/** Solana programs owned by the current outpost deployment. */
export enum SolanaProgramName {
  liqsolCore = "liqsolCore"
}
