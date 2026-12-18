import type {
  DepositManager,
  LiqEthToken,
  SyndicationPool
} from "@wireio/outpost-ethereum-artifacts"
import { JsonRpcProvider, Wallet, toBeHex } from "ethers"
import {
  CurrentOutpostArtifactSuite,
  RegisteredArtifactSuites
} from "@wireio/sdk-outpost/artifacts/Registry"
import { EthereumSyndicationClient } from "@wireio/sdk-outpost/clients/ethereum/EthereumSyndicationClient"

const TokenAddress = "0x0000000000000000000000000000000000000011",
  PoolAddress = "0x0000000000000000000000000000000000000022"

/** Generated-contract doubles; no network or funded keys. */
function fixture(withMinimum = false) {
  const provider = new JsonRpcProvider("https://example.invalid"),
    wallet = Wallet.createRandom().connect(provider),
    deposit = {
      liqEth: jest.fn(async () => TokenAddress),
      minDeposit: jest.fn(async () => 10n),
      procFee: jest.fn(async () => 2n),
      deposit: jest.fn(async () => ({ hash: "deposit" }))
    },
    token = {
      getAddress: jest.fn(async () => TokenAddress),
      balanceOf: jest.fn(async () => 100n),
      allowance: jest.fn(async () => 0n),
      decimals: jest.fn(async () => 18n),
      paused: jest.fn(async () => false),
      totalSupply: jest.fn(async () => 100n),
      totalShares: jest.fn(async () => 100n),
      approve: jest.fn(async () => ({ hash: "approval" }))
    },
    minSyndication = jest.fn(async () => 5_000_000n),
    pool = {
      ...(withMinimum ? { minSyndication } : {}),
      liqTokenPrecision: jest.fn(async () => 18n),
      getAddress: jest.fn(async () => PoolAddress),
      liqETH: jest.fn(async () => TokenAddress),
      maxSyndicationPerTransfer: jest.fn(async () => 80n),
      paused: jest.fn(async () => false),
      syndicate: jest.fn(async () => ({ hash: "syndication" }))
    }
  jest.spyOn(provider, "getBalance").mockResolvedValue(200n)
  const getBlockNumber = jest
    .spyOn(provider, "getBlockNumber")
    .mockResolvedValue(42)
  const client = new EthereumSyndicationClient(
    deposit as unknown as DepositManager,
    token as unknown as LiqEthToken,
    pool as unknown as SyndicationPool,
    wallet,
    CurrentOutpostArtifactSuite.ethereum
  )
  return {
    client,
    deposit,
    token,
    pool,
    wallet,
    minSyndication,
    getBlockNumber
  }
}

describe("Ethereum syndication", () => {
  it.each([
    { version: "0.4.3", capped: false },
    { version: "0.5.0-preview.1", capped: false },
    { version: "0.5.2", capped: true },
    { version: "0.6.0-preview.1", capped: true }
  ])(
    "reads the $version deposit fee at the supply block using generated contracts",
    async ({ capped, version }) => {
      const { ethereum } = RegisteredArtifactSuites.find(
          suite => suite.ethereum.manifest.package.version === version
        ),
        provider = new JsonRpcProvider("https://example.invalid"),
        manager = ethereum.factories.DepositManager.connect(
          PoolAddress,
          provider
        ),
        token = ethereum.factories.LiqEthToken.connect(TokenAddress, provider),
        custody = ethereum.factories.SyndicationPool.connect(
          PoolAddress,
          provider
        ),
        client = new EthereumSyndicationClient(
          manager,
          token,
          custody,
          provider,
          ethereum
        ),
        amount = 10n ** 19n,
        shares = 1_000n,
        fee = 10_000n,
        expectedFee = capped ? shares : fee,
        managerToken = manager.liqEth.fragment.selector,
        supply = token.totalSupply.fragment.selector,
        feeCall = manager.interface.encodeFunctionData("procFee", [amount]),
        call = jest
          .spyOn(provider, "call")
          .mockImplementation(async ({ data, blockTag }) => {
            if (data === managerToken) return toBeHex(TokenAddress, 32)
            if (data === supply)
              return toBeHex(blockTag === 42 ? shares : 0n, 32)
            if (data === feeCall) return toBeHex(fee, 32)
            if (
              capped &&
              "totalShares" in token &&
              data === token.totalShares.fragment.selector
            )
              return toBeHex(shares, 32)
            throw new Error("Unexpected pricing read")
          })
      jest
        .spyOn(provider, "getBlockNumber")
        .mockResolvedValueOnce(42)
        .mockResolvedValue(43)
      await expect(client.quoteDepositBudget(amount)).resolves.toMatchObject({
        protocolFee: expectedFee,
        expectedLiquidAmount: amount - expectedFee
      })
      await expect(client.quoteDepositBudget(amount)).resolves.toMatchObject({
        protocolFee: 0n,
        expectedLiquidAmount: amount
      })
      const expected = [
        [42, TokenAddress, supply],
        [42, PoolAddress, managerToken],
        [42, PoolAddress, feeCall],
        [43, TokenAddress, supply],
        [43, PoolAddress, managerToken]
      ]
      if (capped && "totalShares" in token)
        expected.push([42, TokenAddress, token.totalShares.fragment.selector])
      // Parallel reads can arrive in either order. Check every selector, address and block.
      expect(
        call.mock.calls
          .map(([{ blockTag, to, data }]) => [blockTag, to, data])
          .sort()
      ).toEqual(expected.sort())
      call.mockRejectedValueOnce(new Error("Supply unavailable"))
      await expect(client.quoteDepositBudget(amount)).rejects.toThrow(
        "Supply unavailable"
      )
    }
  )

  it("should fail when a capped manager cannot read shares at the pricing block", async () => {
    const { client, token } = fixture()
    token.totalShares.mockRejectedValueOnce(new Error("Shares unavailable"))
    await expect(client.quoteDepositBudget(20n)).rejects.toThrow(
      "Shares unavailable"
    )
    expect(token.totalShares).toHaveBeenCalledWith({ blockTag: 42 })
  })

  it("quotes first mint without a fee and subsequent mint with the configured fee", async () => {
    const { client, token, deposit } = fixture()
    token.totalSupply.mockResolvedValueOnce(0n)
    await expect(client.quoteDeposit(20n)).resolves.toBe(20n)
    expect(deposit.procFee).not.toHaveBeenCalled()
    await expect(client.quoteDeposit(20n)).resolves.toBe(18n)
  })

  it("values only new shares after the fee rebase at the selected block", async () => {
    const { client, token, pool, wallet, getBlockNumber } = fixture(true),
      blockTag = 71
    await client.read(wallet.address, blockTag)
    const quote = await client.quoteDepositBudget(20n, {
      syndicate: true,
      blockTag
    })
    // 18 * 100 / 102 mints 17 shares, valued at floor(17 * 120 / 117).
    expect(quote.expectedLiquidAmount).toBe(18n)
    expect(quote.expectedReceipt).toBe(17n)
    expect(token.totalSupply).toHaveBeenCalledWith({ blockTag })
    expect(pool.maxSyndicationPerTransfer).toHaveBeenCalledWith({ blockTag })
    expect(getBlockNumber).not.toHaveBeenCalled()
    token.totalSupply.mockResolvedValueOnce(0n)
    expect(
      (await client.quoteDepositBudget(20n, { syndicate: true }))
        .expectedReceipt
    ).toBe(20n)
  })

  it("preserves a one-wei receipt loss and rejects a zero-share mint", async () => {
    const { client, token } = fixture(),
      amount = 10n ** 18n
    token.totalSupply.mockResolvedValue(amount)
    token.totalShares.mockResolvedValue(amount)
    const quote = await client.quoteDepositBudget(amount + 2n, {
      syndicate: true
    })
    expect(quote.expectedLiquidAmount).toBe(amount)
    expect(quote.expectedReceipt).toBe(amount - 1n)
    await expect(
      client.quoteDepositBudget(3n, { syndicate: true })
    ).rejects.toThrow(/zero liqETH shares/)
  })

  it("pins the supply and fee to one block per deposit quote", async () => {
    const { client, getBlockNumber, token, deposit } = fixture()
    getBlockNumber.mockResolvedValueOnce(41)
    await client.quoteDeposit(20n)
    await client.quoteDepositBudget(30n)
    expect(getBlockNumber).toHaveBeenCalledTimes(2)
    expect(token.totalSupply.mock.calls).toEqual([
      [{ blockTag: 41 }],
      [{ blockTag: 42 }]
    ])
    expect(deposit.procFee.mock.calls).toEqual([
      [20n, { blockTag: 41 }],
      [30n, { blockTag: 42 }]
    ])
  })

  it("propagates block and supply failures without falling back to latest", async () => {
    const { client, getBlockNumber, token, deposit } = fixture()
    getBlockNumber.mockRejectedValueOnce(new Error("Block unavailable"))
    await expect(client.quoteDepositBudget(20n)).rejects.toThrow(
      "Block unavailable"
    )
    expect(token.totalSupply).not.toHaveBeenCalled()
    token.totalSupply.mockRejectedValueOnce(new Error("Supply unavailable"))
    await expect(client.quoteDepositBudget(20n)).rejects.toThrow(
      "Supply unavailable"
    )
    expect(deposit.procFee).not.toHaveBeenCalled()
  })

  it("quotes a native budget without wallet reads, approvals or transactions", async () => {
    const { client, token, deposit, pool } = fixture(),
      read = jest.spyOn(client, "read")
    await expect(client.quoteDepositBudget(20n)).resolves.toEqual({
      budget: 20n,
      depositAmount: 20n,
      protocolFee: 2n,
      nativeDebit: 20n,
      expectedLiquidAmount: 18n,
      unspentBudget: 0n
    })
    token.totalSupply.mockResolvedValueOnce(0n)
    expect((await client.quoteDepositBudget(20n)).protocolFee).toBe(0n)
    expect(read).not.toHaveBeenCalled()
    expect(deposit.deposit).not.toHaveBeenCalled()
    expect(token.approve).not.toHaveBeenCalled()
    expect(pool.syndicate).not.toHaveBeenCalled()
    await expect(client.quoteDepositBudget(0n)).rejects.toThrow("positive")
    deposit.procFee.mockResolvedValueOnce(20n)
    await expect(client.quoteDepositBudget(20n)).rejects.toMatchObject({
      name: "NativeDepositRejected",
      message: expect.stringContaining("positive LIQ")
    })
    deposit.procFee.mockResolvedValueOnce(-1n)
    await expect(client.quoteDepositBudget(20n)).rejects.toThrow(
      "exceeds the native deposit budget"
    )
    deposit.procFee.mockRejectedValueOnce(new Error("Fee RPC unavailable"))
    await expect(client.quoteDepositBudget(20n)).rejects.toThrow(
      "Fee RPC unavailable"
    )
  })

  it("keeps budget quotes exact beyond number precision and rejects invalid native units", async () => {
    const { client } = fixture(),
      amount = 9007199254740993n
    expect((await client.quoteDepositBudget(amount)).expectedLiquidAmount).toBe(
      9007199254740991n
    )
    await expect(client.quoteDepositBudget(1n << 256n)).rejects.toThrow(
      "positive uint256"
    )
    await expect(client.quoteDepositBudget(-1n)).rejects.toThrow(
      "positive uint256"
    )
    await expect(
      client.quoteDepositBudget(1 as unknown as bigint)
    ).rejects.toThrow("positive uint256")
  })

  it("rejects invalid deposits and mismatched token custody before sending", async () => {
    const { client, deposit, pool } = fixture()
    for (const amount of [0n, 9n, 200n])
      await expect(client.deposit(amount)).rejects.toThrow()
    expect(deposit.deposit).not.toHaveBeenCalled()
    pool.liqETH.mockResolvedValue(PoolAddress)
    await expect(client.deposit(20n)).rejects.toThrow("do not match")
  })

  it("submits the native value without waiting or silently signing another action", async () => {
    const { client, deposit, token, pool } = fixture()
    await expect(client.deposit(20n)).resolves.toEqual({ hash: "deposit" })
    expect(deposit.deposit).toHaveBeenCalledWith({ value: 20n })
    expect(token.approve).not.toHaveBeenCalled()
    expect(pool.syndicate).not.toHaveBeenCalled()
  })

  it("keeps the pool's syndication pause separate from native deposits", async () => {
    const { client, deposit, token, pool, wallet } = fixture()
    pool.paused.mockResolvedValue(true)
    await expect(client.deposit(20n)).resolves.toEqual({ hash: "deposit" })
    await expect(
      client.syndicate(20n, wallet.signingKey.compressedPublicKey)
    ).rejects.toThrow("Syndication is paused")
    token.paused.mockResolvedValue(true)
    await expect(client.deposit(20n)).rejects.toThrow(
      "Liquid staking is paused"
    )
    expect(deposit.deposit).toHaveBeenCalledTimes(1)
    expect(pool.syndicate).not.toHaveBeenCalled()
  })

  it("converts the pool's credited depot minimum to external units and propagates read failures", async () => {
    const { client, wallet, pool, minSyndication } = fixture(true)
    const floor = 5_000_000_000_000_000n
    expect((await client.read(wallet.address)).minimumSyndication).toBe(floor)
    await expect(
      client.syndicate(floor - 1n, wallet.signingKey.compressedPublicKey)
    ).rejects.toThrow("minimum")
    expect(pool.syndicate).not.toHaveBeenCalled()
    minSyndication.mockRejectedValue(new Error("RPC unavailable"))
    await expect(client.read(wallet.address)).rejects.toThrow("RPC unavailable")
  })

  it("requires exact approval, wallet identity and configured limits", async () => {
    const { client, token, pool, wallet } = fixture()
    const key = wallet.signingKey.compressedPublicKey
    await expect(client.syndicate(20n, key)).rejects.toThrow("Approve")
    await client.approve(20n)
    expect(token.approve).toHaveBeenCalledWith(PoolAddress, 20n)
    token.allowance.mockResolvedValue(20n)
    await expect(
      client.syndicate(
        20n,
        Wallet.createRandom().signingKey.compressedPublicKey
      )
    ).rejects.toThrow("does not match")
    await expect(client.syndicate(81n, key)).rejects.toThrow("limit")
    await client.syndicate(20n, key)
    expect(pool.syndicate).toHaveBeenCalledTimes(1)
    expect(pool.syndicate).toHaveBeenCalledWith(20n, key)
  })
})
