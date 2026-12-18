import { resolve } from "node:path"
import ts from "typescript"

/** Consumers enable strict null checks even though the monorepo does not. */
test.each(["cjs", "esm"])(
  "%s yield snapshots accept verified absent rows",
  format => {
    const filename = resolve(__dirname, "yield-consumer.ts")
    const source = `
    import type { SwapYieldSnapshot } from "../../../../lib/${format}/contracts/sysio/swap/Types.js"
    import { quoteSwapRoute } from "../../../../lib/${format}/contracts/sysio/swap/Route.js"
    import type { SwapRouteQuoteOptions } from "../../../../lib/${format}/contracts/sysio/swap/Route.js"
    import { getSyndicationAllowance } from "../../../../lib/${format}/contracts/sysio/synd/Capacity.js"
    import type { SyndicationAllowanceOptions } from "../../../../lib/${format}/contracts/sysio/synd/Capacity.js"
    import { getMinimumOutput, contracts } from "../../../../lib/${format}/index.js"
    declare const desyndication: contracts.sysio.synd.DesyndicationQuoteOptions
    const fee: string = contracts.sysio.synd.quoteDesyndication(desyndication).fee
    const net: string = contracts.sysio.synd.quoteDesyndication(desyndication).net
    const finalMinimum: bigint = getMinimumOutput(BigInt(net), 100)
    declare const route: SwapRouteQuoteOptions
    declare const allowance: SyndicationAllowanceOptions
    const reference: string = quoteSwapRoute(route).referenceOutput.quantity
    const minimum: string = quoteSwapRoute(route).second.minimumOutput.quantity
    const available: bigint = getSyndicationAllowance(allowance).available
    // @ts-expect-error Unknown bucket is different from verified absence.
    const unreadBucket: SyndicationAllowanceOptions = { ...allowance, bucket: undefined }
    const absent: SwapYieldSnapshot = { account: null, index: null }
    // @ts-expect-error An unperformed read is not a verified absent row.
    const unread: SwapYieldSnapshot = { account: undefined, index: undefined }
  `
    const options: ts.CompilerOptions = {
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      types: []
    }
    const host = ts.createCompilerHost(options)
    const getSourceFile = host.getSourceFile.bind(host)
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
