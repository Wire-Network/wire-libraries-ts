# CLAUDE.md

> **Opt-in deep reference**: the org-wide TypeScript style guide is at `STYLE.md` (~1000 lines). It is **NOT auto-imported** — pull it in deliberately for tasks that warrant it: `@STYLE.md`. The rules below cover the day-to-day invariants for this repo.

## Build & Development

```bash
pnpm install                # Install deps (pnpm 10.34.5, Node >=22); available sibling OPP models link automatically
pnpm build                  # Build all packages via tsc -b
pnpm build:dev              # Watch mode (incremental)
pnpm test                   # Build + jest (all packages)
pnpm format                 # Prettier on **/*.{ts,tsx,md}
pnpm lint                    # ESLint (eslint.config.mjs) — no-restricted-syntax bans + typescript-eslint
```

Per-package commands (run from package directory):
```bash
pnpm build                  # Package-level build
pnpm test                   # Package-level tests (where available)
pnpm bundle                 # esbuild bundle (CLI packages only)
pnpm dist                   # Full dist: compile + bundle + pkg binary (CLI packages only)
pnpm dev                    # Watch mode (CLI packages only)
```

## Monorepo Structure

pnpm workspaces with TypeScript composite project references. No Lerna/Nx.

### Packages

| Package | Scope | Published | Output |
|---------|-------|-----------|--------|
| `@wireio/shared` | Core utilities (logging, guards, helpers) | Yes | Hybrid ESM+CJS |
| `@wireio/shared-web` | Web-specific utilities | No | ESM |
| `@wireio/shared-node` | Node.js utilities | Yes | Hybrid ESM+CJS |
| `@wireio/sdk-core` | Wire blockchain SDK types/primitives | Yes | Hybrid ESM+CJS |
| `@wireio/sdk-outpost` | Typed, verified external-chain outpost clients | Yes | Hybrid ESM+CJS |
| `@wireio/opp-snapshot` | Pre-launch Ethereum OPP stream → staker/purchaser balance snapshot | Yes | Hybrid ESM+CJS |
| `@wireio/wallet-ext-sdk` | Wallet extension client SDK | Yes | ESM |
| `@wireio/wallet-browser-ext` | Chrome extension developer wallet | No | Webpack bundle |

### Dependency Graph

```
shared ──→ shared-web
       ──→ shared-node

sdk-core ──→ wallet-ext-sdk ──→ wallet-browser-ext

source artifact libraries ──→ sdk-outpost external-chain clients
```

Protoc plugins and bundler are standalone (no internal deps).

## TypeScript Configuration

Base configs live in `etc/tsconfig/`:

| Config | Purpose |
|--------|---------|
| `tsconfig.base.json` | ESM packages (ES2022, ESNext modules, bundler resolution) |
| `tsconfig.base.cjs.json` | CJS packages (nodenext module resolution) |
| `tsconfig.base.esm.json` | Pure ESM (ESNext target + modules) |
| `tsconfig.base.jest.json` | Jest transform (CJS compat for ts-jest) |
| `tsconfig.base.jest.json` | CJS Jest transform variant |

Root `tsconfig.json` has project references to all packages. Build order is resolved by `tsc -b`.

**Note:** strict mode is OFF (`strict: false`, `noImplicitAny: false`). Path aliases for all `@wireio/*` packages are defined in the base config.

## Hybrid ESM/CJS Build Pattern

Packages that publish both ESM and CJS (`shared`, `sdk-core`, `sdk-outpost`, `shared-node`, `opp-snapshot`) use:

1. Two tsconfig files: one for `lib/esm/`, one for `lib/cjs/`
2. Post-build: `scripts/fix-hybrid-output.mjs` patches relative imports with `.js` extensions and creates `lib/cjs/package.json` with `{"type":"commonjs"}`
3. Package.json `exports` map: `"import"` → `lib/esm/`, `"require"` → `lib/cjs/`

## CLI Plugin Build Pipeline (protoc-gen-*, protobuf-bundler)

1. `tsc` → `lib/` (compile)
2. `esbuild` → `dist/bundle/*.cjs` with shebang + chmod (bundle)
3. `@yao-pkg/pkg` → standalone binary at `dist/bin/` with embedded assets (dist)

Assets (Rust runtime, Solidity templates, Handlebars templates) are embedded via `pkg.assets` in package.json.

## Testing

- Framework: Jest 30 with ts-jest
- Root `jest.config.ts` lists all package projects
- Tests live in `<package>/tests/` (not alongside source)
- Test environments: `node` for most packages, `jsdom` for web/extension packages
- Module name mapping strips `.js` extensions: `(^.{1,2}/.*)\\.js$` → `$1`
- protoc plugins have no TS unit tests — tested via `pnpm generate:test` which runs protoc end-to-end

## Code Style & Approach

Enforced by Prettier (`.prettierrc.js`) + ESLint (`eslint.config.mjs`):
- **modern code** Use forEach, ... (spreads), map, filter, and reduce modern paradigms instead of for loops and other legacy style code
- **OPP & FP (functional programming)** is preferred over old-school if/else/switch and generally branching code.
    - Use `Future` from `@3fv/prelude-ts` for async flows.
    - Use `Option`/`asOption` from `@3fv/prelude-ts` for optional values and chained flows.
    - Use `Either` from `@3fv/prelude-ts` for error handling.
    - Use `match` from `ts-pattern` for pattern matching.
- No semicolons
- Double quotes
- No trailing commas
- 2-space indent, no tabs
- Arrow parens: avoid when possible
- **ESLint is configured** (`eslint.config.mjs`, run via `pnpm lint` = `eslint .`) — a flat config **copied from `wire-tools-ts`** that encodes the same `no-restricted-syntax` bans (`BanSwitch`, `BanInlineIife`, `BanNullUnionReturn`, `BanInlineTypeLiteral`, `BanPickParameter`, `BanStringLiteralUnion`, `BanAsOptionAwait`, `BanMemberCoalesceDeclarator`) on top of `typescript-eslint`'s recommended set. The per-selector grandfather debt-file lists are **ratchets**: touching a listed file pays down its debt and deletes its entry — never add one.

## Code Quality Invariants

Apply these to every change. Check them before declaring a task complete — they are not optional polish.

### 1. No duplicated helpers

If the same function / guard / computation appears in two files, extract it. Pick the home by scope:

- **Package-internal:** a `src/util/` module exported for in-package use.
- **Shared across packages:** add to `@wireio/shared` (or `@wireio/shared-node` / `@wireio/shared-web` when the helper is environment-bound), then import from there. Never copy-paste across packages.
- **Subclass-common behaviour:** a `protected` method on the base class (or a mixin), not repeated in every subclass.

### 2. No magic literals

Every string or numeric value that isn't a trivial array index / loop bound gets a named constant:

- **Module-local:** `const X = ...` at the top of the file, or `as const` for tuples / objects when TypeScript should infer the narrowest literal types.
- **Shared:** `export const` from a dedicated module (e.g. `constants.ts`).
- **Command / CLI / event names, RPC method names, field keys:** group in an `enum` or `as const` object so autocomplete and find-usages work.

### 3. Import/export path hygiene

- **All relative imports include the `.js` extension.** `import { X } from "./foo.js"`, never `"./foo"`. Required by `nodenext`/Node-native ESM resolution.
- **Never reference a directory directly.** Write `export * from "./rpc/index.js"` and `import { X } from "./rpc/index.js"`, not `"./rpc"`. Always spell out `index.js`.
- **Barrel contents are `export * from "./<file>.js"` lines only.** No logic, no types, no constants. Parent barrels re-export child subdirectories via `export * from "./<subdir>/index.js"`.
- **No wildcard re-exports of third-party surface.** Consumers import generated-model types from their source package.

### 4. Enums over raw values

Closed-set values — command names, status codes, chain kinds, network types, event names — use an `enum` or an `as const` union, never the raw string or number:

```ts
enum ClusterCommand { create = "create", run = "run", destroy = "destroy" }
// or, equivalent (often preferred in FP-heavy code):
const ClusterCommand = { create: "create", run: "run", destroy: "destroy" } as const
type ClusterCommand = typeof ClusterCommand[keyof typeof ClusterCommand]
```

Then `ClusterCommand.create`, never `"create"`. Rename propagates through the compiler; raw strings do not. This holds **at every call site**, even when a third-party API types the parameter as a string-literal union (POSIX signals go through the signal-name enum, never `"SIGKILL"`). String enums are identity-mapped — value === key; a meaningful non-identity string is NOT an enum (use a `const` object, or the generated type it duplicates). See STYLE.md §5.

### 5. Names come from the standard stems

`assert*` never `require*` (Node global collision); `create*` for factories, never `make*`/`build*`; `new*` never `fresh*`; `append` never `apply` (collides with `Function.apply`); facade variants are `<facadeName><Variant>`. Identifiers are abbreviation-free (only `id` and unit suffixes `Ms`/`Sec` exempt); `ethereum`/`solana` spelled out — `ETH`/`SOL` only for the token. See STYLE.md §5.

### 6. Per-file logger, no `console.*`

Every file that logs makes its own `const log = getLogger(__filename)` — never a shared/exported `log`, never `console.*` in library/service code (jest buffers it; the framework writes through with category + level). Carve-outs in STYLE.md §10.

### 7. Timer hygiene

Every `setTimeout` inside a `Promise.race` is cleared when the race settles (`.finally(() => clearTimeout(...))`); long-lived module timers are `.unref()`d. Leaked race timers are the historical cause of jest's "worker failed to exit gracefully" warning. See STYLE.md §11.

### 8. `null` over `undefined` — without ceremony

`null` is the intentional "no value" sentinel, but this repo compiles with `strictNullChecks: false`: never add `?? null` normalization or `| null` unions just to satisfy the rule — explicit `null` only where it has runtime meaning (JSON persistence: `undefined` drops the key, `null` survives). See STYLE.md §12.

### 9. Generated types first; no `unknown` shortcuts

Before declaring any chain/OPP/network shape, grep the generated sources (sdk-core's `SysioContracts` / `SysioContractTypes.ts`). Never duplicate a generated type; never type a real domain field as `unknown`/`any`. See STYLE.md §13.

### 10. `Either.try` vs `guard` vs `getValue`

Branch on the outcome → `Either.try(fn).match(...)`; best-effort side effect, result ignored → `guard(fn)`; value-or-default → `getValue(fn, fallback)` (both from `@wireio/shared`). Never discard a returned `Either`. RPC/chain `catch`es always log the error's message through the framework. See STYLE.md §2 and §7.

### 11. Tests per symbol, environment-independent

Every new/modified symbol ships unit tests in the same change. Tests never assume process ancestry (`process.ppid` is not reliably a `node` binary — spawn a real child when a live known-basename pid is needed), never hard-pin ports, and never leave children/timers/servers alive past the worker. See STYLE.md §15.

## Cross-repo rules (authoritative)

`wire-platform-manifest/.claude/rules/*.md` is the authoritative cross-repo rule set — read the relevant file before acting; the one-liners below only index the ones that bind this repo:

- **`opp-models-packages.md` / `cross-repo.md`** — consume producer-owned `@wireio/opp-typescript-models` for OPP decoding; generators live in `wire-sysio/libraries/opp/tools/`. Do not import Solidity models or duplicate generated codecs/types.
- **`standard-names-not-invented.md`** — the author's / repo's existing name for a concept is the spec; synonyms are violations (the `assert*`-not-`require*` table).
- **`string-enum-value-equals-key.md`**, **`enums-are-first-class.md`** — identity string enums; typed enums at every layer, never raw literals/ints.
- **`search-generated-types-before-creating-new.md`**, **`precise-types-no-unknown-shortcut.md`** — generated types first; no `unknown`/`any` for typed domain fields.
- **`use-logging-framework.md`**, **`per-file-logger-and-std-streams.md`**, **`never-swallow-rpc-errors-ts.md`** — framework logging per file; RPC catches always log.
- **`dynamic-import-esm-only-deps.md`** — one cached accessor per ESM-only dep (STYLE.md Part 3 §8).
- **`either-try-vs-guard.md`** — pick by whether the result is used.
- **`prefer-null-over-undefined.md`** — with the `strictNullChecks: false` nuance (no `?? null` / `| null` ceremony).
- **`one-generic-facade-per-concept.md`**, **`compose-options-from-domain-types.md`**, **`design-not-driven-by-file-count-or-simplicity.md`** — facade + composition + decision-basis rules for any new API surface.

## CI/CD

GitHub Actions:
- `ci.yaml` — build + test gate on every PR and push to `master`.
- Releases use the two-gate flow (ported from wire-sysio / wire-cdt "Strategy C"):
  1. `prepare-release.yaml` (workflow_dispatch; bump = patch/minor/major/prerelease)
     bumps every package on its own track and opens a `release/prep-v<version>` PR —
     and REFUSES to run while a previous release PR is still open. Nothing publishes
     until a human merges the PR.
  2. `tag-release.yaml` — auto-triggered when a release PR merges (workflow_dispatch
     remains the manual path; the `release` Environment's required reviewers are the
     second gate). It reads the merged version from master, runs the build/test
     gate, publishes all non-private packages to npm on the channel dist-tag (the
     version suffix IS the channel; no suffix = `latest`), tags master, and
     publishes the GitHub release. On stable releases it then mints a 1-hour
     `wire-release-bot` App token (the App's ONE sanctioned use — see the manifest
     rule) and fires a `repository_dispatch` to Wire-Network/wire-tools-ts, whose
     `update-wireio-deps.yaml` opens a PR updating every `@wireio/*` range.
- `update-wireio-deps.yaml` (manual dispatch, optional `reason` input) — updates
  every `@wireio/*` dependency THIS repo declares (e.g. `opp-typescript-models`,
  `outpost-*-artifacts`) to its own npm latest via
  `scripts/update-wireio-deps.mjs`, refreshes `pnpm-lock.yaml`, gates the result
  with install+build+test, and opens a reviewed PR.
- Published package manifests must keep `repository.url` set to
  `https://github.com/Wire-Network/wire-libraries-ts` — npm provenance matches it.

- Pool valuation and TWAP helpers are pure and use generated pool state. Reject backwards raw accumulators before idle projection; keep pending yield out of historical prices, USD feeds/aggregation/cache policy in consumers, and arithmetic exact until the documented display boundary. Maintain [pricing source parity and consumer guidance](packages/sdk-core/docs/pool-pricing.md).

- `contracts.sysio.swap.quoteSwap` owns pure, exact-input depot quote math. Compose generated pool/LIQ row types; require explicit holder/index reads for yield pools, accrue before pricing, and preserve integer fee/minimum rounding. Use generic system-contract tables for transport. Compose this single-pool helper in `quoteSwapRoute` for a fixed bridge spend or `quoteSwapOrder` for the full WIRE intermediate. Keep RPC, signing and execution readiness outside the pricing helpers. Keep source pins, exact-key lookups, verified-absence semantics and state-coherence limits in the [SDK quote guide](packages/sdk-core/README.md#depot-swap-quotes).

## Documentation Comments

All generated or modified code **must** include JSDoc comments (`/** ... */`), compatible with Docusaurus.

## Gotchas

- `pnpm test` runs `npm run build` first (not `pnpm build`), then jest — the build must succeed before tests run
- protoc-gen packages have `postinstall` scripts that trigger `pnpm dist` — this can be slow on first install
- The `fix-hybrid-output.mjs` script must run after every build of hybrid packages or ESM imports will break in Node
- Native module interoperability tests cover Core signing (including embedded-key ED signatures) and Outpost loading in both CJS and ESM; preserve these checks alongside source-level tests.
- Keep `AccountObject.created` optional: valid system-account responses may omit it.
- `packages/sdk-core/src/contracts/sysio/authex` owns `sysio.authex` action builders, link table reads, and create-link proof helpers. Consumers should not duplicate the `createlink` message/signature rules locally.
- `packages/sdk-core/src/contracts/sysio/chains` owns `sysio.chains` registry reads, chain-code normalization, lifecycle filtering, and privileged action construction. Treat registry rows as protocol identity/activation data; RPCs, explorers, icons, wallets, and application capability metadata remain consumer concerns.
- ED transaction signatures use the current 96-byte embedded-key format. Keep detached-wallet conversion in `Signature.fromRaw`, shared by the API client and AuthEx; do not add transaction extensions or 65-byte padding. Validate 32-byte ED public keys in the shared codec, and keep `Crypto.sign` parts directly composable with `Signature.from`.
- AuthEx `links` reads use wire-sysio KV `index_name` queries with JSON-encoded bounds. Preserve KV row unwrapping, generated enum-name normalization, and compressed/uncompressed EM key equivalence.
- `packages/sdk-core/src/contracts/sysio/Client.ts` is the generic transport facade for every generated system contract. Keep action/table names sourced from `SysioContractDefinitions`; keep workflow behavior in the `authex`, `msig`, and `reserv` domain clients.
- `packages/sdk-core/src/contracts/sysio/Codecs.ts` is the only hand-written system-action codec registry. Add entries only when synchronous action construction is required; generated actions without a codec must retain the `AnyAction` fallback.
- System-contract `prepare` prefers synchronous ABI encoding but must retain a typed `AnyAction` fallback so `APIClient` can resolve the deployed ABI. Never invent a default write authorization in the public SDK.
- `packages/sdk-core/src/contracts/sysio/reserv` owns public `sysio.reserv` registry reads, normalized rows, matching, rewards, and read-only quote helpers. External-chain reserve custody belongs in the ABI/IDL-owning chain SDK.
- `packages/sdk-core/src/contracts/sysio/uwrit` preserves raw request bytes and exposes `sourceRequestId` for swap correlation. External outpost ids are big-endian; synthetic WIRE queue ids are little-endian and high-bit tagged.
- `packages/sdk-outpost` owns typed Ethereum/Solana clients and validates caller-supplied immutable deployment profiles. Canonical ABIs, IDLs, runtime templates, program binaries, ethers v6 factories, and Anchor types come from exact packages owned by `wire-ethereum` and `wire-solana`. For local platform development, the root pnpm hook links available sibling artifact outputs; never commit `file:`/`link:` specs to package manifests or the lockfile.
- Producer repositories assemble those npm packages from checksummed deployment handoffs. `sdk-outpost` never downloads the handoff or owns producer publication inputs.
- `sdk-outpost` registers exact producer package pairs in an internal compile-time artifact-suite registry. Select suites from deployment-profile ABI/IDL identity and verify exact live runtime identity; client factories must use the returned verified suite without resolving bindings again; never key suite selection by environment names or turn it into an endpoint catalog/runtime package loader.
- Name the reusable deployment class `Sandbox` in documentation. Use a chain label such as `Bearbox` only as an optional descriptor for one specific Sandbox deployment and its validation provenance; never make that label an SDK key.
- Advance exact producer pins as verified pairs; require the IDL from the live Solana executable’s build. Do not bump an unchanged producer for a profile respin. Keep supported pairs in the [SDK Outpost compatibility list](packages/sdk-outpost/README.md#artifact-compatibility). Retain the legacy Testnet suite until every supported network moves to the approved RC; then remove aliases, old IDL types and compatibility branches together. Preserve strict interface/runtime verification, exact registry lockfile integrity and installed-package tests; never commit local overlays. Publication must precede registry-install readiness claims.
- `OutpostClient.create` is sdk-outpost's only published client-construction facade. It delegates family selection to an internal factory; concrete Ethereum/Solana instance types remain available for typing, but their backend factories and module paths are not package entrypoints.
- `packages/sdk-outpost` owns verified outpost access, BAR-backed Ethereum node-owner registration, native deposits, PostLaunch syndication and native pool quotes. BAR, syndication and native pools are optional deployment capabilities; missing identities fail closed at access. Use producer-owned bindings and BAR's canonical WireNodes address. External confirmation does not establish spendable Wire LIQ.
- `sdk-outpost` accepts caller-owned providers and deployment profiles and checks Ethereum implementations and Solana core ProgramData against producer artifacts. For liqSwap the producer supplies the IDL and pricing WASM, and the trusted deployment profile supplies the binary identity. The SDK never owns mutable endpoint catalogs. Refresh the profile for a same-code respin. Refresh producer artifacts and SDK pins when a verified producer identity changes.
- A connected outpost client proves deployment compatibility, not swap or stake readiness. Wire-chain orchestration remains in `sdk-core`, and consumers must retain flow-specific capability gates.
- Solana preview deposit quotes and builders require the verified producer quote WASM. Retained suites use their own pay-rate history and ceiling rounding; protocol fees are added to the amount. Keep helper constructors internal and leave fees/rent and quote-to-execution drift explicit.
- Publish `sdk-outpost` only through the repository release workflow after its normal build and tests pass.
- `packages/opp-snapshot` is the ONE implementation of the pre-launch OPP balance replay: the capital indexer serves it and the wire-tools-ts ladder bootstrap imports it into the depot. It decodes the pre-launch `OPPMessage` format with its own constants and must not depend on `@wireio/opp-typescript-models`. The `OppSnapshot` row shapes are the `/opp/balances` wire contract `sysio.dclaim`'s `convert_import.py` reads; their field names do not change.
- Do not describe `sdk-outpost` as npm-available until `npm view` succeeds for both exact producer artifact versions and `@wireio/sdk-outpost`, and a clean platform-compatible install passes without sibling artifact links.
- `wallet-browser-ext` uses a global shim to avoid `new Function()` restrictions in Chrome MV3
- Path aliases in tsconfig base resolve to `src/` for dev, but published packages use `lib/` — jest module name maps handle this mismatch
- Node >=22 required (package.json says >=22, README says >=24 — actual CI uses v24)
- The `web-logging-example` requires `WIRE_PUSH_URL` env var injected at webpack build time

- Use the shared table reader for Wire KV values and opaque pagination bounds. Determine transport from binary RPC evidence or explicit endpoint configuration, independently of contract ABI metadata. Preserve legacy row fields, typed cursors and caller-selected RAM payer output. Reads and discovery must infer the same index type.
- Multisig named bounds follow a known contract profile. Unknown profiles use bounded scoped reads with local filtering; log ABI failures and retry detection on later calls. Missing/disabled read-only endpoints may fall back to tables; transport and execution failures must remain errors. Raw approvals do not certify current authority or invalidation status.

- Solana native exits use `client.withdrawals`: discover owned receipts through Token-2022, preserve exact receipt IDs and recheck serviceability before claims. Do not run cranks, replay receipt-ID collisions or infer native payout from a confirmed request.
- Select nonce withdrawal encoding from the verified producer IDL. Nonce-capable programs use fresh random u64 user-scoped mint seeds and accept owned modern/legacy receipts; older verified programs retain counter encoding. Never retry an uncertain request.

- Withdrawal helpers require exact queue identities and producer bindings. Read ETH funding and submit claims through the payer selected by the verified queue ABI. Keep SOL receipt ownership/serviceability checks and avoid automatic retries. Raw artifact namespace exports do not verify deployments.

- Depot LP quotes (`quoteAddLiquidity` / `quoteRemoveLiquidity`) share the swap snapshot/yield math. Preserve ceil-rounded mint inputs and per-leg fees, floor-rounded burn outputs, locked shares and explicit tolerance. Results describe internal swap custody, not wallet payouts; reuse typed actions and caller-owned transaction composition.

- `contracts.sysio.synd.decodeDesyndicateLIQ` decodes public queueout data with the producer model. Keep bigint precision and distinguish request decoding from canonical execution and outpost payout verification.

- AuthEx unlinked-funds reads use bounded KV lookups and full-key matching. Validate decoded credit rows before matching and propagate raw-hex fallback or RPC failures. Keep sponsorship policy, ownership proofs and issuance limits in consumers.
