#!/usr/bin/env node
/**
 * Print the offline Wire swap fee comparison as Markdown.
 * Usage: pnpm --dir packages/sdk-core run bench:swap-fees
 * Options: none. The fixture defines the rates and spends.
 * Example after building: node scripts/bench-swap-fees.mjs > swap-fees.md
 * Exits with 0 on success or 1 if the report cannot be generated.
 */
import { echo } from "zx"
import { createSwapFeeReport } from "../packages/sdk-core/lib/test-cjs/bench/SwapOrderFees.bench.js"

echo(createSwapFeeReport())
