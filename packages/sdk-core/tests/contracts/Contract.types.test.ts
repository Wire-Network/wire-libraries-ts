import { resolve } from "node:path"
import ts from "typescript"

/** Check published declarations without the repository's non-strict path aliases. */
test.each(["cjs", "esm"])(
  "%s declarations type decoded table rows apart from wire rows and raw rows",
  format => {
    const filename = resolve(__dirname, "table-rows-consumer.ts")
    const source = `
      import type { GetTableRowsResponse } from "../../lib/${format}/api/v1/Types.js"
      import {
        deserializeTableRows,
        type ContractTableClient,
        type ContractTableDeserializer
      } from "../../lib/${format}/contracts/Contract.js"
      import { getSysioContract } from "../../lib/${format}/contracts/sysio/Client.js"
      import { SysioContractName } from "../../lib/${format}/types/SysioContractTypes.js"

      /** A row as the node's JSON encodes it: an ABI bool is 0 or 1. */
      interface WireFlag { active: number }

      /** The decoded row. */
      interface Flag { active: boolean }

      const page: GetTableRowsResponse<string, WireFlag> = {
        rows: [{ active: 1 }],
        more: false
      }
      const descriptorDecoder: ContractTableDeserializer<Flag> = row =>
        ({ active: (row as WireFlag).active === 1 })

      const decoded = deserializeTableRows(
        page,
        true,
        row => ({ active: row.active === 1 }),
        true
      )
      const flags: Flag[] = decoded.rows
      const rawRows: string[] = decoded.raw_rows
      // @ts-expect-error Decoded rows are not the wire rows.
      const wireRows: WireFlag[] = decoded.rows
      const described: Flag[] = deserializeTableRows(
        page,
        true,
        descriptorDecoder,
        true
      ).rows

      declare const table: ContractTableClient<Flag>

      async function read(): Promise<string[]> {
        const result = await table.rows()
        const tableFlags: Flag[] = result.rows
        const epochs = await getSysioContract(
          SysioContractName.system
        ).tables.epochlog.query()
        const complete: boolean[] = epochs.rows.map(
          row => row.batch_history_complete
        )
        return [...result.raw_rows, ...epochs.raw_rows]
      }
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
    const program = ts.createProgram([filename], options, host)
    expect(
      ts
        .getPreEmitDiagnostics(program)
        .map(diagnostic =>
          ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")
        )
    ).toEqual([])
  }
)
