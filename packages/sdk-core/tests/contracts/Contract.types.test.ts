import { resolve } from "node:path"
import ts from "typescript"

/** Check published declarations without the repository's non-strict path aliases. */
test.each(["cjs", "esm"])(
  "%s declarations type decoded table rows apart from wire rows, first() as nullable, and typed reads as taking only json: true",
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

      const decoded: GetTableRowsResponse<string, Flag> = deserializeTableRows(
        page,
        row => ({ active: row.active === 1 })
      )
      const flags: Flag[] = decoded.rows
      // @ts-expect-error Decoded rows are not the wire rows.
      const wireRows: WireFlag[] = decoded.rows
      const described: Flag[] = deserializeTableRows(page, descriptorDecoder).rows

      declare const table: ContractTableClient<Flag>

      async function read(): Promise<boolean[]> {
        const tableFlags: Flag[] = (await table.rows()).rows
        // @ts-expect-error first() resolves to null for an empty page.
        const firstFlag: Flag = await table.first()
        const ledger = getSysioContract(SysioContractName.synd).tables.ledger
        const unsettled: number[] = (await ledger.query()).rows.map(
          row => row.unsettled_invalid
        )
        const epochstate = getSysioContract(SysioContractName.epoch).tables
          .epochstate
        const paused: boolean[] = (await epochstate.query()).rows.map(
          row => row.is_paused
        )
        // @ts-expect-error first() resolves to null for an empty page.
        const firstPaused: boolean = (await epochstate.first()).is_paused
        const state = await epochstate.first()
        const checkedPaused: boolean = state !== null && state.is_paused
        await table.rows({ json: true })
        await table.first({ json: true })
        await epochstate.query({ json: true })
        await epochstate.first({ json: true })
        // @ts-expect-error Typed reads refuse json: false.
        await table.rows({ json: false })
        // @ts-expect-error Typed reads refuse json: false.
        await table.first({ json: false })
        // @ts-expect-error Typed reads refuse json: false.
        await epochstate.query({ json: false })
        // @ts-expect-error Typed reads refuse json: false.
        await epochstate.first({ json: false })
        return [
          ...tableFlags.map(flag => flag.active),
          ...paused,
          checkedPaused,
          unsettled.some(count => count > 0)
        ]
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
