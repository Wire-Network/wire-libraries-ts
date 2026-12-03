import { resolve } from "node:path"
import ts from "typescript"

/** Consumers enable strict null checks even though the monorepo does not. */
test.each(["cjs", "esm"])(
  "%s yield snapshots accept verified absent rows",
  format => {
    const filename = resolve(__dirname, "yield-consumer.ts")
    const source = `
    import type { SwapYieldSnapshot } from "../../../../lib/${format}/contracts/sysio/swap/Types.js"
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
