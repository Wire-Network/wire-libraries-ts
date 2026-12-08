import { contracts, SlugName, SysioContracts } from "@wireio/sdk-core"
import {
  AbiCoder,
  dataSlice,
  getAddress,
  Interface,
  JsonRpcProvider,
  Wallet,
  ZeroAddress
} from "ethers"
import {
  EthereumTokenCustodyClient,
  type EthereumTokenCustodyDepositInput
} from "@wireio/sdk-outpost/clients/ethereum/EthereumTokenCustodyClient"
import type {
  EthereumCustodyStateResult,
  EthereumTokenCustodyContract
} from "@wireio/sdk-outpost/clients/ethereum/EthereumTokenCustodyContract"

const { TOKEN_RISK_TIER_ISSUER_RISK: IssuerRisk, TOKEN_RISK_TIER_STRICT } =
    SysioContracts.SysioCustTokenRiskTier,
  Admission = SysioContracts.SysioCustAdmission,
  ChainKind = SysioContracts.SysioCustChainKind,
  TokenAddress = getAddress("0x" + "ab".repeat(20)),
  VaultAddress = getAddress("0x" + "cd".repeat(20)),
  TokenInterface = new Interface([
    "function balanceOf(address owner) view returns (uint256)",
    "function allowance(address owner, address spender) view returns (uint256)",
    "function approve(address spender, uint256 amount) returns (bool)"
  ])

/** The custody state of an applied, open issuer-risk pair. */
function custodyState(
  overrides: Partial<EthereumCustodyStateResult> = {}
): EthereumCustodyStateResult {
  return {
    token: TokenAddress,
    tokenCode: BigInt(SlugName.from("USDCETH")),
    chainCode: BigInt(SlugName.from("ETHEREUM")),
    revision: 2n,
    minDeposit: 10n,
    maxDeposit: 100_000n,
    positionCap: 150_000n,
    liability: 100_000n,
    incidentSequence: 0n,
    depositFeeBps: 10n,
    admission: BigInt(Admission.TOKEN_ADMISSION_ENABLED),
    decimals: 6n,
    riskTier: BigInt(IssuerRisk),
    ...overrides
  }
}

/** The depot's read of the same pair. */
function custodyPair(
  overrides: Partial<contracts.sysio.cust.CustodyPair> = {}
): contracts.sysio.cust.CustodyPair {
  return {
    chainCode: "ETHEREUM",
    tokenCode: "USDCETH",
    chainKind: ChainKind.CHAIN_KIND_EVM,
    mint: "ab".repeat(20),
    vault: "cd".repeat(20),
    revision: 2n,
    riskTier: IssuerRisk,
    ...overrides
  } as contracts.sysio.cust.CustodyPair
}

/** A client over contract doubles, with a token answered by the provider; no network or funded keys. */
function fixture() {
  const provider = new JsonRpcProvider("https://example.invalid"),
    wallet = Wallet.createRandom().connect(provider),
    balances = { balance: 60_000n, allowance: 60_000n },
    custody = {
      getAddress: jest.fn(async () => VaultAddress),
      custodyState: jest.fn(async () => custodyState()),
      paused: jest.fn(async () => false),
      syndicate: jest.fn(async () => ({ hash: "deposit" }))
    },
    contract = custody as unknown as EthereumTokenCustodyContract

  jest
    .spyOn(provider, "call")
    .mockImplementation(async ({ data }) =>
      AbiCoder.defaultAbiCoder().encode(
        ["uint256"],
        [
          dataSlice(data, 0, 4) ===
          TokenInterface.getFunction("balanceOf").selector
            ? balances.balance
            : balances.allowance
        ]
      )
    )
  const sendTransaction = jest
      .spyOn(wallet, "sendTransaction")
      .mockResolvedValue({ hash: "approval" } as any),
    deposit = (
      overrides: Partial<EthereumTokenCustodyDepositInput> = {}
    ): EthereumTokenCustodyDepositInput => ({
      pair: custodyPair(),
      acknowledgedRiskTier: IssuerRisk,
      compressedPublicKey: wallet.signingKey.compressedPublicKey,
      amount: 20_000n,
      maxFee: 20n,
      ...overrides
    })

  return {
    balances,
    client: new EthereumTokenCustodyClient(contract, wallet),
    custody,
    deposit,
    readOnly: new EthereumTokenCustodyClient(contract, provider),
    sendTransaction,
    wallet
  }
}

describe("EthereumTokenCustodyClient", () => {
  it("reads the applied policy and the wallet's balances", async () => {
    const { client, wallet } = fixture()

    await expect(client.read(wallet.address)).resolves.toEqual({
      token: TokenAddress,
      balance: 60_000n,
      allowance: 60_000n,
      decimals: 6,
      chainCode: BigInt(SlugName.from("ETHEREUM")),
      tokenCode: BigInt(SlugName.from("USDCETH")),
      revision: 2n,
      riskTier: IssuerRisk,
      admission: Admission.TOKEN_ADMISSION_ENABLED,
      minimumDeposit: 10n,
      maximumDeposit: 100_000n,
      remainingCapacity: 50_000n,
      depositFeeBps: 10n,
      incidentSequence: 0n,
      paused: false
    })
  })

  it("reports no capacity once the liability passes a lowered cap", async () => {
    const { client, custody, wallet } = fixture()
    custody.custodyState.mockResolvedValue(custodyState({ positionCap: 1n }))

    await expect(client.read(wallet.address)).resolves.toMatchObject({
      remainingCapacity: 0n
    })
  })

  it("refuses a custody contract with no token set", async () => {
    const { client, custody, wallet } = fixture()
    custody.custodyState.mockResolvedValue(custodyState({ token: ZeroAddress }))

    await expect(client.read(wallet.address)).rejects.toThrow("no token set")
    await expect(client.approve(1n)).rejects.toThrow("no token set")
  })

  it("approves exactly the reviewed amount for the vault", async () => {
    const { client, readOnly, sendTransaction } = fixture()

    await client.approve(20_000n)
    expect(sendTransaction).toHaveBeenCalledTimes(1)
    const [{ data, to }] = sendTransaction.mock.calls[0]
    expect(to).toBe(TokenAddress)
    expect(data).toBe(
      TokenInterface.encodeFunctionData("approve", [VaultAddress, 20_000n])
    )

    await expect(client.approve(0n)).rejects.toThrow("between 1 and")
    await expect(client.approve(1n << 64n)).rejects.toThrow("between 1 and")
    await expect(readOnly.approve(1n)).rejects.toThrow("connected signer")
    expect(sendTransaction).toHaveBeenCalledTimes(1)
  })

  it("deposits with the pair's revision and the acknowledged tier", async () => {
    const { client, custody, deposit, wallet } = fixture()

    await expect(client.syndicate(deposit())).resolves.toEqual({
      hash: "deposit"
    })
    expect(custody.syndicate).toHaveBeenCalledWith(
      20_000n,
      wallet.signingKey.compressedPublicKey,
      2n,
      IssuerRisk,
      20n
    )
  })

  it("requires a signer", async () => {
    const { custody, deposit, readOnly } = fixture()

    await expect(readOnly.syndicate(deposit())).rejects.toThrow(
      "connected signer"
    )
    expect(custody.syndicate).not.toHaveBeenCalled()
  })

  it.each<
    [string, Partial<EthereumTokenCustodyDepositInput> & Record<string, unknown>]
  >([
    [
      "must acknowledge a STRICT or ISSUER_RISK tier",
      {
        acknowledgedRiskTier: SysioContracts.SysioCustTokenRiskTier
          .TOKEN_RISK_TIER_UNSPECIFIED as any
      }
    ],
    [
      "does not match the ETHEREUM/USDCETH pair",
      { acknowledgedRiskTier: TOKEN_RISK_TIER_STRICT }
    ],
    ["maxFee must be between", { maxFee: -1n }],
    ["maxFee must be between", { maxFee: 1n << 64n }],
    [
      "does not match the signing wallet",
      {
        compressedPublicKey: Wallet.createRandom().signingKey.compressedPublicKey
      }
    ],
    [
      "not an Ethereum pair",
      { pair: custodyPair({ chainKind: ChainKind.CHAIN_KIND_SVM }) }
    ],
    ["must be 20 bytes of hex", { pair: custodyPair({ vault: "" }) }],
    ["must be 20 bytes of hex", { pair: custodyPair({ mint: "ab".repeat(32) }) }],
    [
      "is not the custody contract",
      { pair: custodyPair({ vault: "ef".repeat(20) }) }
    ],
    [
      "does not hold the ETHEREUM/USDCETH pair",
      { pair: custodyPair({ mint: "ef".repeat(20) }) }
    ],
    [
      "does not hold the ETHEREUM/OTHER pair",
      { pair: custodyPair({ tokenCode: "OTHER" }) }
    ],
    [
      "does not hold the OTHER/USDCETH pair",
      { pair: custodyPair({ chainCode: "OTHER" }) }
    ],
    [
      "is not what the custody contract has applied",
      { pair: custodyPair({ revision: 1n }) }
    ],
    ["Deposit must be between", { amount: 9n }],
    ["Deposit must be between", { amount: 100_001n }],
    ["remaining capacity of 50000", { amount: 50_001n, maxFee: 1_000n }],
    ["Deposit fee 20 exceeds the accepted 19", { maxFee: 19n }]
  ])("refuses a deposit that %s", async (message, overrides) => {
    const { client, custody, deposit } = fixture()

    await expect(client.syndicate(deposit(overrides))).rejects.toThrow(message)
    expect(custody.syndicate).not.toHaveBeenCalled()
  })

  it("refuses a deposit the custody contract is closed to", async () => {
    const { client, custody, deposit } = fixture()

    custody.paused.mockResolvedValueOnce(true)
    await expect(client.syndicate(deposit())).rejects.toThrow("is paused")
    custody.custodyState.mockResolvedValueOnce(
      custodyState({ admission: BigInt(Admission.TOKEN_ADMISSION_DRAIN) })
    )
    await expect(client.syndicate(deposit())).rejects.toThrow("are closed")
    custody.custodyState.mockResolvedValueOnce(
      custodyState({ incidentSequence: 7n })
    )
    await expect(client.syndicate(deposit())).rejects.toThrow("incident 7")
    custody.custodyState.mockResolvedValueOnce(
      custodyState({ riskTier: BigInt(TOKEN_RISK_TIER_STRICT) })
    )
    await expect(client.syndicate(deposit())).rejects.toThrow(
      "is not what the custody contract has applied"
    )
    expect(custody.syndicate).not.toHaveBeenCalled()
  })

  it("refuses a deposit the wallet has not funded or approved", async () => {
    const { balances, client, custody, deposit } = fixture()

    balances.balance = 19_999n
    await expect(client.syndicate(deposit())).rejects.toThrow("wallet balance")
    Object.assign(balances, { balance: 60_000n, allowance: 19_999n })
    await expect(client.syndicate(deposit())).rejects.toThrow("Approve")
    expect(custody.syndicate).not.toHaveBeenCalled()
  })
})
