import { readFileSync } from "node:fs"
import { createRequire } from "node:module"

import { BN, BorshAccountsCoder } from "@coral-xyz/anchor"
import {
  AccountLayout,
  getAssociatedTokenAddressSync,
  MintLayout,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID
} from "@solana/spl-token"
import {
  type SimulatedTransactionResponse,
  Keypair,
  PublicKey,
  SYSVAR_RENT_PUBKEY,
  SystemProgram
} from "@solana/web3.js"
import { getAddress, sha256, toBeHex, MaxUint256 } from "ethers"

import { LiqETHSplitParityPool__factory } from "@wireio/outpost-ethereum-artifacts-v0-6-0-preview-1"
import { liqSwapIdl } from "@wireio/outpost-solana-artifacts-v0-6-0-preview-2"
import {
  createSolanaSalePricing,
  NativePoolArtifactManifests,
  NativePoolName,
  OutpostChainFamily,
  OutpostClient,
  parseOutpostDeploymentProfile,
  SolanaSaleRejected,
  SolanaQuoteWasmSpecifier,
  type SolanaSaleSnapshot
} from "@wireio/sdk-outpost"

import {
  createEthereumImplementationCode,
  createEthereumProviderFixture,
  createOutpostDeploymentProfileFixture,
  createSolanaProgramDataAccountData,
  createSolanaProviderFixture
} from "../Fixtures.js"
import { mockDepositPricing } from "./solana/PricingFixture.js"

const EthereumPackage = "@wireio/outpost-ethereum-artifacts-v0-6-0-preview-1",
  SolanaPackage = "@wireio/outpost-solana-artifacts-v0-6-0-preview-2",
  { ethereum, solana } = NativePoolArtifactManifests,
  packageRequire = createRequire(__filename),
  readArtifact = (path: string) =>
    readFileSync(packageRequire.resolve(`${SolanaPackage}/${path}`)),
  quoteWasm = readFileSync(packageRequire.resolve(SolanaQuoteWasmSpecifier)),
  coreData = createSolanaProgramDataAccountData(
    readArtifact(solana.programs.liqsolCore.programBinaryPath)
  ),
  poolBinary = Buffer.from([7, 8, 9]),
  poolData = createSolanaProgramDataAccountData(poolBinary)

function fixture() {
  const profile = createOutpostDeploymentProfileFixture(
    ethereum,
    EthereumPackage
  )
  profile.ethereum.contracts[NativePoolName.LiqETHSplitParityPool] = {
    address: getAddress(toBeHex(901, 20)),
    implementationAddress: getAddress(toBeHex(902, 20)),
    abiSha256:
      ethereum.contracts[NativePoolName.LiqETHSplitParityPool].abiSha256,
    implementationCodeSha256: sha256(
      createEthereumImplementationCode(
        NativePoolName.LiqETHSplitParityPool,
        ethereum,
        EthereumPackage
      )
    ).slice(2)
  }
  profile.solana.liqsol = {
    tokenProgramAddress: Keypair.generate().publicKey.toBase58(),
    transferHookProgramAddress: Keypair.generate().publicKey.toBase58()
  }
  profile.solana.programs.liqsolCore.idlSha256 =
    solana.programs.liqsolCore.idlSha256
  profile.solana.programs.liqsolCore.programDataSha256 =
    sha256(coreData).slice(2)
  profile.solana.programs[NativePoolName.liqSwap] = {
    address: liqSwapIdl.address,
    programDataAddress: Keypair.generate().publicKey.toBase58(),
    idlSha256: solana.quoteHelper.idlSha256,
    programDataSha256: sha256(poolData).slice(2),
    programBinarySha256: sha256(poolBinary).slice(2),
    programBinaryLength: poolBinary.length
  }
  return parseOutpostDeploymentProfile(profile)
}

function ethereumFixture() {
  const profile = fixture(),
    provider = createEthereumProviderFixture(
      profile,
      ethereum,
      EthereumPackage
    ),
    create = () =>
      OutpostClient.create({
        family: OutpostChainFamily.ethereum,
        options: { profile, connection: provider }
      }),
    { LiqEthToken, DepositManager, WithdrawalQueue } =
      profile.ethereum.contracts,
    views = LiqETHSplitParityPool__factory.createInterface(),
    call = jest.spyOn(provider, "call"),
    state = {
      token: LiqEthToken.address,
      poolPaused: false,
      tokenPaused: false,
      cost: 91n
    }
  jest.spyOn(provider, "getBlockNumber").mockResolvedValue(71)
  call.mockImplementation(async ({ to, data }) => {
    const method = views.parseTransaction({ data })
    if (!method) throw new Error("Unexpected view")
    const values = new Map<
      string,
      readonly (bigint | boolean | string | readonly bigint[])[]
    >([
      ["token", [state.token]],
      ["depositManager", [DepositManager.address]],
      ["withdrawalQueue", [WithdrawalQueue.address]],
      [
        "paused",
        [to === LiqEthToken.address ? state.tokenPaused : state.poolPaused]
      ],
      ["quoteSellExactIn", [82n]],
      ["quoteBuyExactIn", [90n, [state.cost, 7n, 8n]]]
    ])
    return views.encodeFunctionResult(method.fragment, values.get(method.name))
  })
  return { profile, provider, create, call, state }
}

function solanaFixture() {
  const profile = fixture(),
    provider = createSolanaProviderFixture(profile, coreData, poolData),
    create = (bytes?: Uint8Array) =>
      OutpostClient.create({
        family: OutpostChainFamily.solana,
        options: { profile, provider, quoteWasm: bytes }
      })
  return { profile, create }
}

/** The same 100 SOL available for trading as the producer vector, plus vault rent. */
const saleSnapshot = {
    slot: 123,
    nativeVaultLamports: 100_000_890_880n,
    rentExemptMinimum: 890_880n,
    postYieldLiq: 0n,
    shares: 100_000_000_000n,
    recipientLamports: 42n,
    feeBps: 30,
    closed: false
  } satisfies SolanaSaleSnapshot,
  expectedLiquid = 500_000_000n,
  minimumLiquid = 497_500_000n

test("reads post-claim reserves in one unsigned simulation and rejects an incomplete or mismatched pool", async () => {
  const { create, profile } = solanaFixture(),
    client = await create(),
    authority = Keypair.generate().publicKey,
    program = new PublicKey(
      profile.solana.programs[NativePoolName.liqSwap].address
    ),
    [pool, bump] = PublicKey.findProgramAddressSync(
      [Buffer.from("pool"), authority.toBuffer()],
      program
    ),
    [vault, vaultBump] = PublicKey.findProgramAddressSync(
      [Buffer.from("native"), pool.toBuffer()],
      program
    ),
    { liqsolMint } = client.syndication.addresses(authority),
    coder = new BorshAccountsCoder(liqSwapIdl),
    state = await coder.encode("pool", {
      authority,
      bump,
      vaultBump,
      feeBps: 30,
      peakSurchargeBps: 0,
      closed: false,
      closedBeneficiary: PublicKey.default
    }),
    shares = Buffer.alloc(MintLayout.span),
    liquid = Buffer.alloc(AccountLayout.span),
    rent = Buffer.alloc(17),
    account = (owner: PublicKey, data: Buffer, lamports = 1) => ({
      owner: owner.toBase58(),
      data: [data.toString("base64"), "base64"],
      executable: false,
      lamports
    })
  MintLayout.encode(
    {
      mintAuthorityOption: 1,
      mintAuthority: pool,
      supply: saleSnapshot.shares,
      decimals: 9,
      isInitialized: true,
      freezeAuthorityOption: 0,
      freezeAuthority: PublicKey.default
    },
    shares
  )
  AccountLayout.encode(
    {
      mint: liqsolMint,
      owner: vault,
      amount: 27_000_000_000n,
      delegateOption: 0,
      delegate: PublicKey.default,
      state: 1,
      isNativeOption: 0,
      isNative: 0n,
      delegatedAmount: 0n,
      closeAuthorityOption: 0,
      closeAuthority: PublicKey.default
    },
    liquid
  )
  rent.writeBigUInt64LE(3_480n)
  rent.writeDoubleLE(2, 8)
  const accounts = [
      account(program, state),
      account(
        SystemProgram.programId,
        Buffer.alloc(0),
        Number(saleSnapshot.nativeVaultLamports)
      ),
      account(TOKEN_PROGRAM_ID, shares),
      account(TOKEN_2022_PROGRAM_ID, liquid),
      account(
        new PublicKey("Sysvar1111111111111111111111111111111111111"),
        rent
      )
    ],
    context = { slot: saleSnapshot.slot },
    value: SimulatedTransactionResponse = { err: null, logs: [], accounts },
    simulate = jest
      .spyOn(client.provider.connection, "simulateTransaction")
      .mockResolvedValue({ context, value }),
    read = () => client.readNativePoolSaleSnapshot(authority),
    snapshot = await read()
  expect({ ...snapshot, recipientLamports: 42n }).toEqual({
    ...saleSnapshot,
    postYieldLiq: 27_000_000_000n
  })
  expect(simulate).toHaveBeenCalledTimes(1)
  const [transaction, options] = simulate.mock.calls[0]
  expect(
    transaction.signatures.every(bytes => bytes.every(byte => byte === 0))
  ).toBe(true)
  expect(options).toMatchObject({
    sigVerify: false,
    replaceRecentBlockhash: true,
    accounts: {
      addresses: [
        pool.toBase58(),
        vault.toBase58(),
        PublicKey.findProgramAddressSync(
          [Buffer.from("lp_mint"), pool.toBuffer()],
          program
        )[0].toBase58(),
        getAssociatedTokenAddressSync(
          liqsolMint,
          vault,
          true,
          TOKEN_2022_PROGRAM_ID
        ).toBase58(),
        SYSVAR_RENT_PUBKEY.toBase58()
      ]
    }
  })
  const recipient = Keypair.generate().publicKey,
    owner = account(SystemProgram.programId, Buffer.alloc(0), 42),
    readOwner = () => client.readNativePoolSaleSnapshot(authority, recipient)
  simulate.mockResolvedValueOnce({
    context,
    value: { ...value, accounts: [...accounts, owner] }
  })
  expect(await readOwner()).toEqual({ ...snapshot, recipientLamports: 42n })
  expect(simulate.mock.calls[1][1]?.accounts?.addresses.at(-1)).toBe(
    recipient.toBase58()
  )
  await expect(readOwner()).rejects.toThrow("Incomplete pool simulation")
  for (const invalid of [
    null,
    { ...owner, executable: true },
    { ...owner, owner: program.toBase58() },
    { ...owner, lamports: Number.MAX_SAFE_INTEGER + 1 }
  ]) {
    simulate.mockResolvedValueOnce({
      context,
      value: { ...value, accounts: [...accounts, invalid] }
    })
    await expect(readOwner()).rejects.toThrow("Invalid Solana payout")
  }
  await expect(
    client.readNativePoolSaleSnapshot(authority, authority)
  ).rejects.toThrow("simulation payer")
  await expect(
    client.readNativePoolSaleSnapshot(authority, vault)
  ).rejects.toThrow("pool vault")
  simulate.mockResolvedValueOnce({
    context,
    value: { ...value, err: "AccountNotFound" }
  })
  await expect(read()).rejects.toThrow("Incomplete pool simulation")
  simulate.mockResolvedValueOnce({
    context,
    value: { ...value, accounts: accounts.slice(0, 4) }
  })
  await expect(read()).rejects.toThrow("Incomplete pool simulation")
  simulate.mockResolvedValueOnce({
    context,
    value: { ...value, accounts: [null, ...accounts.slice(1)] }
  })
  await expect(read()).rejects.toThrow(
    "Invalid or missing simulated pool account"
  )
  accounts[1].lamports = Number.MAX_SAFE_INTEGER + 1
  await expect(read()).rejects.toThrow("Invalid native pool")
  accounts[1].lamports = Number(saleSnapshot.nativeVaultLamports)
  await expect(
    client.readNativePoolSaleSnapshot(Keypair.generate().publicKey)
  ).rejects.toThrow("Invalid native pool")
  expect(quoteWasm).toEqual(readArtifact(solana.quoteHelper.path))
})

test("should price two independent sales when the delivered amount can fall to the WIRE floor", async () => {
  const price = await createSolanaSalePricing(quoteWasm)
  expect(price(saleSnapshot, expectedLiquid, minimumLiquid)).toEqual({
    expectedNative: 492_424_532n,
    nativeAtMinimumReturn: 489_962_408n,
    expectedInputFee: 1_500_000n,
    inputFeeAtMinimumReturn: 1_492_500n
  })
  const settled = { ...saleSnapshot, postYieldLiq: 27_000_000_000n }
  expect(price(settled, expectedLiquid, minimumLiquid)).toMatchObject({
    expectedNative: 391_911_441n,
    nativeAtMinimumReturn: 389_956_584n
  })
  expect(
    price(saleSnapshot, 9_007_199_254_740_993n, expectedLiquid)
  ).toMatchObject({
    expectedNative: 98_999_455_810n,
    nativeAtMinimumReturn: 492_424_532n,
    expectedInputFee: 27_021_597_764_223n
  })
})

test("should distinguish producer rejections when either sale exceeds the pool or recipient limits", async () => {
  const price = await createSolanaSalePricing(quoteWasm),
    maximum = (1n << 64n) - 1n,
    exact = { ...saleSnapshot, recipientLamports: maximum - 492_424_532n }
  expect(
    price(exact, expectedLiquid, expectedLiquid).nativeAtMinimumReturn
  ).toBe(492_424_532n)
  for (const state of [
    { ...exact, recipientLamports: exact.recipientLamports + 1n },
    { ...saleSnapshot, closed: true },
    { ...saleSnapshot, shares: 0n },
    { ...saleSnapshot, postYieldLiq: maximum }
  ]) {
    expect(() => price(state, expectedLiquid, minimumLiquid)).toThrow(
      SolanaSaleRejected
    )
  }
  expect(() => price(saleSnapshot, expectedLiquid, 999_999n)).toThrow(
    "AmountTooSmall"
  )
})

test("should refuse invalid observations and mismatched pricing bytes before returning a sale", async () => {
  await expect(createSolanaSalePricing(quoteWasm.subarray(1))).rejects.toThrow(
    "checksum mismatch"
  )
  const price = await createSolanaSalePricing(quoteWasm)
  for (const invalid of [
    { slot: Number.MAX_SAFE_INTEGER + 1 },
    { slot: -1 },
    { nativeVaultLamports: saleSnapshot.rentExemptMinimum - 1n },
    { nativeVaultLamports: 1n << 64n },
    { rentExemptMinimum: -1n },
    { recipientLamports: -1n },
    { postYieldLiq: -1n },
    { feeBps: 10_000 }
  ]) {
    expect(() =>
      price({ ...saleSnapshot, ...invalid }, expectedLiquid, minimumLiquid)
    ).toThrow(RangeError)
  }
  expect(() => price(saleSnapshot, expectedLiquid, 0n)).toThrow(RangeError)
  expect(() => price(saleSnapshot, 1n << 64n, minimumLiquid)).toThrow(
    RangeError
  )
  expect(() => price(saleSnapshot, minimumLiquid, expectedLiquid)).toThrow(
    RangeError
  )
})

test("uses the verified V4 pool at one block and separates the ETH refund from refill", async () => {
  const { create, call, state, provider } = ethereumFixture(),
    client = await create(),
    pool = client.nativePool
  await expect(pool.quoteNativeToLiq(100n)).resolves.toEqual({
    blockNumber: 71,
    output: 90n,
    nativeRefund: 9n,
    liqMinted: 7n,
    nativeToStaking: 8n
  })
  await expect(pool.quoteLiqToNative(90n)).resolves.toMatchObject({
    blockNumber: 71,
    output: 82n,
    nativeRefund: 0n
  })
  expect(call.mock.calls.every(([request]) => request.blockTag === 71)).toBe(
    true
  )
  expect(
    jest
      .mocked(provider.getStorage)
      .mock.calls.every(([, , block]) => block === 71)
  ).toBe(true)
  expect(
    jest.mocked(provider.getCode).mock.calls.every(([, block]) => block === 71)
  ).toBe(true)
  call.mockRejectedValueOnce(new Error("Pool view unavailable"))
  await expect(pool.quoteLiqToNative(90n)).rejects.toThrow(
    "Pool view unavailable"
  )
  state.cost = 101n
  await expect(pool.quoteNativeToLiq(100n)).rejects.toThrow("purchase plan")
  await expect(pool.quoteLiqToNative(0n)).rejects.toThrow("positive uint256")
  await expect(pool.quoteNativeToLiq(MaxUint256 + 1n)).rejects.toThrow(
    "positive uint256"
  )
  state.poolPaused = true
  await expect(pool.quoteLiqToNative(90n)).rejects.toThrow("paused")
  state.poolPaused = false
  state.tokenPaused = true
  await expect(pool.quoteLiqToNative(90n)).rejects.toThrow("paused")
  state.tokenPaused = false
  state.token = getAddress(toBeHex(500, 20))
  await expect(pool.quoteLiqToNative(90n)).rejects.toThrow("does not match")
})

test("fails closed on a substituted pool ABI or implementation and keeps core-only access", async () => {
  const { profile, create } = ethereumFixture(),
    pool = profile.ethereum.contracts[NativePoolName.LiqETHSplitParityPool]
  pool.abiSha256 = "0".repeat(64)
  await expect(create()).rejects.toThrow("ABI")
  pool.abiSha256 =
    ethereum.contracts[NativePoolName.LiqETHSplitParityPool].abiSha256
  pool.implementationCodeSha256 = "0".repeat(64)
  await expect(create()).rejects.toThrow("implementation code")
  delete profile.ethereum.contracts[NativePoolName.LiqETHSplitParityPool]
  const client = await create()
  expect(client.syndication).toBeDefined()
  expect(() => client.nativePool).toThrow("no verified")
})

test("uses the producer WASM with one-slot config and ring reads in both directions", async () => {
  const { create } = solanaFixture(),
    client = await create(quoteWasm),
    { history, pricing } = mockDepositPricing(client.syndication.program),
    pool = {
      native: 100_000_000_000n,
      liq: 0n,
      shares: 100_000_000_000n,
      closed: false,
      feeBps: 30
    },
    maximum = (1n << 64n) - 1n,
    sale = {
      pool,
      amount: 500_000_000n,
      minimumOutput: 1n,
      maximumOutput: maximum
    }
  expect(client.nativePool.quoteLiqToNative(sale)).toMatchObject({
    output: 492_424_532n,
    inputFee: 1_500_000n
  })
  expect(pricing).not.toHaveBeenCalled()
  history.mockResolvedValue({
    currentIndex: 2,
    totalEntriesAdded: new BN(12),
    maxEntries: 10,
    entries: [
      500_000_000, 500_000_000, 111, 222, 333, 444, 555, 500_000_000, 0,
      500_000_000
    ].map(rate => ({ timestamp: new BN(0), scaledRate: new BN(rate) })),
    bump: 0
  })
  const snapshot = await client.syndication.readDepositPricing(),
    terms = client.nativePool.getDepositPricing(snapshot)
  expect(snapshot.slot).toBe(123)
  expect(terms).toEqual({
    mintRatio: {
      numerator: 1_001_000_000_000n,
      denominator: 1_000_000_000_000n
    },
    minimumMint: 17n
  })
  expect(
    client.nativePool.quoteNativeToLiq({
      ...sale,
      ...terms,
      amount: 507_575_468n,
      minimumOutput: 500_000_000n,
      peakSurchargeBps: 0,
      maximumMint: client.nativePool.mintCapacity(
        terms.mintRatio,
        maximum,
        maximum
      ),
      rentExemptMinimum: 890_880n,
      conversionEnabled: true
    })
  ).toMatchObject({ output: 500_000_000n, nativeRefund: 0n })
  await expect(
    client.syndication.quoteDepositBudget(1001n)
  ).resolves.toMatchObject({ protocolFee: 1n, expectedLiquidAmount: 1000n })
  expect(pricing).toHaveBeenCalledTimes(2)
  expect(() =>
    client.nativePool.quoteLiqToNative({
      ...sale,
      pool: { ...pool, closed: true }
    })
  ).toThrow("PoolClosed")
  expect(() =>
    client.nativePool.quoteLiqToNative({ ...sale, minimumOutput: sale.amount })
  ).toThrow("MinimumNotSatisfied")
})

test("should require the preview WASM for both deposit quotes and transaction construction", async () => {
  const { create } = solanaFixture(),
    client = await create(),
    { syndication } = client
  jest.spyOn(syndication, "read").mockResolvedValue({
    nativeBalance: 1_000n,
    liquidBalance: 0n,
    decimals: 9,
    minimumDeposit: 1n,
    minimumSyndication: 1n,
    maximumSyndication: 1_000n,
    depositEnabled: true,
    postLaunch: true,
    mapped: true,
    paused: false
  })
  const readPricing = jest.spyOn(syndication, "readDepositPricing")
  await expect(syndication.quoteDeposit(100n)).rejects.toThrow("quoteWasm")
  await expect(syndication.quoteDepositBudget(100n)).rejects.toThrow(
    "quoteWasm"
  )
  await expect(syndication.deposit(PublicKey.default, 100n, 1)).rejects.toThrow(
    "quoteWasm"
  )
  expect(readPricing).not.toHaveBeenCalled()
  expect(() => client.nativePool).toThrow("quoteWasm")
})

test("requires separate helper and deployed Solana program identities", async () => {
  const { profile, create } = solanaFixture(),
    program = profile.solana.programs[NativePoolName.liqSwap]
  await expect(create(quoteWasm.subarray(1))).rejects.toThrow(
    "checksum mismatch"
  )
  program.programBinarySha256 = "0".repeat(64)
  await expect(create(quoteWasm)).rejects.toThrow("artifact program mismatch")
  program.idlSha256 = "0".repeat(64)
  await expect(create(quoteWasm)).rejects.toThrow("IDL")
  delete profile.solana.programs[NativePoolName.liqSwap]
  const core = await create(quoteWasm)
  expect(() => core.nativePool).toThrow("no verified")
  expect(core.syndication).toBeDefined()
})

test("retained suites cannot opt into a preview helper or a pool by supplying bytes", async () => {
  const profile = createOutpostDeploymentProfileFixture(),
    provider = createSolanaProviderFixture(profile),
    family = OutpostChainFamily.solana
  await expect(
    OutpostClient.create({ family, options: { profile, provider, quoteWasm } })
  ).rejects.toThrow("no matching quote helper")
  const retained = await OutpostClient.create({
    family,
    options: { profile, provider }
  })
  expect(() => retained.nativePool).toThrow("no verified")
  profile.solana.programs[NativePoolName.liqSwap] =
    fixture().solana.programs[NativePoolName.liqSwap]
  await expect(
    OutpostClient.create({ family, options: { profile, provider, quoteWasm } })
  ).rejects.toThrow("IDL")
})

test("quotes against a new observation rather than a prior balance or rate", async () => {
  const { create } = solanaFixture(),
    client = await create(quoteWasm),
    { history, pricing } = mockDepositPricing(client.syndication.program)
  await expect(
    client.syndication.quoteDepositBudget(100n)
  ).resolves.toMatchObject({ protocolFee: 0n, expectedLiquidAmount: 100n })
  history.mockResolvedValue({
    currentIndex: 0,
    totalEntriesAdded: new BN(0),
    maxEntries: 10,
    entries: [{ timestamp: new BN(0), scaledRate: new BN(50_000_000_000) }],
    bump: 0
  })
  await expect(
    client.syndication.quoteDepositBudget(100n)
  ).resolves.toMatchObject({
    protocolFee: 9n,
    expectedLiquidAmount: 90n,
    unspentBudget: 1n
  })
  pricing.mockRejectedValueOnce(new Error("Solana read failed"))
  await expect(client.syndication.quoteDepositBudget(100n)).rejects.toThrow(
    "Solana read failed"
  )
})
