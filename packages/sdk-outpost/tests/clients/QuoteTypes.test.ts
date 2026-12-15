import { resolve } from "node:path"
import ts from "typescript"

test.each(["cjs", "esm"])(
  "%s exposes the common budget result on both verified clients",
  format => {
    const filename = resolve(__dirname, "quote-consumer.ts"),
      source = `
    import { OutpostClient, type OutpostClientInput, type EthereumOutpostClient, type SolanaOutpostClient, type NativeDepositBudgetQuote } from "../../lib/${format}/index.js"
    // A server selects a deployment at runtime; no family-specific cast or wrapper.
    declare const input: OutpostClientInput
    const common: Promise<NativeDepositBudgetQuote> = OutpostClient.create(input)
      .then(client => client.syndication.quoteDepositBudget(100n))
    common.then(quote => { const fee: bigint = quote.protocolFee; const budget: bigint = quote.budget })
    declare const ethereum: EthereumOutpostClient
    declare const solana: SolanaOutpostClient
    solana.syndication.readDepositPricing().then(snapshot => {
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
