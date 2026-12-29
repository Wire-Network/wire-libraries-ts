# `@wireio/sdk-outpost`

Strictly typed access to the Ethereum contracts and Solana programs deployed
alongside a Wire chain.

`@wireio/sdk-core` owns Wire-chain identity, signing, and `sysio.*` workflows.
This package owns verified external-chain clients. Contract ABIs are published
by `wire-ethereum`, the Solana IDL is published by `wire-solana`, and immutable
deployment profiles remain caller-supplied.

The [December 14 Devnet release](https://github.com/Wire-Network/wire-platform-build-system/releases/tag/cluster-v1.0.0-dev-20261214_221217)
uses Ethereum **0.5.2** (V3 staking and V2 withdrawal queue). The deployed
Solana executable matches the existing **0.5.1** producer byte-for-byte.
Use that package's IDL and executable together. The Solana binary in the
cluster archive differs from the deployed program. The 0.5.1 IDL was generated
from the earlier handoff's pinned source with `development` features.
Its handoff records the source commit as an explicit operator assumption;
source-to-binary reproducibility and the original compiler toolchain are unverified.
The executable/IDL hashes and handoff checksum remain exact package inputs.
Producer artifact source, npm version and dist-tag are independent under the
current publication policy; custom handoffs do not require preview versions.
See the [Ethereum](https://github.com/Wire-Network/wire-ethereum#readme) and
[Solana](https://github.com/Wire-Network/wire-solana#readme) publication instructions.

Consumer manifests pin complete versions; npm dist-tags never select a runtime
deployment. Selection uses exact paired interface identity followed by live
runtime verification; network names and version strings never authorize a match.
See [artifact compatibility](#artifact-compatibility) for retained deployments
and their removal criteria.

The package supplies artifacts only; a fresh deployment still needs its own
verified profile, endpoints and acceptance. SDK versions use the normal release workflow.

Ethereum pools that expose a credited syndication minimum report it in external liqETH base units. Final credit depends on the actual tokens received by the pool.

## Install

```sh
npm install @wireio/sdk-outpost
```

Before installing, verify the desired `@wireio/sdk-outpost` release through
`npm view`.
The SDK consumes exact npm versions of
[`@wireio/outpost-ethereum-artifacts`](https://www.npmjs.com/package/@wireio/outpost-ethereum-artifacts)
and
[`@wireio/outpost-solana-artifacts`](https://www.npmjs.com/package/@wireio/outpost-solana-artifacts);
do not replace them with committed machine-local links.

Node.js 22 or newer and ethers v6 are supported. The package publishes CommonJS
and ES module entrypoints with TypeScript declarations.

For local `wire-platform` development, the repository pnpm hook links available
sibling artifact-package outputs automatically. Run `pnpm install --lockfile=false`
after building those outputs. With no sibling builds the registry pins apply.
For linked Ethereum bindings use the same ethers version as the producer.
Different releases can give generated clients incompatible private types.
Check `tsconfig.cjs.json` and `tsconfig.esm.json` and run the relevant client
tests. Verify package versions, source revisions and archive hashes separately
in a frozen installation outside the sibling workspace. A local development
build cannot satisfy the release identity assertions.

## Supported surfaces

| Family   | Generated clients and workflows                                          |
| -------- | ------------------------------------------------------------------------- |
| Ethereum | `OPP`, `OPPInbound`, `BAR`, node-owner registration, native deposit, syndication and withdrawals |
| Solana   | `liqsol_core`, native deposit, PostLaunch syndication, withdrawals and OPP transport |

Client creation verifies all four boundaries before returning:

- the supplied ABI/IDL digests match the producer packages compiled into this
  SDK release;
- the provider is connected to the expected external chain;
- every Ethereum proxy resolves through its EIP-1967 implementation slot to the
  configured implementation address, exact implementation code hash, and the
  producer package's normalized runtime template;
- every Solana program resolves through the upgradeable loader to the configured
  ProgramData account, exact ProgramData hash, and producer program binary.

`OutpostClient.create` is the single public construction facade. Its family
discriminator preserves the precise `EthereumOutpostClient` or
`SolanaOutpostClient` instance type without publishing separate chain-specific
factory entrypoints or internal module paths.

These checks prove deployment compatibility, not end-to-end feature readiness.
Applications must still gate staking, settlement, retry, funding, and
underwriting using platform capability evidence.

## Native deposits and syndication

`client.syndication`, obtained through `OutpostClient.create`, keeps external LIQ acquisition separate from Wire settlement. Syndication helper types are exported without public constructors:

- Ethereum: `read(owner)`, `quoteDeposit(amount)`, `deposit(amount)`, exact-amount `approve(amount)`, and `syndicate(amount, compressedPublicKey)`. Amounts are base-unit `bigint`. Save the returned transaction hash before waiting for confirmation. Syndication requires allowance and a compressed public key matching the signer. `depositPaused` follows the liquid token; `syndicationPaused` also includes the pool pause.
- Solana: `read(user)`, `quoteDeposit(amount)`, `deposit(user, amount, uniqueU32Seed)`, and `syndicate(user, amount)` return exact balances or unsigned transactions. The native pool preview requires [verified `quoteWasm` bytes](docs/swap-quotes.md#native-pool-quotes) for both deposit quotes and the deposit builder. The quote returns `amount`, `fee` and `totalDebit` in lamports using the current pay-rate history and fee multiplier. The protocol fee is added to the amount; transaction fees and account rent are additional. Deposit rechecks affordability, but the contract does not bind execution to a quoted fee. The caller adds a recent blockhash, signs and persists the signature before broadcasting. `read` exposes `minimumSyndication`: the current on-chain minimum, or one positive base unit for legacy Testnet, which has no dust floor. Syndication rechecks that floor, PostLaunch and configured LIQSOL mint/precision; it never creates a legacy prelaunch position.
- Profiles opt into Ethereum `DepositManager`, `LiqEthToken`, `SyndicationPool` identities and Solana `liqsol.tokenProgramAddress` / `transferHookProgramAddress`. Missing identities disable this capability without changing existing profiles. Solana companion addresses are checked against the derived mint and executable accounts; the existing verifier authenticates the core program binary, not companion binaries.

Both clients also expose `syndication.quoteDepositBudget(budget)` with the same
`NativeDepositBudgetQuote` result. It fits the native debit to a budget while
preserving ETH fee deduction and SOL fee-on-top behavior; gas/rent and execution
readiness stay separate. See [quote helpers and the draft provider response](docs/swap-quotes.md).

Source confirmation does not prove shadow LIQ is spendable on Wire. Applications must separately check the linked Wire account, relay/bond release and its `sysio.liq` balance. No administrator bootstrap, automatic approval, faucet or collateral deposit is performed by these helpers.

## Solana native withdrawals

`client.withdrawals.read(user)` discovers owned Token-2022 withdrawal receipts and
reads the minimum, withdrawal/claim flags and serviceable epoch. `request(user,
amount)` burns external liqSOL and builds an unsigned withdrawal request;
`claim(user, receiptMint)` rechecks ownership and serviceability before building
the native payout. Amounts and receipt IDs remain exact integers. The caller owns
wallet signing, persistence before broadcast and confirmation. Nonce-capable
programs use a fresh random u64 and a user-scoped receipt mint; older verified
programs retain their counter-based request. Discovery accepts modern and legacy
receipts on the nonce-capable program. These helpers never retry a request automatically.

A confirmed request is not a SOL payout. Network processing can advance
serviceability later; the SDK does not run validator cranks or modify it.

## Ethereum native withdrawals

`client.withdrawals.read(owner)` returns owned NFT IDs, exact amounts, chain-time
readiness and payout funding at one block. `request(amount)` burns external LIQ
and submits a withdrawal request; `claim(id)` rechecks ownership, delay, pauses
and funds before submitting one claim. Both return the transaction immediately;
store its hash before waiting. A ready receipt can still be unfunded.

The profile must identify the deployed withdrawal queue. In the bootstrap suite
the manager holds ETH and handles claims. WithdrawalQueueV2/V3 hold and pay ETH
themselves and have no claim pause. The SDK selects the payer from the verified queue
ABI. A new deployment still needs a registered producer artifact pair.

## Deployment profiles

The SDK does not contain a mutable network or endpoint catalog. Resolve the
selected Wire network group in the application, load its immutable deployment
profile from the platform release/deployment pipeline, and validate that
untrusted input with `parseOutpostDeploymentProfile`.

Schema validation and the checksum-derived profile ID do not authenticate a
profile. Load profiles only through the platform's authenticated release
channel; deployment-profile signing and distribution remain release-pipeline
responsibilities rather than SDK-owned mutable network data.

A deployment profile carries:

- the full parent Wire chain ID;
- one deployment checksum and deployment-checksum-derived profile ID;
- the Ethereum chain ID, proxy addresses, implementation addresses, ABI hashes,
  and exact live implementation code hashes;
- the Solana genesis hash, program and ProgramData addresses, IDL hash, and
  exact live ProgramData hash.

RPC URLs, private keys, wallet state, and mutable capability results are not SDK
data. Keep mutable RPC/explorer endpoints in a separate catalog that points to a
deployment-profile ID. A cluster respin with the same deployable code creates a
new profile without requiring a producer-artifact or SDK release.

| Change                                                  | Producer artifact release | `sdk-outpost` release | Deployment profile                        |
| ------------------------------------------------------- | ------------------------- | --------------------- | ----------------------------------------- |
| Same-code chain respin                                  | No                        | No                    | New                                       |
| Contract/program binary change with unchanged ABI/IDL   | Yes                       | Yes                   | New                                       |
| ABI or IDL change                                       | Yes                       | Yes                   | New                                       |
| Asset/reserve onboarding without code/interface changes | No                        | No                    | Update operational configuration/evidence |
| RPC or explorer rotation                                | No                        | No                    | Update endpoint catalog only              |

## Artifact suite selection

The SDK keeps an internal, compile-time registry of supported Ethereum and
Solana producer package pairs. Client creation selects compatible bindings from
the deployment profile's ABI or IDL digests, then verifies the selected
candidate against the exact live Ethereum runtime or Solana ProgramData before
returning a client. The client uses that exact verified suite; it does not select
bindings again from interface hashes. `OutpostDeploymentVerifier.verify` also
returns the verified suite for read-only deployment checks.

This registry is not a network, endpoint, or environment catalog. It contains no
RPC URLs, does not download code, and is not keyed by names such as sandbox or
devnet. A new deployment profile that uses an already-registered artifact suite
works without an SDK release. A deployable code or interface change requires a
producer artifact release, a corresponding internal suite entry, and an SDK
release; consumers continue to use the same `OutpostClient.create` facade.

### Artifact compatibility

| Binding suite | Ethereum artifacts | Solana artifacts |
| --- | --- | --- |
| [Native pool preview](docs/swap-quotes.md#native-pool-quotes) | `0.6.0-preview.2` | `0.6.0-preview.3` |
| Devnet | `0.5.2` | `0.5.1` |
| Retained Sandbox profile | `0.5.0-preview.1` | `0.5.0-preview.1` |
| Testnet | `0.4.3` | `0.4.2` |

The native preview also checks `EthSwapOrigin` and `EthSwapSettlement` when
supplied in the Ethereum contract profile. Each proxy must match the selected
producer ABI and runtime. This verifies identity only. Quoting never grants
authority, submits orders or proves destination settlement.

The preview is a binding pair, independent of the live networks. Access its
digests through `NativePoolArtifactManifests`. The default
`OutpostArtifactManifests` continues to describe the Devnet pair.

**Temporary compatibility:** retain Sandbox and Testnet until each deployment is
explicitly retired or migrated. Publishing a new RC alone does not remove their
support. Then remove that pair's registry entry, dependency aliases and generated
type unions together with its tests. After Testnet retires, also remove its
counter-based Solana withdrawal requests, positive-only syndication minimum and
Ethereum DepositManager claim path, provided no remaining suite needs them.

Retired Devnet deployments require their matching SDK release. Each new
profile must supply the exact proxy implementations, Solana genesis and
ProgramData identity. Artifact checks do not establish swap or operator readiness.

A same-code respin needs a new profile; changed deployable bytes require matching
producer artifacts and an SDK release. The client facade remains unchanged.

## Usage

Validate caller-owned deployment data and provide the matching external-chain
provider:

```ts
import { JsonRpcProvider } from "ethers"

import {
  EthereumContractName,
  OutpostChainFamily,
  OutpostClient,
  parseOutpostDeploymentProfile
} from "@wireio/sdk-outpost"

const profile = parseOutpostDeploymentProfile(platformRelease.outpostProfile)
const ethereum = await OutpostClient.create({
  family: OutpostChainFamily.ethereum,
  options: {
    profile,
    connection: new JsonRpcProvider(ethereumRpcUrl)
  }
})
const inbound = ethereum.contract(EthereumContractName.OPPInbound)
```

## Ethereum node owners

The verified Ethereum client exposes `nodeOwners` for the external half of the
node-owner flow. It resolves the canonical WireNodes ERC-1155 contract from
BAR, reads owned tiers, obtains approval only when needed, and submits
`BAR.commitNode`. Wire account authority parsing reuses `@wireio/sdk-core`; the
SDK validates that the uncompressed depositor key belongs to the EVM signer.
BAR is an optional deployment capability: schema-v1 profiles without a BAR
identity can still verify the OPP clients, while accessing `nodeOwners` fails
closed with an explicit availability error.

`commit` refuses an account name the depot would reject before it sends any
transaction, including the approval. BAR escrows the NFT first and only an admin
can release it after the depot rejects the claim. The rule mirrors
`sysio.roa`: only `a-z` and `1-5` (no `.`, which also excludes every reserved
`sysio.` name), 2 to 6 characters for tier 1 and 1 to 12 for tiers 2 and 3.

```ts
const slots = await ethereum.nodeOwners.ownedSlots(ownerAddress)
const submission = await ethereum.nodeOwners.commit({
  tokenId: slots[0].tokenId,
  wireAccountName: Name.from(wireAccountName),
  wirePublicKey: PublicKey.from(wirePublicKey),
  depositorPublicKey
})
```

This surface does not mint test tokens, guess a fallback contract, create the
Wire account directly, or infer protocol completion from the EVM receipt. Hub
must keep the action disabled unless deployment and capability evidence both
advertise the complete node-owner flow, then follow the resulting Wire-side
registration state separately.

## Artifact ownership

`@wireio/outpost-ethereum-artifacts` and `@wireio/outpost-solana-artifacts` are
normal runtime dependencies. Their producers verify and publish the ABIs, IDL,
runtime bytes, manifests, ethers v6 factories, and Anchor types together from a
checksummed deployment artifact handoff. `sdk-outpost` imports those published
libraries directly, registers their generated bindings as one internal artifact
suite, and uses their manifests for live deployment verification; it does not
download handoffs or regenerate chain code.

## Consumer boundaries

- Use this package for verified `OPP`, `OPPInbound`, `BAR` and `liqsol_core` clients.
- Use `@wireio/sdk-core` for WIRE transactions, token registration, collateral,
  syndication and bond state.
- Recreate external clients whenever the selected deployment profile changes.
- Combine deployment verification with flow-specific capability checks.

## Maintainer commands

```sh
pnpm --dir packages/sdk-outpost run build
pnpm --dir packages/sdk-outpost run test
```

The artifact tests read the installed producer-package payloads, verify their
published runtime checksums and required generated bindings, and assert that the
internal registry accepts only the exact paired Ethereum and Solana suite.

Release versions are managed by the monorepo-wide patch workflow. See the
[repository release guide](https://github.com/Wire-Network/wire-libraries-ts/blob/master/RELEASING.md)
for artifact prerequisites and the verification checklist.

## License

FSL-1.1-Apache-2.0
