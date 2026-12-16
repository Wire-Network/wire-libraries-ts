# Reusable swap quote helpers and provider contract

Use these helpers to price individual legs and two-pool trades on Wire.
The HTTP response below is a proposed provider contract. A quote does not
reserve capacity or execute a cross-chain transfer.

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

A future cross-chain composer belongs in SDK Outpost, which already depends on
Core. It should combine these domain results with verified producer pool quotes;
it must not recreate their arithmetic. The service owns the versioned HTTP
schema and serialization. Hub and aggregator adapters consume that schema,
without duplicating quote rules.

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

ETH reads the supply and, when supply is positive, the processing fee at the
same block height. First-mint quotes have no fee. SOL reads GlobalConfig and
PayRateHistory in one RPC context, checks account ownership and decodes both
with the verified core IDL. Each call obtains a fresh observation.

For a SOL budget `B`, scale `S` and fee numerator `r`, the largest affordable
principal is `floor(B*S/(S+r))`. The extra fee is `ceil(principal*r/S)`.
The registered releases predate the pool quoter and retain their existing
deposit calculation.

`solana.syndication.readDepositPricing()` returns the RPC slot, minimum deposit,
fee multiplier and raw ring in account order. With a matching producer build
that exports `createLiqSwapQuoter`, pass the result directly to
`quoter.getDepositPricing(snapshot)`. Its mint ratio and minimum are inputs
to native pool purchases. LIQ sales need neither. Only use a pool snapshot
consistent with the observed slot and deployment. The SDK does not yet
register or verify a live pool.

A budget quote can fall below the configured minimum. Check `read(owner)`
for admission gates, pauses and spendable balances. A block height or slot
covers the pricing inputs alone. Wallet reads, chain finality and other legs
require separate checks. Refresh before submission and allow for gas and rent.

### Desyndication and route-wide minimum

```ts
import { contracts, getMinimumOutput } from "@wireio/sdk-core"

const exit = contracts.sysio.synd.quoteDesyndication({
  config: observedPairConfig,
  request: {
    chain_code: observedPairConfig.chain_code,
    token_code: observedPairConfig.token_code,
    quantity: grossShadowUnits.toString()
  }
})
// exit.fee and exit.net are decimal strings in shadow token base units.
// Feed exit.net, after explicit precision conversion, into the destination pool quote.
const minimum = getMinimumOutput(expectedDestinationNativeNet, totalSlippageBps)
```

Use the same gross quantity for bucket admission: desyndication consumes the fee
as well as net output. Missing policy or a read error is not a zero-fee result.
Keep deployed `quotedesynd` as a parity/reference read when supported. This pure
helper does not replace transaction-side `max_fee` enforcement.

Only apply the user's tolerance to the complete expected recipient net. Do not
apply it independently to every hop or refresh the user's original minimum
downward as an order progresses. Zero minimums can result from tiny amounts; the
consumer must refuse unusable execution minima.

## Draft standardized provider response

The HTTP contract should live with the quote service, using these SDK domain
results. Do not publish speculative protocol fields as stable SDK exports yet.
Once the route/fee policy is agreed, promote the shared response types/validator
into SDK Outpost so Hub and service use one contract. Core stays independent of
external-chain clients and hosting.

Suggested request: `POST /v1/swap/quote`, exact-input mode, deployment ID,
source/destination asset identities, integer input budget, integer total
slippage basis points and optional sender/recipient. An unconnected price
request must remain possible. RPC URLs and deployment addresses are server-owned
configuration, not arbitrary request inputs.

| Response group | Required meaning                                                                                                         |
| -------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Identity       | `schemaVersion`, `quoteId`, `quotedAt`, `expiresAt`, immutable deployment/config fingerprint                             |
| Assets/amounts | Chain ID or genesis + address/mint or Wire issuer/symbol/precision; all serialized base-unit amounts are strings         |
| Input/output   | Requested budget, consumed amount, unspent budget; expected recipient net and original minimum, nullable when incomplete |
| Legs           | Ordered operation/venue, input/output, snapshot and fee references; atomic group when the execution really is atomic     |
| Costs          | Fee asset/amount, known/estimated/unknown, included or additional, payer; each charged amount counted once               |
| Price impact   | Defined benchmark and reference output; separate from execution slippage and optional USD valuation                      |
| Constraints    | Hard protocol limit versus advisory capacity; binding leg, exact amount and observation time                             |
| Timing         | Modeled range or measured distribution with assumptions; unknown when unsupported; fallback path separate                |
| Evidence       | Per-chain block/slot/commitment, read time/range and coherence; cross-chain reads are not one atomic snapshot            |
| Readiness      | Indicative/executable distinction, complete/partial state, blocker reason codes; no invented execution capability        |
| Policy         | Approved route/fallback policy and minimum exceptions, separate from unsigned pricing; quote ID is not an intent hash    |

Keep the quote's concerns independent: complete pricing can still have blocked
execution, and a missing timing estimate does not erase known token amounts. An
unknown cost affecting recipient net prevents a complete output; separately paid
gas can remain unknown with an explicit affordability warning. Gas paid outside
the route must not be subtracted from recipient output. Quote expiry is a
freshness deadline, not a reservation or guaranteed price.

Example partial response fragment (illustrative identifiers, no live price):

```json
{
  "schemaVersion": "1",
  "mode": "indicative",
  "completeness": "partial",
  "input": { "assetId": "source-native", "budget": "1000000000" },
  "output": {
    "assetId": "destination-native",
    "expectedAmount": null,
    "minimumAmount": null
  },
  "slippage": { "totalBps": 100, "enforcement": "unavailable" },
  "readiness": {
    "status": "blocked",
    "reasons": [
      { "code": "EXIT_POOL_QUOTE_UNAVAILABLE", "legId": "native-exit" },
      { "code": "ROUTE_EXECUTION_NOT_DEPLOYED", "legId": "wire-execute" }
    ]
  },
  "timing": { "basis": "unknown", "rangeSeconds": null }
}
```

A complete quote is composed in order: native budget → mint →
syndication/release → both depot swaps → desyndication → native exit → recipient
net. Convert precision explicitly and retain dust/remainders. The existing
two-pool route spends a fixed intermediate minimum and can leave WIRE in the
wallet; do not confuse that behavior with a future router spending both
execution-time outputs atomically.

ETH/SOL exit-pool pricing must come from producer-owned contracts/kernels and
verified artifacts. This change does not implement new pool quotes, an operator
gas tariff, an epoch ETA, routed execution, refund policy, reservation or a
full-route composer. Unknown required fees prevent a complete total. Wire's flat
desyndication fee already covers external relay cost under its current contract
policy; do not silently add a second operator gas charge for the same work.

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
