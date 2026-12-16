import {
  AnchorProvider,
  BN,
  BorshInstructionCoder,
  Program,
  Wallet
} from "@coral-xyz/anchor"
import { Connection, Keypair, PublicKey, StakeProgram } from "@solana/web3.js"
import {
  liqsolCoreIdl,
  type LiqsolCore
} from "@wireio/outpost-solana-artifacts"
import {
  liqsolCoreIdl as sandboxIdl,
  type LiqsolCore as SandboxCore
} from "@wireio/outpost-solana-artifacts-v0-5-0-preview-1"
import {
  liqsolCoreIdl as testnetIdl,
  type LiqsolCore as TestnetCore
} from "@wireio/outpost-solana-artifacts-v0-4-2"
import { SlugName } from "@wireio/sdk-core"
import type {
  SolanaCoreProgram,
  SolanaSyndicationState
} from "@wireio/sdk-outpost"
import { SolanaSyndicationClient } from "@wireio/sdk-outpost/clients/solana/SolanaSyndicationClient"

/** Build real producer-IDL instructions against an in-memory readiness fixture. */
function fixture(
  mockRead = true,
  depositFeeMultiplier = 2,
  createProgram: (provider: AnchorProvider) => SolanaCoreProgram = provider =>
    new Program<LiqsolCore>(liqsolCoreIdl, provider)
) {
  const wallet = new Wallet(Keypair.generate()),
    provider = new AnchorProvider(
      new Connection("https://example.invalid"),
      wallet,
      {}
    ),
    program = createProgram(provider),
    client = new SolanaSyndicationClient(program, {
      tokenProgramAddress: Keypair.generate().publicKey.toBase58(),
      transferHookProgramAddress: Keypair.generate().publicKey.toBase58()
    }),
    state: SolanaSyndicationState = {
      nativeBalance: 2_500_000_000n,
      liquidBalance: 2_000_000_000n,
      decimals: 9,
      minimumDeposit: 10_000_000n,
      minimumSyndication: 2_500_000n,
      maximumSyndication: 10_000_000_000n,
      depositEnabled: true,
      postLaunch: true,
      mapped: true,
      paused: false
    }
  if (mockRead) jest.spyOn(client, "read").mockImplementation(async () => state)
  const { globalConfig } = program.account,
    coder = program.coder.accounts,
    empty = Buffer.alloc(globalConfig.size),
    configIdl = program.idl.accounts.find(
      value => value.name === "globalConfig"
    )
  if (!configIdl) throw new Error("Missing globalConfig in core IDL")
  empty.set(configIdl.discriminator)
  const config = jest.fn(() => ({ depositFeeMultiplier })),
    history = jest
      .fn<ReturnType<typeof program.account.payRateHistory.fetch>, []>()
      .mockResolvedValue({
        currentIndex: 0,
        totalEntriesAdded: new BN(0),
        maxEntries: 10,
        entries: [],
        bump: 0
      }),
    account = (data: Buffer) => ({
      data,
      owner: program.programId,
      executable: false,
      lamports: 1,
      rentEpoch: 0
    }),
    pricing = jest
      .spyOn(provider.connection, "getMultipleAccountsInfoAndContext")
      .mockImplementation(async () => ({
        context: { slot: 123 },
        value: [
          account(
            await coder.encode("globalConfig", {
              ...coder.decode<Awaited<ReturnType<typeof globalConfig.fetch>>>(
                "globalConfig",
                empty
              ),
              minUserDeposit: new BN(17),
              ...config()
            })
          ),
          account(await coder.encode("payRateHistory", await history()))
        ]
      }))
  return {
    client,
    program,
    user: wallet.publicKey,
    state,
    config,
    history,
    pricing
  }
}

describe("Solana syndication", () => {
  it.each([
    {
      name: "Devnet",
      createProgram: (provider: AnchorProvider) =>
        new Program<LiqsolCore>(liqsolCoreIdl, provider)
    },
    {
      name: "Sandbox",
      createProgram: (provider: AnchorProvider) =>
        new Program<SandboxCore>(sandboxIdl, provider)
    },
    {
      name: "Testnet",
      createProgram: (provider: AnchorProvider) =>
        new Program<TestnetCore>(testnetIdl, provider)
    }
  ])(
    "reads $name pricing in one slot and retains raw ring order and full-width rates",
    async ({ createProgram }) => {
      const { client, user, pricing, history } = fixture(
          true,
          2,
          createProgram
        ),
        addresses = client.addresses(user),
        max = (1n << 64n) - 1n
      history.mockResolvedValue({
        currentIndex: 1,
        totalEntriesAdded: new BN(max.toString()),
        maxEntries: 2,
        entries: [max, 0n].map(rate => ({
          timestamp: new BN(0),
          scaledRate: new BN(rate.toString())
        })),
        bump: 0
      })
      expect(await client.readDepositPricing()).toEqual({
        slot: 123,
        minUserDeposit: 17n,
        depositFeeMultiplier: 2,
        history: {
          currentIndex: 1,
          totalEntriesAdded: max,
          maxEntries: 2,
          scaledRates: [max, 0n]
        }
      })
      expect(pricing).toHaveBeenCalledTimes(1)
      expect(pricing).toHaveBeenCalledWith([
        addresses.globalConfig,
        addresses.payRateHistory
      ])
      history.mockResolvedValue({
        currentIndex: 1,
        totalEntriesAdded: new BN(3),
        maxEntries: 2,
        entries: [50_000_000_000, 0].map(rate => ({
          timestamp: new BN(0),
          scaledRate: new BN(rate)
        })),
        bump: 0
      })
      await expect(client.quoteDepositBudget(100n)).resolves.toMatchObject({
        depositAmount: 90n,
        protocolFee: 9n,
        unspentBudget: 1n
      })
      pricing.mockRejectedValueOnce(new Error("Pricing unavailable"))
      await expect(client.quoteDepositBudget(100n)).rejects.toThrow(
        "Pricing unavailable"
      )
    }
  )

  it("rejects missing, foreign, swapped or malformed pricing accounts", async () => {
    const { client, pricing, program, history } = fixture(),
      {
        context,
        value: [config, rates]
      } = await program.provider.connection.getMultipleAccountsInfoAndContext(
        []
      )
    if (!config || !rates) throw new Error("Missing pricing fixture")
    pricing.mockResolvedValueOnce({
      context: { slot: -1 },
      value: [config, rates]
    })
    await expect(client.readDepositPricing()).rejects.toThrow("pricing slot")
    for (const value of [
      [null, rates],
      [{ ...config, executable: true }, rates],
      [config, { ...rates, executable: true }],
      [{ ...config, owner: Keypair.generate().publicKey }, rates],
      [config, { ...rates, data: rates.data.subarray(0, 9) }],
      [config, null],
      [config, { ...rates, owner: Keypair.generate().publicKey }],
      [rates, config]
    ]) {
      pricing.mockResolvedValueOnce({ context, value })
      await expect(client.quoteDepositBudget(100n)).rejects.toThrow()
    }
    history.mockResolvedValue({
      currentIndex: 1,
      maxEntries: 1,
      totalEntriesAdded: new BN(1),
      entries: [],
      bump: 0
    })
    await expect(client.quoteDeposit(1n)).rejects.toThrow(
      "Invalid liqSOL pay-rate history"
    )
  })

  it.each([
    [
      0,
      0,
      [191780821, 191780821, 191780821, 191780821, 191780821, 999999999],
      2_000_000_000n,
      767124n
    ],
    [2, 12, [100, 200, 300, 400, 500, 600], 1_000_000_000_000n, 720n],
    [0, 0, [1, 2, 0, 0, 0, 999999999], 1_000_000_000_000n, 4n],
    [0, 0, [0, 0, 0], 2_000_000_000n, 0n],
    [0, 0, [], 2_000_000_000n, 0n]
  ])(
    "quotes circular history %i/%i with contract ceiling rounding",
    async (currentIndex, totalEntriesAdded, rates, amount, fee) => {
      const { client, history } = fixture()
      history.mockResolvedValue({
        currentIndex,
        totalEntriesAdded: new BN(totalEntriesAdded),
        maxEntries: 6,
        entries: rates.map(rate => ({
          timestamp: new BN(0),
          scaledRate: new BN(rate)
        })),
        bump: 0
      })
      await expect(client.quoteDeposit(amount)).resolves.toEqual({
        amount,
        fee,
        totalDebit: amount + fee
      })
    }
  )

  it("rounds the average up before rounding the fee and propagates unavailable quotes", async () => {
    const { client, history } = fixture()
    history.mockResolvedValue({
      currentIndex: 0,
      totalEntriesAdded: new BN(0),
      maxEntries: 2,
      entries: [1, 2].map(rate => ({
        timestamp: new BN(0),
        scaledRate: new BN(rate)
      })),
      bump: 0
    })
    await expect(client.quoteDeposit(250_000_000_001n)).resolves.toMatchObject({
      fee: 2n
    })
    await expect(client.quoteDeposit(0n)).rejects.toThrow("positive u64")
    await expect(client.quoteDeposit(1n << 64n)).rejects.toThrow("positive u64")
    await expect(client.quoteDeposit((1n << 64n) - 1n)).rejects.toThrow(
      "contract limit"
    )
    history.mockRejectedValueOnce(new Error("Pay-rate RPC unavailable"))
    await expect(client.quoteDeposit(1n)).rejects.toThrow(
      "Pay-rate RPC unavailable"
    )
  })

  it("inverts one fee observation to fit the budget with ceiling-rounded fees", async () => {
    const { client, config, history } = fixture(true, 1)
    history.mockResolvedValue({
      currentIndex: 0,
      totalEntriesAdded: new BN(0),
      maxEntries: 1,
      entries: [{ timestamp: new BN(0), scaledRate: new BN("100000000000") }],
      bump: 0
    })
    await expect(client.quoteDepositBudget(100n)).resolves.toEqual({
      budget: 100n,
      depositAmount: 90n,
      protocolFee: 9n,
      nativeDebit: 99n,
      expectedLiquidAmount: 90n,
      unspentBudget: 1n
    })
    expect(config).toHaveBeenCalledTimes(1)
    expect(history).toHaveBeenCalledTimes(1)
    expect(client.read).not.toHaveBeenCalled()
    expect((await client.quoteDeposit(91n)).totalDebit).toBe(101n)
    // Exhaustively check maximality against the existing principal quote path.
    await Promise.all(
      Array.from({ length: 80 }, async (_, index) => {
        const budget = BigInt(index + 2),
          result = await client.quoteDepositBudget(budget)
        expect(result.nativeDebit).toBeLessThanOrEqual(budget)
        expect(
          (await client.quoteDeposit(result.depositAmount + 1n)).totalDebit
        ).toBeGreaterThan(budget)
        expect(result.nativeDebit + result.unspentBudget).toBe(budget)
      })
    )
  })

  it.each([
    [1_000_000_000_002n, 1_000_000_000_000n, 1n, 1n],
    [1_000_000_000_003n, 1_000_000_000_001n, 2n, 0n]
  ])(
    "preserves the ceiling-fee boundary for a %s budget",
    async (budget, principal, fee, remainder) => {
      const { client, history } = fixture(true, 1)
      history.mockResolvedValue({
        currentIndex: 0,
        totalEntriesAdded: new BN(0),
        maxEntries: 1,
        entries: [{ timestamp: new BN(0), scaledRate: new BN(1) }],
        bump: 0
      })
      await expect(client.quoteDepositBudget(budget)).resolves.toEqual({
        budget,
        depositAmount: principal,
        protocolFee: fee,
        nativeDebit: principal + fee,
        expectedLiquidAmount: principal,
        unspentBudget: remainder
      })
    }
  )

  it("uses current fee state for each budget request without an internal quote cache", async () => {
    const { client, config, history } = fixture(true, 1)
    await expect(client.quoteDepositBudget(100n)).resolves.toMatchObject({
      depositAmount: 100n,
      protocolFee: 0n
    })
    history.mockResolvedValue({
      currentIndex: 0,
      totalEntriesAdded: new BN(0),
      maxEntries: 1,
      entries: [{ timestamp: new BN(0), scaledRate: new BN("100000000000") }],
      bump: 0
    })
    await expect(client.quoteDepositBudget(100n)).resolves.toMatchObject({
      depositAmount: 90n,
      protocolFee: 9n
    })
    config.mockReturnValue({ depositFeeMultiplier: 2 })
    await expect(client.quoteDepositBudget(100n)).resolves.toMatchObject({
      depositAmount: 83n,
      protocolFee: 17n,
      unspentBudget: 0n
    })
    expect(config).toHaveBeenCalledTimes(3)
    expect(history).toHaveBeenCalledTimes(3)
    expect(client.read).not.toHaveBeenCalled()
  })

  it("preserves a fee-free u64 budget and rejects dust, invalid budgets and read failures", async () => {
    const { client, history } = fixture(),
      maximum = (1n << 64n) - 1n
    expect(await client.quoteDepositBudget(maximum)).toEqual({
      budget: maximum,
      depositAmount: maximum,
      protocolFee: 0n,
      nativeDebit: maximum,
      expectedLiquidAmount: maximum,
      unspentBudget: 0n
    })
    await expect(client.quoteDepositBudget(maximum + 1n)).rejects.toThrow(
      "positive u64"
    )
    await expect(client.quoteDepositBudget(0n)).rejects.toThrow("positive u64")
    history.mockResolvedValueOnce({
      currentIndex: 0,
      totalEntriesAdded: new BN(0),
      maxEntries: 1,
      entries: [{ timestamp: new BN(0), scaledRate: new BN(1) }],
      bump: 0
    })
    await expect(client.quoteDepositBudget(1n)).rejects.toThrow("positive u64")
    history.mockRejectedValueOnce(new Error("Pay-rate RPC unavailable"))
    await expect(client.quoteDepositBudget(100n)).rejects.toThrow(
      "Pay-rate RPC unavailable"
    )
  })

  it("keeps a high-fee budget within the producer's total-debit u64 limit", async () => {
    const { client, history } = fixture(true, 65535),
      maximum = (1n << 64n) - 1n
    history.mockResolvedValue({
      currentIndex: 0,
      totalEntriesAdded: new BN(0),
      maxEntries: 1,
      entries: [
        { timestamp: new BN(0), scaledRate: new BN(maximum.toString()) }
      ],
      bump: 0
    })
    const result = await client.quoteDepositBudget(maximum)
    expect(result.nativeDebit).toBeLessThanOrEqual(maximum)
    expect(result.depositAmount).toBeGreaterThan(0n)
    await expect(
      client.quoteDeposit(result.depositAmount)
    ).resolves.toMatchObject({ totalDebit: result.nativeDebit })
    await expect(
      client.quoteDeposit(result.depositAmount + 1n)
    ).rejects.toThrow("contract limit")
  })

  it("rejects deposits whose protocol fee consumes the remaining wallet balance", async () => {
    const { client, user, state, history } = fixture()
    state.nativeBalance = 2_000_767_124n
    history.mockResolvedValue({
      currentIndex: 0,
      totalEntriesAdded: new BN(0),
      maxEntries: 1,
      entries: [{ timestamp: new BN(0), scaledRate: new BN(191780821) }],
      bump: 0
    })
    await expect(client.deposit(user, 2_000_000_000n, 42)).rejects.toThrow(
      "plus protocol fee"
    )
  })

  it("reads real admission gates and refuses mismatched mint or companion identities", async () => {
    const { client, program, user } = fixture(false),
      addresses = client.addresses(user),
      tokenCode = new BN(SlugName.from("LIQSOL")),
      globalConfig = program.account.globalConfig,
      globalState = program.account.globalState,
      outpostConfig = program.account.outpostConfig,
      distributionState = program.account.distributionState,
      state = { wireState: { postLaunch: {} }, paused: false, frozen: false },
      mapping = {
        tokenAddressesByCode: [{ tokenCode, mint: addresses.liqsolMint }],
        precisionByTokenCode: [{ tokenCode, decimals: 9 }]
      },
      connection = program.provider.connection

    jest.spyOn(globalConfig, "fetch").mockResolvedValue({
      minUserDeposit: new BN(10),
      minSyndicationPerTransfer: new BN(25),
      maxSyndicationPerTransfer: new BN(100),
      featureFlags: 1
    } as Awaited<ReturnType<typeof globalConfig.fetch>>)
    jest
      .spyOn(globalState, "fetch")
      .mockResolvedValue(state as Awaited<ReturnType<typeof globalState.fetch>>)
    jest
      .spyOn(outpostConfig, "fetch")
      .mockResolvedValue(
        mapping as Awaited<ReturnType<typeof outpostConfig.fetch>>
      )
    const distribution = jest
      .spyOn(distributionState, "fetch")
      .mockResolvedValue({
        liqsolMint: addresses.liqsolMint
      } as Awaited<ReturnType<typeof distributionState.fetch>>)
    jest.spyOn(connection, "getAccountInfo").mockResolvedValue(null)
    jest.spyOn(connection, "getBalance").mockResolvedValue(2_500_000_000)
    const companions = jest
      .spyOn(connection, "getMultipleAccountsInfo")
      .mockResolvedValue(
        [addresses.liqsolProgram, addresses.transferHookProgram].map(owner => ({
          owner,
          executable: true,
          data: Buffer.alloc(0),
          lamports: 1
        }))
      )

    await expect(client.read(user)).resolves.toMatchObject({
      nativeBalance: 2_500_000_000n,
      liquidBalance: 0n,
      minimumDeposit: 10n,
      minimumSyndication: 25n,
      maximumSyndication: 100n,
      depositEnabled: true,
      postLaunch: true,
      mapped: true,
      paused: false
    })
    mapping.precisionByTokenCode[0].decimals = 6
    state.paused = true
    await expect(client.read(user)).resolves.toMatchObject({
      mapped: false,
      paused: true
    })
    distribution.mockResolvedValueOnce({
      liqsolMint: PublicKey.default
    } as Awaited<ReturnType<typeof distributionState.fetch>>)
    await expect(client.read(user)).rejects.toThrow("do not match")
    companions.mockResolvedValueOnce([null, null])
    await expect(client.read(user)).rejects.toThrow("do not match")
    jest
      .spyOn(connection, "getBalance")
      .mockRejectedValueOnce(new Error("RPC unavailable"))
    await expect(client.read(user)).rejects.toThrow("RPC unavailable")
  })

  it("refuses a syndication below the current configured minimum", async () => {
    const { client, user, state } = fixture()
    await expect(
      client.syndicate(user, state.minimumSyndication - 1n)
    ).rejects.toThrow("minimum")
    await expect(
      client.syndicate(user, state.minimumSyndication)
    ).resolves.toBeDefined()
  })

  it("encodes a native deposit with the u32 seed and canonical ephemeral stake account", async () => {
    const { client, program, user } = fixture(),
      transaction = await client.deposit(user, 2_000_000_000n, 42),
      instruction = transaction.instructions[1],
      decoded = new BorshInstructionCoder(program.idl).decode(instruction.data),
      ephemeral = await PublicKey.createWithSeed(
        user,
        "ephemeral_42",
        StakeProgram.programId
      )
    expect(decoded?.name).toBe("solToLiqsol")
    expect(decoded?.data).toEqual({
      amount: expect.objectContaining({}),
      seed: 42
    })
    expect(instruction.keys.some(key => key.pubkey.equals(ephemeral))).toBe(
      true
    )
    expect(transaction.signatures).toEqual([])
  })

  it("rejects invalid seeds, balances and disabled deposits", async () => {
    const { client, user, state } = fixture()
    for (const seed of [-1, 0x100000000, 1.5])
      await expect(client.deposit(user, 20_000_000n, seed)).rejects.toThrow(
        "seed"
      )
    for (const amount of [0n, 1n, state.nativeBalance])
      await expect(client.deposit(user, amount, 1)).rejects.toThrow()
    state.depositEnabled = false
    await expect(client.deposit(user, 20_000_000n, 1)).rejects.toThrow(
      "disabled"
    )
  })

  it("refuses PreLaunch, missing LIQSOL mapping, pauses and insufficient balance", async () => {
    const { client, user, state } = fixture()
    state.postLaunch = false
    await expect(client.syndicate(user, 1n)).rejects.toThrow("PostLaunch")
    state.postLaunch = true
    state.mapped = false
    await expect(client.syndicate(user, 1n)).rejects.toThrow(
      "mint and precision"
    )
    state.mapped = true
    state.paused = true
    await expect(client.syndicate(user, 1n)).rejects.toThrow("paused")
    state.paused = false
    await expect(
      client.syndicate(user, state.liquidBalance + 1n)
    ).rejects.toThrow("limit")
  })

  it("constructs PostLaunch custody with the outbound buffer and no prelaunch position", async () => {
    const { client, program, user } = fixture(),
      transaction = await client.syndicate(user, 2_000_000_000n),
      instruction = transaction.instructions[1],
      addresses = client.addresses(user)
    expect(
      new BorshInstructionCoder(program.idl).decode(instruction.data)?.name
    ).toBe("synd")
    expect(
      instruction.keys.some(key =>
        key.pubkey.equals(addresses.outboundMessageBuffer)
      )
    ).toBe(true)
    expect(transaction.signatures).toEqual([])
  })
})
