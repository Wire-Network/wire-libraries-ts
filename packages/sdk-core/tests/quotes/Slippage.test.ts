import { assertQuoteTolerance, getMinimumOutput } from "@wireio/sdk-core"

test.each([
  [1001n, 100, 990n],
  [9007199254740993n, 1, 9006298534815518n],
  [1n, 0, 1n],
  [1n, 9999, 0n],
  [0n, 50, 0n]
])(
  "floors the original net %s at %s basis points",
  (amount, tolerance, expected) => {
    expect(getMinimumOutput(amount, tolerance)).toBe(expected)
  }
)

test.each([-1, 1.5, 10000, NaN, Infinity])(
  "rejects invalid tolerance %s",
  tolerance => {
    expect(() => assertQuoteTolerance(tolerance)).toThrow(
      "Invalid quote tolerance"
    )
    expect(() => getMinimumOutput(100n, tolerance)).toThrow(
      "Invalid quote tolerance"
    )
  }
)

test("rejects negative and lossy amount inputs", () => {
  expect(() => getMinimumOutput(-1n, 50)).toThrow("nonnegative bigint")
  expect(() => getMinimumOutput(123 as unknown as bigint, 50)).toThrow(
    "nonnegative bigint"
  )
})
