# @wireio/sdk-core

TypeScript and JavaScript SDK for Wire: chain RPC, asset and key types,
serialization, transaction signing, and typed system-contract access. Ships ESM
and CommonJS builds with TypeScript declarations.

[npm](https://www.npmjs.com/package/@wireio/sdk-core) ·
[API reference](https://Wire-Network.github.io/sdk-core/) ·
[Tests and examples](https://github.com/Wire-Network/wire-libraries-ts/tree/master/packages/sdk-core/tests)

- [Installation](#installation)
- [Quick start](#quick-start)
- [System contracts](#system-contracts)
- [ED wallet signatures](#ed-wallet-signatures)
- [Desyndication request decoding](#desyndication-request-decoding)
- [Depot swap quotes](#depot-swap-quotes)
- [Pool pricing and valuation](docs/pool-pricing.md)
- [Development](#development)

## Installation

```sh
npm install @wireio/sdk-core
```

## Quick start

Replace the URL with your selected Wire network's chain RPC endpoint. This
client can read chain state without a signer.

```ts
import { APIClient, contracts } from "@wireio/sdk-core"

const api = new APIClient({ url: "https://your-wire-rpc.example" })
const info = await api.v1.chain.get_info()
const sysio = contracts.sysio.createClient({ client: api })
const proposals = await sysio.msig.tables.proposal.query({ scope: "alice" })

console.log(info.chain_id.toString(), proposals.rows)
```

## System contracts

`contracts.sysio.createClient({ client })` exposes the generated
`SysioContractDefinitions` registry. Actions and tables are typed from
`SysioContracts.SysioContractMapping`. Use `sysio.<contract>` for a known
contract or
`sysio.getSysioContract(SysioContracts.SysioContractName.<contract>)` when
selecting one dynamically. Account overrides belong in the client's `contracts`
option; defaults use the standard system accounts.

### Prepare and submit actions

Using the client above, prepare an unsigned action with explicit authorization.
An approval names the proposal contents the approver reviewed, so read the
proposal once, review its decoded transaction, and approve that same proposal:

```ts
const { msig } = contracts.sysio
const proposal = await new msig.MsigClient({ client: api }).getProposal(
  "alice",
  "upgrade1"
)
const transaction = msig.unpackProposalTransaction(proposal)
const abis = await Promise.all(
  transaction.actions.map(async ({ account }) => ({
    contract: account,
    abi: (await api.v1.chain.get_abi(account)).abi
  }))
)
const actions = msig.decodeProposalTransactionActions(transaction, abis)
// Show `actions` to the approver and continue only once they confirm them.
const approve = sysio.msig.actions.approve.prepare(
  {
    proposer: "alice",
    proposal_name: "upgrade1",
    level: { actor: "bob", permission: "active" },
    proposal_hash: msig.assertProposalHash(proposal).toString()
  },
  { authorization: ["bob@active"] }
)
```

`prepare` returns an ABI-encoded `Action` when a local runtime codec or supplied
ABI can encode it, otherwise a typed `AnyAction` payload. `APIClient` resolves
the deployed ABI when that payload is pushed. To submit, configure the API
client's `signer`, then use `api.pushTransaction(approve)` or the action's
`invoke` method. Preparing an action does not sign or broadcast it.
Authorization defaults to empty and must be supplied for writes.

### ED wallet signatures

Use native-base58 `PUB_ED_<Solana address>` public keys; the decoded key must be
32 bytes. `APIClient` accepts an
external wallet's 64-byte detached signature through its `SignerProvider` and
embeds that signer's public key. Wire ED signatures are always 96 bytes:
`[public key (32) | signature (64)]`, including `SIG_ED_` text and ABI encoding.
Transaction signing uses the lowercase digest hex as UTF-8, matching libfc.
`PrivateKey.signDigest` and `Signature.verifyDigest` use that same ED domain;
`signMessage` / `verifyMessage` use the supplied message bytes directly.

For manual composition, use `Signature.fromRaw(detachedBytes, KeyType.ED, publicKey)`.
`Signature.from(Crypto.sign(secret, message, KeyType.ED))` also retains the public
key, so local-key and external-wallet paths use the same codec.
Already embedded 96-byte signatures can be parsed without an additional key;
when one is supplied, the embedded key must match. AuthEx proofs use the same
codec. The retired 65-byte padding helpers and transaction public-key extension
are removed; do not pad signatures or add an `extPubKey` extension. All transaction
packing paths preserve the complete signature.

Upgrade both producers and verifiers of off-chain `SIG_ED_` messages together
(for example, a web app signing Council profiles and its API verifying them).
Older SDK releases expect detached signatures there and cannot verify the new
embedded-key representation.

## Read state and use domain clients

`tables.<name>.query(options)` returns ABI-decoded rows, with ABI `bool` fields
as booleans, and pagination metadata; `first` returns the first row or `null`
for an empty page. A page holding a string row, which the node returns for a row
it could not ABI-decode, throws `ContractTableRowDecodeError` carrying the page;
a generic `ContractTableClient` instead passes every row, strings included, to
its descriptor's decoder. Typed reads accept `json: true` and refuse
`json: false`; read hex rows with `client.v1.chain.get_table_rows`. Set the
correct scope and key bounds, and follow pagination when reading a table rather
than one exact key.

| API under `contracts.sysio`                              | Purpose                                                    |
| -------------------------------------------------------- | ---------------------------------------------------------- |
| `authex.AuthexClient`                                    | External-wallet links and proof creation                   |
| `msig.MsigClient`                                        | Multisig proposals and approval compatibility              |
| `chains.ChainsClient`                                    | Chain identity, activation and depot state                 |
| `tokens.TokenRegistryClient`                             | Canonical asset metadata                                   |
| Generated `opreg`, `synd`, `bond`, `liq`, `swap` proxies | Depot collateral, syndication, bonds, shadow LIQ and pools |

Use domain clients for workflow behavior and generated proxies for action/table
access. The chain registry describes protocol identity and activation; RPC URLs,
explorers, wallet adapters and application capabilities remain caller
configuration. The former external reserve and swap-underwriter clients are
removed.

`msig.MsigClient` encodes named proposal bounds for the detected endpoint transport,
independently of the contract profile. Unknown profiles use bounded scoped reads
with local name filtering; ABI failures are logged and detection retries on later calls.
Read-only execution failures remain errors; their table fallback is limited to a
disabled or missing read-only endpoint. Approval rows alone do not
prove executable authority: invalidations, current permissions and delay still apply.

`msig.buildProposeAction` authorizes `propose` with `{proposer, sysio.payer}`
followed by the proposer's permission (`active` by default), as the contract
requires. The proposer pays the action's CPU and NET, including the proposed
transaction's bytes, in addition to the proposal's RAM. Sign with a key of the
proposer's permission; the `sysio.payer` entry needs no key of its own.

`msig.buildApproveAction` always carries `proposal_hash`, the sha256 of the
proposed transaction (its transaction ID). `approve` refuses an approval without
it and records one only while the proposal holds those contents, so a proposal
cancelled and re-proposed under the same name does not collect it. Take the hash
from the proposal the approver reviewed: `msig.assertProposalHash(proposal)`
returns the hash of its packed transaction when it equals the proposal's
`trx_hash`, and refuses a proposal missing either or whose two differ.

`assertProposalHash` refuses rows that record no `trx_hash`: proposals stored by
a `sysio.msig` from before chunked storage, or by another msig deployment. For
those, review the inline `packed_transaction` and approve
`msig.hashProposalPackedTransaction(proposal)` of the same proposal; the
contract checks that hash against the inline bytes.

For Wire KV table pagination, call `get_table_rows<string>(...)` and pass the
returned `next_key` unchanged as the next bound (`lower_bound` forward,
`upper_bound` in reverse). Rows contain the table values for object and encoded
KV keys. Legacy endpoints retain typed cursors and user-defined row fields.

The shared reader discovers the endpoint transport with a one-row binary read
in the requested table/scope, then caches the observed format on that API client.
Concurrent discovery is shared, including retries after an empty probe. Malformed,
empty or failed probes are never cached. Failures propagate to matching queries;
other queries may discover the format from their own table, scope or index.
A terminal empty page needs no probe. Direct `getTableRowsFormat` calls return
`undefined` when a terminal empty probe cannot establish a format; callers must
handle that result before using the format. An incomplete empty probe raises an
error so a partial read cannot appear complete. Discovery
uses the endpoint response independently of contract ABI metadata.

Applications with a verified endpoint format can skip discovery by constructing
`APIClient` with `tableRowsFormat: API.v1.TableRowsFormat.wireKv`,
`legacyPayer` (legacy endpoints honoring `show_payer`), or `legacy` (bare rows,
including endpoints ignoring `show_payer`). This setting is SDK-local. It is
also required when a nonterminal response's format cannot be discovered.
Create a new API client when changing endpoints or after a transport upgrade.
Custom providers should consistently route each client to one endpoint format.

`show_payer: true` populates `ram_payers` alongside rows where supported.
Unsupported or missing payers remain undefined. `getRows` preserves opaque
bounds and the caller's options. AuthEx credit reads use the same decoder while
validating exact identity, token and amount. Multisig lookup bounds use the
endpoint transport independently of the contract's action capabilities.
Chain registry pagination reports missing or repeated continuations as errors.

### Funds waiting for an external wallet

`contracts.sysio.authex.readUnlinkedFunds(api, publicKey)` accepts an EM or ED key
and returns its canonical key, native address, chain kind, and optional `Asset`
amounts `wire` and `liq`. It reads unclaimed imported WIRE (`sysio.dclaim::unmapped`)
and released shadow LIQ (`sysio.synd::parked`) using bounded KV lookups and exact
full-address/key matching. RPC failures and undecodable rows reject. Absent or zero
amounts from valid responses are `undefined`.

```ts
const funds = await contracts.sysio.authex.readUnlinkedFunds(api, walletPublicKey)
console.log(funds.address, funds.wire?.toString(), funds.liq?.toString())
```

Pending syndication intake, future yield and account-scoped `pclaims` are excluded.
This is a current-state read, not a finality guarantee or permission to sponsor an
account. Applications must verify wallet ownership and enforce their own sponsorship
limits. Account creation, AuthEx linking (which sweeps waiting funds), and a later
WIRE claim are separate actions. `externalWalletIdentity(publicKey)` exposes the
same validated EM/ED native-address derivation without an RPC call.


## Syndication settlement

Read `synd.tables.ledger` through the system contract client. Match both
`chain_code` and `token_code`. A positive `unsettled_invalid` means Wire must
finish settling invalid envelopes before issuing new underwriting requests
for that pair. Existing bonds and releases have their own status. Older
deployments can omit the counter. See [Sysio #930](https://github.com/Wire-Network/wire-sysio/pull/930).

## Desyndication request decoding

`contracts.sysio.synd.decodeDesyndicateLIQ(queueout)` accepts generated
`SysioContracts.SysioMsgchQueueoutAction` data from a decoded public trace.
It validates the attestation type, destination and required correlation fields,
then returns the producer-owned `DesyndicateLIQ` model: `requestId`, `chainCode`,
`amount.tokenCode` and `amount.amount` remain `bigint`; `user.address` remains
native public-key bytes. No RPC, signing or unit conversion occurs.

```ts
const request = contracts.sysio.synd.decodeDesyndicateLIQ(queueout)
const requestId = request.requestId.toString() // retain precision for event matching
```

Callers must verify canonical Wire execution, match `queueout` to the originating
`desyndicate` action by inline ancestry, and match the ID, recipient, token and
amount to a successful payout on the correct outpost. Decoding alone does not
prove delivery. Unknown protobuf fields retain the producer runtime's handling.

## Depot swap quotes

`contracts.sysio.swap.quoteSwap(options)` estimates one exact-input trade from
caller-supplied state. It performs no RPC, signing or action assembly. Supply a
generated `SysioContracts.SysioSwapCurrencyStatsType` pool row, an
`ExtendedAsset` input (`{ contract, quantity }`), and explicit integer
`slippageBps` from `0` to `9999`. The input's issuing contract and full symbol,
including precision, must match a pool leg.

The result's `grossOutput`, `fee`, `output`, `minimumOutput` and `accruedYield`
are extended assets with exact quantity strings. Fees are denominated in the
output token; `output` is net of fees. Pending and banked WIRE yield is added to
the WIRE reserve before pricing.

### Source revision

Arithmetic follows Wire SYSIO revision
[`a16738c488e8a821f06e1fa7d3188b98f4e35207`](https://github.com/Wire-Network/wire-sysio/tree/a16738c488e8a821f06e1fa7d3188b98f4e35207):
[`sysio.swap.cpp`](https://github.com/Wire-Network/wire-sysio/blob/a16738c488e8a821f06e1fa7d3188b98f4e35207/contracts/sysio.swap/sysio.swap.cpp)
(`process_exch`, `quote_out`, `accrue`, `owed_yield`) and
[`shadow_yield.hpp`](https://github.com/Wire-Network/wire-sysio/blob/a16738c488e8a821f06e1fa7d3188b98f4e35207/contracts/sysio.opp.common/include/sysio.opp.common/shadow_yield.hpp).
Check the deployed contracts against this revision before relying on parity.
Rounding is gross output floor → fee floor (minimum one output unit when both
rate and gross output are nonzero) → net output. Slippage tolerance is applied
after fees and the minimum output is floored.

### Obtain the quote state

Read all rows from the same selected depot and state snapshot. For a pool with a
`yield_leg`, both holder and index lookups are required:

| Input           | Table      | Contract (`code`)                            | Scope                          | Primary key                             |
| --------------- | ---------- | -------------------------------------------- | ------------------------------ | --------------------------------------- |
| `pool`          | `stat`     | Deployed swap account, normally `sysio.swap` | Swap account                   | LP token symbol code from `pool.supply` |
| `yield.account` | `accounts` | `pool.yield_leg.contract`                    | **Swap account**, not the user | Symbol code from `pool.yield_leg.sym`   |
| `yield.index`   | `yieldidx` | `pool.yield_leg.contract`                    | Yield-leg contract             | Same yield-leg symbol code              |

These KV tables use JSON key bounds, with `symbol_code` encoded as a decimal
string and an exclusive upper bound. The following continues the quick start and
illustrates exact-key lookups; choose the LP symbol and input from your
deployment:

```ts
import { Asset, SysioContracts } from "@wireio/sdk-core"

/** Selects exactly one symbol-code key, including when its row is absent. */
function symbolBounds(symbol: string) {
  const code = Asset.SymbolCode.from(symbol).value
  return {
    lower_bound: JSON.stringify({ symbol_code: code.toString() }),
    upper_bound: JSON.stringify({ symbol_code: code.adding(1).toString() }),
    limit: 1
  }
}

const pool = await sysio.swap.tables.stat.first<string>(symbolBounds("LIQETHP"))
if (!pool) throw new Error("Pool not found")

let yieldSnapshot: contracts.sysio.swap.SwapYieldSnapshot | undefined
if (pool.yield_leg) {
  const shadow = contracts.sysio.getSysioContract(
    SysioContracts.SysioContractName.liq,
    { client: api, contract: pool.yield_leg.contract }
  )
  const bounds = symbolBounds(Asset.Symbol.from(pool.yield_leg.sym).name)
  const account = await shadow.tables.accounts.first<string>({
    ...bounds,
    scope: sysio.swap.account.toString()
  })
  const index = await shadow.tables.yieldidx.first<string>(bounds)
  yieldSnapshot = { account, index }
}

const quote = contracts.sysio.swap.quoteSwap({
  pool,
  input: { contract: "sysio.liq", quantity: "1.000000000 LIQETH" },
  slippageBps: 50,
  yield: yieldSnapshot
})
console.log(quote.output, quote.minimumOutput)
```

- **Coherence:** ordinary live `get_table_rows` calls are separate reads, not an
  atomic or block-pinned snapshot. For a coherent quote, obtain these rows from
  a caller-provided indexed or snapshot view fixed to one block ID on one chain.
  With live RPC only, re-read the entire row set and retry if it changes; label
  the result indicative even when successive reads agree. Refresh before review
  and submission. The helper cannot verify state coherence or deployment
  identity.
- **Absent rows:** `first` returns `null` after a successful empty exact-key
  lookup. Pass that value explicitly as `yield.account` or `yield.index`; if
  both are verified absent, pass `yield: { account: null, index: null }`. Never
  turn a failed read into `null`, omit an unread row, or substitute a fabricated
  zero row. Only pools without `yield_leg` may omit `yield`. An absent holder or
  an absent/zero index contributes zero accrued yield, matching the pinned
  contract.
- **Holder balance:** use the swap contract's entire holding, including
  deposited LIQ, plus its `index_checkpoint` and `owed_wire`. Pool reserves
  alone are insufficient. Preserve large integer fields as decimal strings; do
  not convert them through JavaScript `Number`.

### Execution limits

This is a single-pair estimate, not execution readiness or guaranteed
settlement. The caller must check authority, Andon, custody coverage and output
delivery, reject zero output/minimum dust quotes, and enforce the minimum output
on-chain. Tolerance is caller policy, not a fee or validity guarantee. The
helper rejects unsafe numeric inputs, malformed values and overflow; it does not
model corrupt uint128 wraparound. For two-pool routing, use the composition
helper below. Unit vectors cover
arithmetic; they do not establish live deployment parity.

### Two-pool routes and transfer allowance

`contracts.sysio.swap.quoteSwapRoute({ pools: [first, second], input, slippageBps })`
composes two distinct pools from the same depot. Read both pool/yield snapshots
as one set using the coherence rules above. It returns `first`, `second`, the
fixed `intermediate` spend, estimated `remainder`, and `referenceOutput` used to
set the original route minimum. The reference prices the full first-hop output;
`second.output` estimates delivery from the fixed intermediate spend. The first minimum funds
the second hop; the final minimum uses one end-to-end tolerance. Execute both
hops atomically with those minima. Excess intermediate tokens remain in the
wallet. `SwapRouteMinimumError` identifies dust or an unsatisfied route minimum;
malformed state and token mismatches remain errors. This is not route discovery
or cross-chain execution.

`getMinimumSwapRouteInput` accepts the same options with `input` set to the
available balance. It returns the first usable source amount in base units.
Rounded intermediate spends can make a larger amount fail. Requote the chosen
amount against fresh state before review.

`contracts.sysio.synd.getSyndicationAllowance({ config, bucket, direction, chainTime })`
projects the current time-based release/return bucket from generated `syndconfig`
and `buckets` rows and observed depot block time. It returns exact base-unit
`available`, `burst` and per-second `refill`. Supply an explicitly verified absent
bucket as `null`; failed or incomplete reads cannot establish allowance. Pair and
direction mismatches, unsafe integers and backwards observations are rejected.
This follows the [time-based bucket implementation](https://github.com/Wire-Network/wire-sysio/blob/623479394b331239fe05d503aa1222fbc4c95e69/docs/sysio-synd.md).
Retained epoch-based deployments require their existing consumer read path.

Allowance is advisory, not reserved capacity: inbound principal can release in
tranches, whereas a desyndication must fit its full gross amount including fees.
Source buffers, underwriting shortfalls, custody stops and outpost delivery are
separate observations. Neither helper establishes available underwriting capital
or a delivery ETA. Consumers retain observation identity/time, refresh before
signing, simulate candidates and enforce the actual contract checks. OPP limits
do not restrict depot-only swaps. Gas pricing and cross-chain execution are not
included.

### Reusable quote amounts and desyndication

`getMinimumOutput(expectedNet, slippageBps)` floors one tolerance against exact
`bigint` recipient units. `contracts.sysio.synd.quoteDesyndication({ config, request })`
mirrors the generated `quotedesynd` request/result using a supplied policy row;
fees and net are exact strings. Capacity, wallet links and execution remain separate.
See the [shared quote composition guide](https://github.com/Wire-Network/wire-libraries-ts/blob/master/packages/sdk-outpost/docs/swap-quotes.md).

### Native swap orders

Use `contracts.sysio.swap.quoteSwapOrder` for an indicative ETH → SOL or SOL →
ETH order. The
[WIRE order](https://github.com/Wire-Network/wire-sysio/blob/2b98a3347902/contracts/sysio.swap/sysio.swap.cpp#L455-L504)
spends the entire first output in the second pool. The Hub's `quoteSwapRoute`
has a different spending rule.

Supply both coherent LIQ/WIRE snapshots in trade order, the matching
`sysio.synd` configuration rows as `syndication` and `desyndication`,
`expectedMint` after entry fees, and `slippageBps`. Supply `expectedReceipt`
when the custody estimate reflects share rounding. Omitting it models a receipt
equal to the mint. Both amounts use liqETH wei or liqSOL base units. The
supported
[v4 bootstrap pairs](https://github.com/Wire-Network/wire-tools-ts/blob/018ee1bb8736abfcf9c05b2f882a5bdc2b9299d4/packages/cluster-tool/src/Constants.ts#L246-L259)
are `ETHEREUM` with `LIQETH` and `SOLANA` with `LIQSOL`. Verify the registered
pair symbols, chain families and exact policy keys independently. The helper
does no discovery, RPC or execution.

To spend only part of the projected release, pass an exact `input` such as
`{ contract: "sysio.liq", quantity: "0.500000000 LIQSOL" }`. The issuer, symbol
and precision must match the source pool. With a 0.600000000 LIQSOL credit
and no release fee, the quote spends 0.500000000 and shows 0.100000000 LIQSOL
as `remainder` on Wire. Omit `input` to spend the full projected net release.
The quote rejects zero or underfunded spends.

The [Sysio order](https://github.com/Wire-Network/wire-sysio/pull/962)
separates custody from spend. Price acquisition separately. Both
[origins](https://github.com/Wire-Network/wire-tools-ts/blob/7df72a9d/packages/flow-liq-swap-orders/README.md)
compare staking with a pool purchase. Supply the projected syndicated LIQ
and its custody receipt, excluding any unspent native budget. A source
refund and a LIQ remainder belong to different accounts and units.

- **ETH entry protects the Wire spend.** The
  [Ethereum origin](https://github.com/Wire-Network/wire-ethereum/blob/2aa7ab37/contracts/outpost/EthSwapOrigin.sol#L141-L175)
  checks `minimumCredit` (`minCredit`) in nine-decimal gross shadow units.
  Use the higher of `minimumMint` rounded up to shadow units and the least
  gross credit that funds the quoted `input` after the release fee.
  At 5 bps, 999,999,999 gross units fund 999,500,000 net units. A 995,000,000
  floor would leave the order 4,997,500 units short.
- Spending the full net release leaves little or no ETH entry tolerance.
  A deposit fee that pushes credit below the floor reverts the deposit. Requote before
  retrying. Increasing `upstreamSlippageBps` relaxes the return floor but
  cannot lower the funding requirement. At zero upstream tolerance the helper
  rejects a fractional-gwei mint because `grossCredit` rounds down.
- The full gross credit incurs the
  [release fee](https://github.com/Wire-Network/wire-sysio/blob/2b98a3347902/contracts/sysio.synd/src/sysio.synd.cpp#L1086)
  for a single tranche. With an unchanged rate, flooring fees on separate
  tranches can reduce the total fee. Pass distinct, verified net releases for
  the order to `getSwapOrderFundingShortfall(input, releases)`. Wait for zero
  remaining units and verify the holder's spendable balance before execution.
  Extra credit does not change the signed amount.
- Check `grossCredit` against observed release capacity and `grossReturn`
  against the full outbound allowance. `desyndication.fee` is the expected cost.
  For an admissible quote, `maximumFee` uses the fee at `desynd_burst`, the
  largest gross return the current policy can admit. A better fill can then
  pay a higher percentage fee without lowering the recipient's floor. Above
  burst the quote retains the estimated fee for diagnostics only. Recheck
  policy and capacity before using any proposed terms. The
  [order return](https://github.com/Wire-Network/wire-sysio/blob/2b98a3347902/contracts/sysio.synd/src/sysio.synd.cpp#L1724-L1736)
  checks `minimumReturn` (`min_return`) again **after** the fee. Both the fee
  and return use destination shadow units.
- Quote the destination sale separately for `expectedDelivery` and
  `minimumDelivery` in outpost token units. Account for actual share conversion,
  sale fees and available liquidity at each size. Pass recipient proceeds to
  `quoteSwapOrderSettlement({ order, expectedNative, nativeAtMinimumReturn, settlementMargin })`
  in lamports or wei. It returns the native floor in those units, rounded up to
  whole gwei for the
  [ETH pool conversion](https://github.com/Wire-Network/wire-ethereum/blob/2aa7ab37/contracts/outpost/EthSwapSettlement.sol#L227-L265).
  The `min_native` field uses lamports or gwei. The optional margin
  defaults to zero and requires that much extra net above the floor at both
  sizes. Settlement spends at most the approved LIQ cap and must still
  meet the entire native minimum if less LIQ is available. Verify owner
  permissions and balances separately. Later delivery stays with the holder.

The mint and net LIQ floors use `upstreamSlippageBps` (default half the total
rounded down) against their respective quotes. The final floor uses the one
total tolerance against expected net native proceeds. Round all floors up and
refuse unsupported minima. Confirm source and destination capacity, fresh
pricing and actual delivery separately. These estimates establish neither
deployed order support nor a reserved sale.

#### Compare Wire pool fees offline

Run `pnpm --dir packages/sdk-core run bench:swap-fees` from a Libraries
checkout with dependencies installed. The benchmark builds Core and prints
a Markdown report. It runs from source checkouts only. To save the report, run
`node packages/sdk-core/lib/test-cjs/bench/SwapOrderFees.bench.js > swap-fees.md`
afterward. Record the Git revision alongside the fixture version.

The v1 fixture uses the same sandbox receipts for each quote and resets both
simulated pools. Each holds 66.543341600 WIRE, paired with 25 LIQETH or
655.652128429 LIQSOL, with no pending yield.

- **Full** spends the entire release (0.199273824 LIQETH or 5.129431510 LIQSOL).
  Any smaller credit would leave the order underfunded.
- **Fixed** spends 0.19 LIQETH or 3 LIQSOL. The rest stays on Wire.

The gross minimum applies before the return charge. Net and net floor are in
destination LIQ. For example, spending 3 LIQSOL at 500 bp per pool clears
the 0.1 LIQETH gross minimum but leaves only 0.097272773 LIQETH net.

| Fee per pool | Two fees at spot | First LIQSOL spend reaching 0.1 LIQETH gross |
| ---: | ---: | ---: |
| 500 bp | 9.7500% | 2.931271365 |
| 100 bp | 1.9900% | 2.697768338 |
| 30 bp | 0.5991% | 2.659789692 |

These are test scenarios. The two fees at spot cost `1 − (1 − bp/10000)²`.
Depth measures the additional shortfall relative to that fee-adjusted spot
output, including [per-hop rounding](https://github.com/Wire-Network/wire-sysio/blob/2b98a3347902ad3600d9735609b2682d7f74f268/contracts/sysio.swap/sysio.swap.cpp#L513-L526).
The percentages compound. The report truncates them to four decimal places.

The fixture uses [Tools test settings](https://github.com/Wire-Network/wire-tools-ts/blob/7083cbaf989c69323579c205e697d14ed0e317e0/packages/cluster-tool/src/orchestration/steps/RegistrySteps.ts#L87-L133)
for the 500 bp baseline and the return policy at all rates. The
[gross minimum](https://github.com/Wire-Network/wire-sysio/blob/2b98a3347902ad3600d9735609b2682d7f74f268/contracts/sysio.synd/src/sysio.synd.cpp#L478-L497)
is set to 0.1 LIQETH or 0.05 LIQSOL. Deduct 5 bp rounded down plus 0.005 LIQETH
or 0.0001 LIQSOL. The net floor rounds 99.5% of that result up to a shadow atom
(50 of the 100 bp tolerance allocated upstream). The benchmark checks the
0.5 LIQSOL rejection and one atom on either side of each threshold above.
It changes no settings and models no capacity, yield sales or native payout.

### Pool pricing and valuation

`contracts.sysio.swap.getPoolValuation` derives spot rates, USD TVL and LP value
from the existing pool/yield snapshot and explicit token-price references.
`getPoolTwap` calculates historical rates from coherent, nondecreasing on-chain
accumulator observations without submitting transactions. Both are pure; feed
selection, network identity, freshness, caching and cross-pool policy stay with consumers.
See the [pricing guide](docs/pool-pricing.md) for examples, precision, source pins
and the TGE/Hub integration plan.

### Liquidity provision and custody

`contracts.sysio.swap.quoteAddLiquidity` and `quoteRemoveLiquidity` estimate an
exact LP share mint or burn using the same caller-owned pool/yield snapshot as
`quoteSwap`. Mint inputs round up, including the one-basis-point fee on each leg;
burn outputs round down and respect the locked-share floor. Explicit basis-point
tolerance produces maximum inputs or minimum outputs. All amounts retain their
issuing contract and exact precision; no RPC, signing or readiness check occurs.

Use the existing typed `swap` actions through `contracts.sysio.createClient`:
deposit the reviewed input amounts (the first deposit of a token creates its
`evodexacnts` row), then call `addliquidity` with shares/maxima or `remliquidity` with
shares/minima. Unspent deposits and removal proceeds remain in internal custody;
use `withdraw` for a reviewed amount. `closeext` returns the entire remaining
balance, so never close a preexisting row without the user's explicit intent.
Prepared actions can be composed in one transaction through the existing API
client. Callers must refresh state, check balances/authority/Andon, enforce bounds
on-chain and reconcile actual results. No automatic retry or multi-hop routing
is provided.

These calculations follow [`sysio.swap` share accounting](https://github.com/Wire-Network/wire-sysio/blob/6508c9e8f4044df8d5acb082a7af3be6a80cd9a0/contracts/sysio.swap/sysio.swap.cpp)
and its [integer AMM kernel](https://github.com/Wire-Network/wire-sysio/blob/6508c9e8f4044df8d5acb082a7af3be6a80cd9a0/contracts/sysio.opp.common/include/sysio.opp.common/amm_math.hpp).
They do not establish live deployment acceptance.

## Development

From a checkout of the repository, install dependencies and build at the root,
then run the SDK tests:

```sh
pnpm install
pnpm build
pnpm --dir packages/sdk-core test
```

See the
[repository guide](https://github.com/Wire-Network/wire-libraries-ts#readme) for
workspace requirements and publishing.

### Council SDK-to-chain integration

Council declarations and the ABI fixture come from
[wire-sysio #669](https://github.com/Wire-Network/wire-sysio/pull/669), commit
`0ab1185ec02be806efc2d03abcc10fec466c2411`, for WIRE-418's simultaneous rounds.
The fixture also carries the `syncnodes(caller)` action, which replaces
`sysio.nodes@active` with the current tier-1 node owners; the contract writes
`sysio.cncl@active` itself when an election fills its last seat.

From the Libraries repository root, `scripts/test-council-live.mjs` starts a
disposable producing Wire node and tests the locally built candidate SDK over
HTTP RPC. It reads deployed council state, constructs and signs a generated SDK
ballot, submits it, and verifies the public ballot, tally, tier ballot counter,
elected member, and counter reset while preserving the winner in the next round.

Prerequisites are a compatible Linux `nodeop` with `sys-vm-jit`, matching rebuilt
`sysio.bios`, `sysio.roa`, `sysio.system`, and `sysio.councl` ABI/WASM files, generated
SDK declarations from the council ABI, and compiled platform
`BindConfigProvider.js` with its dependencies. Build the SDK and its CommonJS
exports before running:

```sh
pnpm --dir packages/sdk-core run compile
pnpm --dir packages/sdk-core run fix:hybrid:exports
WIRE_COUNCIL_NODEOP=/absolute/path/to/nodeop \
WIRE_COUNCIL_CONTRACTS=/absolute/path/to/wire-sysio/contracts \
WIRE_COUNCIL_BIND_PROVIDER=/absolute/path/to/wire-tools-ts/packages/cluster-tool/lib/cjs/config/BindConfigProvider.js \
WIRE_COUNCIL_RUN_DIRECTORY=/absolute/path/to/new-council-test-run \
node scripts/test-council-live.mjs
```

All four inputs are required; the run directory must not already exist. HTTP and
P2P ports come from the platform bind registry. The harness generates temporary
keys and bootstraps its own accounts; it does not accept an existing node endpoint.
It stops its node and removes the private key configuration on completion or
failure. The run directory retains `nodeop.log` and, on success, `result.json`
with the ballot transaction, result, and candidate SDK path. This verifies the
local contract/SDK boundary; it does not establish npm release availability or a
working Hub UI.

To check cleanup when `nodeop` cannot launch, use the same built SDK and bind
provider with a separate new run directory:

```sh
WIRE_COUNCIL_BIND_PROVIDER=/absolute/path/to/wire-tools-ts/packages/cluster-tool/lib/cjs/config/BindConfigProvider.js \
WIRE_COUNCIL_RUN_DIRECTORY=/absolute/path/to/new-council-startup-test \
node scripts/test-council-live-startup.mjs
```

This checks missing and non-executable binaries, preserves their diagnostics,
and verifies removal of the private signing configuration without starting a node.

The current node's JSON table responses represent ABI booleans as `0`/`1`, and
the SDK's generic JSON table query returns those values without ABI normalization.
The harness checks those exact integers, then independently reads the binary
ballot and decodes it with the deployed ABI to verify semantic booleans. It reads
the complete bounded flight set (at most 21 rows). The generic SDK query now
preserves opaque KV pagination cursors; this bounded integration check does not
exercise pagination.

## License

FSL-1.1-Apache-2.0
