import { resolve } from "node:path"
import ts from "typescript"

test.each(["cjs", "esm"])(
  "%s exposes the common budget result on both verified clients",
  format => {
    const filename = resolve(__dirname, "quote-consumer.ts"),
      source = `
    import { EthereumContractName, EthereumNodeOwnerClient, NativePoolArtifactManifests, OutpostClient, type OutpostClientInput, type EthereumOutpostClient, type SolanaOutpostClient, type NativeDepositBudgetQuote } from "../../lib/${format}/index.js"
    import { AcquisitionRoute, quoteEthereumAcquisition, quoteSolanaAcquisition, createSolanaSalePricing, deriveLiqsolMint, SolanaQuoteWasmSpecifier, SolanaSaleRejected, type SolanaSaleSnapshot } from "../../lib/${format}/index.js"
    import type { PublicKey } from "@solana/web3.js"
    declare const tokenProgram: PublicKey
    const mint: PublicKey = deriveLiqsolMint(tokenProgram)
    declare const snapshot: SolanaSaleSnapshot
    const rejected: Error = SolanaSaleRejected.prototype
    createSolanaSalePricing(new Uint8Array()).then(price => {
      const output: bigint = price(snapshot, 500000000n, 497500000n).nativeAtMinimumReturn
      // @ts-expect-error A raw balance without an observed post-claim quantity cannot price a sale.
      price({ ...snapshot, postYieldLiq: undefined }, 500000000n, 497500000n)
    })
    // A server selects a deployment at runtime; no family-specific cast or wrapper.
    declare const input: OutpostClientInput
    const common: Promise<NativeDepositBudgetQuote> = OutpostClient.create(input)
      .then(client => client.syndication.quoteDepositBudget(100n))
    common.then(quote => { const fee: bigint = quote.protocolFee; const budget: bigint = quote.budget })
    declare const ethereum: EthereumOutpostClient
    const bar = ethereum.contract(EthereumContractName.BAR)
    const owners = new EthereumNodeOwnerClient(bar, ethereum.provider)
    const tracked: Promise<boolean> = owners.trackedRegistrationEnabled()
    declare const solana: SolanaOutpostClient
    const wasm: string = SolanaQuoteWasmSpecifier
    declare const poolAuthority: PublicKey
    declare const simulationFeePayer: PublicKey
    declare const payoutOwner: PublicKey
    quoteEthereumAcquisition(ethereum, 100n, 12).then(result => {
      if (result.route === AcquisitionRoute.pool) {
        const receipt: bigint = result.expectedReceipt
        // @ts-expect-error No deposit principal on a pool purchase.
        result.depositAmount
      } else {
        const principal: bigint = result.depositAmount
      }
    })
    quoteSolanaAcquisition(solana, poolAuthority, 1000000n, simulationFeePayer).then(({slot, quote}) => {
      const debit: bigint = quote.nativeDebit
      const height: number = slot
    })
    const sale: Promise<SolanaSaleSnapshot> = solana.readNativePoolSaleSnapshot(poolAuthority, payoutOwner, simulationFeePayer)
    const reservesOnly = solana.readNativePoolSaleSnapshot(poolAuthority)
    const pricedSale: Promise<SolanaSaleSnapshot> = solana.readNativePoolSaleSnapshot(poolAuthority, payoutOwner)
    solana.readNativePoolSaleSnapshot(poolAuthority, undefined, simulationFeePayer).then(reserves => {
      const balance: bigint = reserves.postYieldLiq
      const slot: number = reserves.slot
      // @ts-expect-error A pool read cannot establish the payout recipient's balance.
      const recipient: bigint = reserves.recipientLamports
    })
    const runtime: string = NativePoolArtifactManifests.ethereum.contracts.LiqETHSplitParityPool.runtimeBytecodeSha256
    const helperPath: string = NativePoolArtifactManifests.solana.quoteHelper.path
    ethereum.nativePool.quoteNativeToLiq(100n).then(quote => {
      const refund: bigint = quote.nativeRefund
      const height: number = quote.blockNumber
    })
    const proceeds: Promise<bigint> = ethereum.nativePool.quoteLiqToNative(100n).then(quote => quote.output)
    solana.syndication.quoteDepositBudgetWithSlot(100n).then(observation => {
      const slot: number = observation.slot
      const minimum: bigint = observation.minimumDeposit
      const quote: NativeDepositBudgetQuote = observation.quote
    })
    solana.syndication.readDepositPricing().then(snapshot => {
      const { mintRatio } = solana.nativePool.getDepositPricing(snapshot)
      const capacity: bigint = solana.nativePool.mintCapacity(mintRatio, 41n, 37n)
      const slot: number = snapshot.slot
      const rates: readonly bigint[] = snapshot.history.scaledRates
      const minimum: bigint = snapshot.minUserDeposit
    })
    const first: Promise<NativeDepositBudgetQuote> = ethereum.syndication.quoteDepositBudget(100n)
    const second: Promise<NativeDepositBudgetQuote> = solana.syndication.quoteDepositBudget(100n)
    first.then(quote => { const amount: bigint = quote.depositAmount; const debit: bigint = quote.nativeDebit })
    second.then(quote => { const output: bigint = quote.expectedLiquidAmount; const remainder: bigint = quote.unspentBudget })
  `,
      options: ts.CompilerOptions = {
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.NodeNext,
        moduleResolution: ts.ModuleResolutionKind.NodeNext,
        types: []
      },
      host = ts.createCompilerHost(options),
      getSourceFile = host.getSourceFile.bind(host)
    host.getSourceFile = (path, ...args) =>
      path === filename
        ? ts.createSourceFile(path, source, ts.ScriptTarget.ES2022, true)
        : getSourceFile(path, ...args)
    expect(
      ts
        .getPreEmitDiagnostics(ts.createProgram([filename], options, host))
        .map(diagnostic =>
          ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")
        )
    ).toEqual([])
  }
)
