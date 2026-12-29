# Reusable swap quote helpers and provider contract

Use these helpers to price individual legs and two-pool trades on Wire.
Order helpers also price indicative cross-chain routes. A quote cannot reserve
capacity or execute a transfer.

## Implemented helpers

| Helper                                                              | Input and result                                                                                                        | Boundary                                                                                                                                       |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Core `getMinimumOutput(expectedNet, slippageBps)`                   | Exact `bigint` destination units → floor-rounded minimum                                                                | One tolerance against the original net output; no fees deducted again; no guarantee of execution                                               |
| Core `contracts.sysio.synd.quoteDesyndication({ config, request })` | Generated `SysioSyndSyndConfigType` and `SysioSyndQuotedesyndAction` → generated fee/net shape with exact string fields | Mirrors `quotedesynd`: pair match, asset range, gross minimum, percentage floor, flat fee, positive net. Does not check bucket, links or pause |
| Outpost `client.syndication.quoteDepositBudget(budget)`             | Native `bigint` budget → `NativeDepositBudgetQuote`, same method/result on ETH and SOL                                  | No signing or wallet balance required; gas, rent, readiness, state drift and share rounding are separate                                       |

Core prices single-pool and two-hop trades with `quoteSwap` and
`quoteSwapRoute`. Swap and LP output
minima use the same tolerance helper. `getSyndicationAllowance` projects the
observed release or return budget from depot block time.

### Reuse and composition

Use the existing `OutpostClient.create` facade. The same budget call works on
its runtime-selected ETH/SOL result, without a second client factory or a
Hub/API wrapper. Existing principal-based deposit methods keep their current
semantics. Core fee, pool and tolerance helpers accept caller-supplied state and
work without wallets, RPCs or hosting dependencies.

Core prices the Wire order and checks recipient minimums. Outpost verifies
chain-specific inputs and calls the producer's pricing code. A provider can
compose those results without copying the math into each consumer.

For the provider, read independent chain state concurrently with bounded
concurrency, then price dependent legs in order. Reuse verified clients; scope
cached observations by deployment, contract/config identity and commitment with
an explicit freshness limit. SDK quote methods do not hide a cache. Enforce a
request deadline and retain known legs when another read fails, leaving
unsupported totals unknown. A read-time interval alone is not proof of a
coherent snapshot. Benchmark before adding a database or streaming service.

### Deposit budget semantics

```ts
// client is returned by OutpostClient.create for a verified deployment.
const deposit = await client.syndication.quoteDepositBudget(nativeBudget)
// deposit.depositAmount is the argument to the existing chain-specific deposit method.
// No deposit is submitted by this quote.
```

All fields are `bigint` in the relevant native/LIQ base units:

| Field                  | Meaning                                                                  |
| ---------------------- | ------------------------------------------------------------------------ |
| `budget`               | Maximum offered native debit, excluding gas/rent                         |
| `depositAmount`        | ETH: gross native value. SOL: LIQ principal, with its fee charged on top |
| `protocolFee`          | Already included in `nativeDebit`; never subtract it twice               |
| `nativeDebit`          | Deposit plus any additional protocol fee                                 |
| `expectedLiquidAmount` | Estimated external LIQ before share/mint/transfer rounding               |
| `unspentBudget`        | Native left in the source wallet; not an asynchronous refund             |

ETH verifies the manager's token at the pricing block. Pass `{ syndicate: true }`
to check the custody pool at that block too. First mints pay no fee. For later
mints the verified 0.5.2 and 0.6.0-preview.2 managers cap `procFee` at
`totalShares()` in wei. The 0.4.3 and 0.5.0-preview.1 managers charge the full fee.
A budget that leaves no positive principal throws `NativeDepositRejected`.

SOL reads GlobalConfig and
PayRateHistory in one RPC context, checks account ownership and decodes both
with the verified core IDL. Each call obtains a fresh observation.

For a SOL budget `B`, scale `S` and fee numerator `r`, the largest affordable
principal is `floor(B*S/(S+r))`. The extra fee is `ceil(principal*r/S)`.
The preview uses the producer WASM for the fee ratio. Earlier suites retain
their existing pay-rate calculation.

### Native order acquisition

For the verified preview pool suites, supply a fixed native budget in wei or
lamports. Compare LIQ receipts, preferring staking on ties. A pool purchase
has no deposit principal. Feed its conservative `expectedLiquidAmount` and
`expectedReceipt` into Core. Keep `unspentBudget` in native units separate
from the LIQ left on Wire. The pool fee is already reflected in the output.

- `quoteEthereumAcquisition(client, budget, blockTag)` checks the gross pool
  output against the syndication ceiling before deducting the
  [origin allowance](https://github.com/Wire-Network/wire-ethereum/blob/2aa7ab37/contracts/outpost/EthSwapOrigin.sol#L107-L137)
  of one share in token units plus two atoms. The deposit uses the post-mint
  share value. A pool fee of `null` means the view embeds the charge. Check
  the block hash before and after the policy and pricing reads. An unavailable
  pool view fails closed, even when execution could fall back to staking.
- `quoteSolanaAcquisition(client, authority, budget, simulationFeePayer)` needs
  verified quote WASM. The authority identifies the pool. Supply the buyer's
  public key or another account that can cover the simulated fee.
  One unsigned vault-claim simulation provides the pricing slot, fee history,
  stake reserve, supply, distribution shares, fee counters, rent and inventory.
  [Capacity](https://github.com/Wire-Network/wire-solana/blob/620852ac/programs/liq-swap/src/conversion.rs#L100-L147)
  is remaining mint room, bounded separately for each holder. Direct staking
  floors the affordable principal and rounds its debit up. The pool uses
  producer WASM. During epoch rewards only inventory can fund the purchase.
  A missing epoch sysvar means inactive. Other missing inputs fail the read.
  This models an empty user account and unused ephemeral stake addresses.
  Check actual balances, stake seeds and admission before execution.

These estimates use the preview pool interfaces. Matching the order gateway,
its configured pools and deployed programs remains a release prerequisite.
The quote does not verify a deployed order endpoint or reserve capacity.

### Native pool quotes

The [Ethereum](https://www.npmjs.com/package/@wireio/outpost-ethereum-artifacts/v/0.6.0-preview.2)
and [Solana](https://www.npmjs.com/package/@wireio/outpost-solana-artifacts/v/0.6.0-preview.3)
previews add optional pool clients to `OutpostClient.create`. Supply
a trusted profile for the deployed build. Matching IDLs alone cannot verify
`liqsol_core`. If the executable differs, use the deployment's artifact
handoff to build a matching producer package. Keep the profile immutable
and recreate the client after an upgrade. Omit a pool only when using
other capabilities on a verified deployment.

**Ethereum** — Supply the usual proxy, implementation and digest fields in
`ethereum.contracts.LiqETHSplitParityPool`. The V4 token, manager and withdrawal
queue must match the pool. Both methods read the contract view, linked
addresses and pause flags at the returned block height. Pass a numeric height
as the second argument to either method to share a pricing block across reads.
Omit it for a standalone quote at the observed head. For a combined quote,
verify the hash at that height before and after pricing.

```ts
const buy = await ethereum.nativePool.quoteNativeToLiq(budgetWei)
const spentWei = budgetWei - buy.nativeRefund
const sale = await ethereum.nativePool.quoteLiqToNative(liqEthAtoms)
```

`output` is in the destination's base units. Refill costs are included.
A nominal liqETH quote precedes any recipient share rounding.

**Solana** — The preview requires `options.quoteWasm` as a `Uint8Array` for
pool pricing and for `quoteDeposit`, `quoteDepositBudget` and `deposit`.
The transaction builder rechecks the fee, even after a prior quote. Retained
suites use their original fee calculation. In Node, resolve `SolanaQuoteWasmSpecifier`
relative to the SDK entrypoint. In a browser, serve the matching producer's
`NativePoolArtifactManifests.solana.quoteHelper.path`. The SDK checks the digest before
instantiating the module. The package contains no pool executable. For
pool quotes provide `solana.programs.liqSwap` with the program address,
ProgramData address and SHA-256, IDL SHA-256 and the trusted deployment's
`programBinaryLength` and `programBinarySha256`. Never derive trust from
the RPC being checked.

```ts
const pricing = await solana.syndication.readDepositPricing()
const pool = solana.nativePool
const terms = pool.getDepositPricing(pricing)
const room = pool.mintCapacity(terms.mintRatio, costRoom, feeRoom)
const buy = pool.quoteNativeToLiq({
  ...purchase, ...terms, maximumMint: room < shareRoom ? room : shareRoom
})
const sale = pool.quoteLiqToNative(saleInput)
```

The caller supplies [post-yield balances and limits](https://github.com/Wire-Network/wire-solana/blob/ba820a3e4d783423b327d976bcf13223a542f928/programs/liq-swap/QUOTES.md)
at one slot. Use spendable lamports after rent, fee basis points, LP supply,
recipient headroom, a positive minimum, and for buys the live refill settings
and mint limits. Preserve the raw ring order and match the slot returned
by `readDepositPricing()`. Omit an unverified leg if observations disagree
or are incomplete. A sale needs no deposit read. These are indicative
prices and do not reserve capacity or prove execution.

A budget quote can fall below the configured minimum. Check `read(owner)`
for admission gates, pauses and spendable balances. A block height or slot
covers the pricing inputs alone. Wallet reads, chain finality and other legs
require separate checks. Refresh before submission and allow for gas and rent.

### Draft v4 orders

Use `contracts.sysio.swap.quoteSwapOrder` for the [holder-authorized
order](https://github.com/Wire-Network/wire-sysio/pull/962). Ordinary
`quoteSwapRoute` fixes intermediate spend and can leave a WIRE remainder.
An order spends all first-hop proceeds in the second swap, then checks
desyndication fees and net return. Leave the original route unchanged.

```ts
import { contracts } from "@wireio/sdk-core"
import { createSolanaSalePricing } from "@wireio/sdk-outpost"

const { quoteSwapOrder, quoteSwapOrderSettlement } = contracts.sysio.swap
const order = quoteSwapOrder({
  pools: [sourcePool, destinationPool],
  syndication: sourcePolicy,
  desyndication: destinationPolicy,
  expectedMint: deposit.expectedLiquidAmount,
  expectedReceipt: deposit.expectedReceipt,
  slippageBps: 100
})
const priceSale = await createSolanaSalePricing(quoteWasm)
const snapshot = await solana.readNativePoolSaleSnapshot(
  poolAuthority,
  payoutOwner,
  simulationFeePayer
)
const sale = priceSale(snapshot, order.expectedDelivery, order.minimumDelivery)
const minimumLamports = quoteSwapOrderSettlement({ order, ...sale })
```

For ETH → SOL, pass the trusted pool creator's public key to
`readNativePoolSaleSnapshot`. The verified client derives custody addresses
and simulates the vault's `claim_rewards` with signature verification off.
Pass a funded public key as the third argument. Omitting it uses the creator
as payer. The vault cannot pay the fee. Both acquisition and sale simulations
check payer funding. Nothing is signed, broadcast or charged.

A single RPC response supplies the pool state, vault, LP mint, post-claim
liqSOL account and Rent sysvar.
If simulation fails, omit the leg. Never substitute an unsettled balance.
Both sale sizes use the same reserves. Pass an existing payout owner to read
its balance in the simulation. The simulated fee payer and vault are excluded.
Missing, executable, non-system or imprecise accounts cannot establish headroom.
For reserves alone, pass `undefined` as the second argument. Explicitly supplying
zero lamports then models an empty wallet. Recheck headroom before settlement.

For both directions, price expected and minimum LIQ independently against
unchanged reserves. [Solana](https://github.com/Wire-Network/wire-solana/pull/643)
uses a dedicated token account. [Ethereum](https://github.com/Wire-Network/wire-ethereum/blob/2aa7ab37/contracts/outpost/EthSwapSettlement.sol#L227-L265)
sells at most the approved cap and checks a whole-gwei native floor, returned
in wei. A smaller available balance must fund the full minimum. Later delivery
stays with the holder. An anonymous pool price cannot establish a fill.

For SOL entry, `quoteDepositBudgetWithSlot(budget)` returns the same quote plus
the pricing slot and minimum deposit from that read. Check the slot time and
compare the minimum with the separate policy read before using the result.

For direct ETH custody, use `quoteDepositBudget(budget, { syndicate: true, blockTag })`
and `read(owner, blockTag)` at the same block. The capped manager rebases existing
shares by the fee before minting. The projected `expectedReceipt` values the new
shares at the post-mint index. It excludes any rebase on existing custody.
A subsequent transfer from a wallet is a different operation.

These proposals assume receipt at par unless `expectedReceipt` is supplied,
a single release tranche, half the tolerance upstream rounded down and zero
additional settlement margin. Use `desyndication.fee` for the expected cost.
For admissible returns, `maximumFee` covers favorable fills up to the outbound
burst while `minimumReturn` protects net LIQ. Set `upstreamSlippageBps` and `settlementMargin` when policy requires
another split or more headroom. Round all order floors up to enforceable
units. On ETH entry, the contract checks only the gross credit floor. The fixed
Wire spend usually leaves no room for a lower credit. Check the final native floor
once against the expected payout and the proceeds at minimum delivery.
The ordinary floor-rounded `getMinimumOutput` helper has different semantics.

Use `getSyndicationAllowance` with chain time to check gross entry and return
capacity. Low inbound capacity can split a release. A release across multiple
tranches can change fee rounding. Reconcile actual credited input before
execution and keep accepted floors fixed. This quote does not establish
registration, grants, delivery, reserves or complete wallet readiness.

## Provider integration

The service owns the HTTP schema. It can offer anonymous indicative pricing
with exact base-unit strings, fee and capacity observations, minimums, evidence
and missing inputs. Keep incomplete legs explicit. If the destination sale
cannot be verified, show the nominal staking-token delivery and leave native
proceeds unknown. Treat transport settings as observations until measured
settlement times are available.

A customer can request a price before creating a Wire account. Execution
requires a holder, both wallet links, the applicable grants and immutable
terms that bind the actual deployment and recipient. Publishing a quote
neither registers those terms nor grants permission to spend.

## Hosting boundary

Use a **separate read-only quote deployment**, preferably Lambda plus API
Gateway for the first service. Reusing the `wire-network-api` repository, CI and
infrastructure patterns is reasonable; a separate repository is not required.
The quote handler must not bootstrap the account/faucet/council signer modules
or receive their keys. Its only secrets should be restricted RPC/provider
credentials when needed.

The service owns endpoint selection, request validation, caching, timeouts and
telemetry. SDKs own arithmetic and verified chain adapters. No AWS resources or
API routes are created by these helpers. Shared-account stack placement and
exact resource reuse still need infra confirmation.

## Sources and verification scope

- [Sysio fee/minimum rules](https://github.com/Wire-Network/wire-sysio/blob/b9639521da8ea5d36f01203d49557f5545d01abf/contracts/sysio.synd/src/sysio.synd.cpp#L463-L492).
- [Solana deposit principal plus fee](https://github.com/Wire-Network/wire-solana/blob/c6d871da1fc2bb926e445f18f25f969354624bc8/programs/liqsol-core/src/instructions/deposit/deposit_handler.rs).
- [Ethereum native pool](https://github.com/Wire-Network/wire-ethereum/pull/347)
  and [Solana native pool](https://github.com/Wire-Network/wire-solana/pull/625),
  including the [Solana pricing helper](https://github.com/Wire-Network/wire-solana/pull/640).
  Pool support requires a matching artifact package and verified deployment.

Deterministic regressions cover rounding, large integers, gross minima,
nonpositive net, exact SOL budget maximality, fee-free/fee-charged ETH, RPC
failures, changing fee observations, ceiling-fee boundaries and public CJS/ESM
declarations, including the runtime-selected client facade. They do not
constitute live fee parity, a deployed cross-chain swap or a clean
registry-install release check.
