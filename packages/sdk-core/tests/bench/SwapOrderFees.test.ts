import { createSwapFeeReport } from "./SwapOrderFees.bench.js"

/** Independent reference amounts from the aligned 30 Dec rehearsal, in whole tokens. */
describe("Wire swap order fee benchmark v1", () => {
  const report = createSwapFeeReport()

  test("should replay the same report without carrying over trades", () => {
    expect(createSwapFeeReport()).toBe(report)
  })

  test.each([
    ["LIQETH → LIQSOL", "0.199273824", "0.190000000", "0.009273824"],
    ["LIQSOL → LIQETH", "5.129431510", "3.000000000", "2.129431510"]
  ])(
    "should show the full and fixed spends at every rate for %s",
    (direction, full, fixed, retained) => {
      const section = report.split(`## ${direction}\n`)[1].split("\n## ")[0],
        rows = section
          .trim()
          .split("\n")
          .slice(2)
          .map(line => {
            const [mode, rate, fee, , spend, left] = line
              .slice(2, -2)
              .split(" | ")
            return [mode, rate, fee, spend, left]
          })
      expect(rows).toEqual(
        [
          ["500", "9.7500%"],
          ["100", "1.9900%"],
          ["30", "0.5991%"]
        ].flatMap(([rate, fee]) => [
          ["Full", rate, fee, full, "0.000000000"],
          ["Fixed", rate, fee, fixed, retained]
        ])
      )
    }
  )

  test("should isolate fee compounding from depth and preserve unspent source LIQ", () => {
    expect(report).toContain(
      "Full | 500 | 9.7500% | 1.5305% | 0.199273824 | 0.000000000 | 0.499908407"
    )
    expect(report).toContain(
      "Full | 500 | 9.7500% | 1.5026% | 5.129431510 | 0.000000000 | 0.490726523"
    )
    expect(report).toContain("0.190000000 | 0.009273824 | 0.476819101")
    expect(report).toContain("3.000000000 | 2.129431510 | 0.287934276")
  })

  test("should show the return fee and ceiling-rounded net floor separately from gross", () => {
    expect(report).toContain(
      "4.644430431 | 0.002422215 | 4.642008216 | 4.618798175"
    )
    expect(report).toContain(
      "0.102323934 | 0.005051161 | 0.097272773 | 0.096786410"
    )
    expect(report).toContain(
      "0.111101937 | 0.005055550 | 0.106046387 | 0.105516156"
    )
    expect(report).toContain(
      "0.112675053 | 0.005056337 | 0.107618716 | 0.107080623"
    )
  })

  test.each([
    [500, "0.017180603", "2.931271365"],
    [100, "0.018657281", "2.697768338"],
    [30, "0.018921954", "2.659789692"]
  ])(
    "should reject 0.5 LIQSOL and resolve the first passing atom at %i bp",
    (fee, rejected, first) => {
      expect(report).toContain(
        `| ${fee} | ${rejected} | ${first} | 0.099999999 | 0.100000000 | 0.100000000 |`
      )
    }
  )
})
