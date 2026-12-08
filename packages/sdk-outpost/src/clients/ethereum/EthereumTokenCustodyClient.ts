import {
  computeAddress,
  Contract,
  getAddress,
  getBytes,
  type BaseContract,
  type ContractTransactionResponse,
  type Provider,
  type Signer
} from "ethers"

import { contracts, slugValue, SysioContracts } from "@wireio/sdk-core"

import Admission = SysioContracts.SysioCustAdmission
import ChainKind = SysioContracts.SysioCustChainKind
import TokenRiskTier = SysioContracts.SysioCustTokenRiskTier

import { assertEthereumSigner } from "./Connection.js"
import type { EthereumContractMap } from "./Types.js"

/** Length of a compressed secp256k1 public key. */
const CompressedPublicKeyLength = 33
/** Denominator of the deposit fee. */
const BasisPointsDenominator = 10_000n
/** Largest amount the contract accepts (`uint64`). */
const MaximumTokenAmount = (1n << 64n) - 1n
/** Labels a pair code in a slug failure message. */
const PairCodeLabel = "Custody pair"
/** A `sysio.cust` Ethereum address cell: 20 bytes the node renders as hex. */
const AddressHexPattern = /^[0-9a-f]{40}$/i
/** The ERC-20 surface a deposit needs. */
const TokenAbi = [
  "function balanceOf(address owner) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)"
]

/** The custody tiers an Ethereum deposit can acknowledge; `UNSPECIFIED` is always refused. */
export type EthereumTokenCustodyRiskTier =
  | TokenRiskTier.TOKEN_RISK_TIER_STRICT
  | TokenRiskTier.TOKEN_RISK_TIER_ISSUER_RISK

/** The pair cells that carry an Ethereum address. */
enum PairAddressField {
  mint = "mint",
  vault = "vault"
}

/** The custodied token's ERC-20 binding. */
interface CustodyTokenContract extends BaseContract {
  balanceOf(owner: string): Promise<bigint>
  allowance(owner: string, spender: string): Promise<bigint>
  approve(spender: string, amount: bigint): Promise<ContractTransactionResponse>
}

/** One wallet's balances and the custody contract's applied policy, in token units. */
export interface EthereumTokenCustodyState {
  /** The custodied ERC-20 token. */
  token: string
  /** The wallet's token balance. */
  balance: bigint
  /** Allowance the wallet has granted the custody contract. */
  allowance: bigint
  /** Token decimals. */
  decimals: number
  /** The depot's packed code for this chain. */
  chainCode: bigint
  /** The depot's packed code for the token. */
  tokenCode: bigint
  /** Applied config revision; zero until the first is applied. */
  revision: bigint
  /** Risk tier pinned by the first applied config. */
  riskTier: TokenRiskTier
  /** Applied admission mode. */
  admission: Admission
  /** Smallest accepted deposit. */
  minimumDeposit: bigint
  /** Largest accepted deposit. */
  maximumDeposit: bigint
  /** Amount the position cap still admits. */
  remainingCapacity: bigint
  /** Deposit fee in basis points of the gross amount. */
  depositFeeBps: bigint
  /** Event sequence of the open incident; zero when none is open. */
  incidentSequence: bigint
  /** The outpost's panic role has paused deposits and payouts. */
  paused: boolean
}

/** One deposit against a pair read from `sysio.cust`. */
export interface EthereumTokenCustodyDepositInput {
  /** The depot's current read of the pair: token, vault, revision and pinned tier. */
  pair: contracts.sysio.cust.CustodyPair
  /** The tier the depositor acknowledges; it must equal `pair.riskTier`. */
  acknowledgedRiskTier: EthereumTokenCustodyRiskTier
  /** The signing wallet's 33-byte compressed public key, as hex. */
  compressedPublicKey: string
  /** Gross token amount in base units. */
  amount: bigint
  /** Largest deposit fee, in base units, the depositor accepts. */
  maxFee: bigint
}

/** Asserts a depositor acknowledged a real tier, and the one the pair has. */
function assertAcknowledgedTier(
  pair: contracts.sysio.cust.CustodyPair,
  tier: TokenRiskTier
): void {
  if (
    tier !== TokenRiskTier.TOKEN_RISK_TIER_STRICT &&
    tier !== TokenRiskTier.TOKEN_RISK_TIER_ISSUER_RISK
  ) {
    throw new Error(
      `A deposit must acknowledge a STRICT or ISSUER_RISK tier, not ${TokenRiskTier[tier] ?? tier}`
    )
  }
  if (tier !== pair.riskTier) {
    throw new Error(
      `Acknowledged tier ${TokenRiskTier[tier]} does not match the ${pair.chainCode}/${pair.tokenCode} pair's ${TokenRiskTier[pair.riskTier] ?? pair.riskTier}`
    )
  }
}

/** Decodes a pair's hex `mint` or `vault` cell into its Ethereum address. */
function assertPairAddress(
  pair: contracts.sysio.cust.CustodyPair,
  field: PairAddressField
): string {
  const value = pair[field]
  if (!AddressHexPattern.test(value)) {
    throw new Error(
      `The ${pair.chainCode}/${pair.tokenCode} pair's ${field} must be 20 bytes of hex, got "${value}"`
    )
  }
  return getAddress(`0x${value}`)
}

/** Deposits of the plain token the Ethereum outpost holds in custody. */
export class EthereumTokenCustodyClient {
  /** Creates a client over the custody contract of a verified deployment. */
  constructor(
    /** Verified custody contract. */
    readonly custody: EthereumContractMap["TokenCustody"],
    private readonly connection: Provider | Signer
  ) {}

  /** Binds the custodied token; refuses a custody contract with none set. */
  private assertTokenContract(address: string): CustodyTokenContract {
    if (BigInt(address) === 0n) {
      throw new Error("The custody contract has no token set")
    }
    return new Contract(
      address,
      TokenAbi,
      this.connection
    ) as BaseContract as CustodyTokenContract
  }

  /** Reads the custody contract's applied policy and one wallet's balances. */
  async read(owner: string): Promise<EthereumTokenCustodyState> {
    const [state, paused, vault] = await Promise.all([
        this.custody.custodyState(),
        this.custody.paused(),
        this.custody.getAddress()
      ]),
      { liability, positionCap } = state,
      token = this.assertTokenContract(state.token),
      [balance, allowance] = await Promise.all([
        token.balanceOf(owner),
        token.allowance(owner, vault)
      ])

    return {
      token: getAddress(state.token),
      balance,
      allowance,
      decimals: Number(state.decimals),
      chainCode: state.chainCode,
      tokenCode: state.tokenCode,
      revision: state.revision,
      riskTier: Number(state.riskTier),
      admission: Number(state.admission),
      minimumDeposit: state.minDeposit,
      maximumDeposit: state.maxDeposit,
      remainingCapacity: positionCap > liability ? positionCap - liability : 0n,
      depositFeeBps: state.depositFeeBps,
      incidentSequence: state.incidentSequence,
      paused
    }
  }

  /** Approves exactly the reviewed amount; never an unlimited allowance. */
  async approve(amount: bigint): Promise<ContractTransactionResponse> {
    assertEthereumSigner(this.connection, "Custody approval")
    if (amount <= 0n || amount > MaximumTokenAmount) {
      throw new Error(
        `Custody amount must be between 1 and ${MaximumTokenAmount}, got ${amount}`
      )
    }
    const [{ token }, vault] = await Promise.all([
      this.custody.custodyState(),
      this.custody.getAddress()
    ])
    return this.assertTokenContract(token).approve(vault, amount)
  }

  /**
   * Submits one deposit. Refuses a tier other than the pair's pinned one, a pair
   * that is not the one this contract holds, and an amount or fee the contract
   * would refuse, before the wallet is asked to sign. Callers save the hash
   * before waiting for confirmation.
   */
  async syndicate(
    input: EthereumTokenCustodyDepositInput
  ): Promise<ContractTransactionResponse> {
    const { pair, acknowledgedRiskTier, compressedPublicKey, amount, maxFee } =
        input,
      signer = assertEthereumSigner(this.connection, "Custody deposit")

    assertAcknowledgedTier(pair, acknowledgedRiskTier)
    if (maxFee < 0n || maxFee > MaximumTokenAmount) {
      throw new Error(
        `maxFee must be between 0 and ${MaximumTokenAmount}, got ${maxFee}`
      )
    }

    const owner = await signer.getAddress()
    if (
      getBytes(compressedPublicKey).length !== CompressedPublicKeyLength ||
      computeAddress(compressedPublicKey) !== getAddress(owner)
    ) {
      throw new Error("Custody public key does not match the signing wallet")
    }

    const state = await this.read(owner)
    await this.assertPairHeld(pair, state)

    if (state.paused) throw new Error("Token custody is paused")
    if (state.admission !== Admission.TOKEN_ADMISSION_ENABLED) {
      throw new Error("Token custody deposits are closed")
    }
    if (state.incidentSequence !== 0n) {
      throw new Error(`Token custody incident ${state.incidentSequence} is open`)
    }
    if (amount < state.minimumDeposit || amount > state.maximumDeposit) {
      throw new Error(
        `Deposit must be between ${state.minimumDeposit} and ${state.maximumDeposit}, got ${amount}`
      )
    }
    if (amount > state.remainingCapacity) {
      throw new Error(
        `Deposit exceeds the pair's remaining capacity of ${state.remainingCapacity}`
      )
    }
    const fee = (amount * state.depositFeeBps) / BasisPointsDenominator
    if (fee > maxFee) {
      throw new Error(`Deposit fee ${fee} exceeds the accepted ${maxFee}`)
    }
    if (amount > state.balance) {
      throw new Error("Deposit exceeds the wallet balance")
    }
    if (amount > state.allowance) {
      throw new Error("Approve the reviewed token amount before depositing")
    }

    return this.custody.syndicate(
      amount,
      compressedPublicKey,
      pair.revision,
      acknowledgedRiskTier,
      maxFee
    )
  }

  /** Asserts the depot's pair is the one this contract holds, at the same revision and tier. */
  private async assertPairHeld(
    pair: contracts.sysio.cust.CustodyPair,
    state: EthereumTokenCustodyState
  ): Promise<void> {
    const label = `${pair.chainCode}/${pair.tokenCode}`
    if (pair.chainKind !== ChainKind.CHAIN_KIND_EVM) {
      throw new Error(`The ${label} pair is not an Ethereum pair`)
    }

    const vault = await this.custody.getAddress(),
      pinnedVault = assertPairAddress(pair, PairAddressField.vault),
      mint = assertPairAddress(pair, PairAddressField.mint)
    if (pinnedVault !== getAddress(vault)) {
      throw new Error(
        `The ${label} pair's vault ${pinnedVault} is not the custody contract ${vault}`
      )
    }
    if (
      mint !== state.token ||
      BigInt(slugValue(pair.chainCode, PairCodeLabel)) !== state.chainCode ||
      BigInt(slugValue(pair.tokenCode, PairCodeLabel)) !== state.tokenCode
    ) {
      throw new Error(`The custody contract does not hold the ${label} pair`)
    }
    if (pair.revision !== state.revision || pair.riskTier !== state.riskTier) {
      throw new Error(
        `The ${label} pair at revision ${pair.revision} is not what the custody contract has applied: revision ${state.revision}`
      )
    }
  }
}
