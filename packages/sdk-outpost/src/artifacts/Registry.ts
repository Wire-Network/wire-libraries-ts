import * as EthereumCurrent from "@wireio/outpost-ethereum-artifacts"
import * as EthereumV046 from "@wireio/outpost-ethereum-artifacts-v0-4-6"
import * as EthereumV043 from "@wireio/outpost-ethereum-artifacts-v0-4-3"
import {
  SolanaOutpostArtifactManifest,
  liqsolCoreIdl
} from "@wireio/outpost-solana-artifacts"
import {
  SolanaOutpostArtifactManifest as SolanaV042ArtifactManifest,
  liqsolCoreIdl as solanaV042LiqsolCoreIdl
} from "@wireio/outpost-solana-artifacts-v0-4-2"
import {
  SolanaOutpostArtifactManifest as SolanaV047ArtifactManifest,
  liqsolCoreIdl as solanaV047LiqsolCoreIdl
} from "@wireio/outpost-solana-artifacts-v0-4-7"
import type { ContractRunner } from "ethers"
import { match } from "ts-pattern"

import type { EthereumTokenCustodyContract } from "../clients/ethereum/EthereumTokenCustodyContract.js"
import {
  EthereumContractName,
  OutpostChainFamily,
  SolanaProgramName,
  type OutpostDeploymentProfile
} from "../deployments/index.js"

type EthereumProducerBindings =
  | typeof EthereumCurrent
  | typeof EthereumV043
  | typeof EthereumV046

/** Contracts that every registered producer package publishes. */
type EthereumCommonContractName = Exclude<
  EthereumContractName,
  EthereumContractName.TokenCustody
>

/** A producer package's `TokenCustody` ethers factory. */
export interface EthereumTokenCustodyFactory {
  /** Binds the contract at one address. */
  connect(
    address: string,
    runner?: ContractRunner
  ): EthereumTokenCustodyContract
}

/** The bindings a producer package adds once it publishes `TokenCustody`. */
interface EthereumTokenCustodyBindings {
  readonly TokenCustody__factory?: EthereumTokenCustodyFactory
}

/** Factories for the contracts every producer package publishes. */
type EthereumCommonArtifactFactories = {
  readonly [Name in EthereumCommonContractName]: EthereumProducerBindings[`${Name}__factory`]
}

/** Generated ethers factories keyed by the contract name in a verified profile. */
export interface EthereumOutpostArtifactFactories
  extends EthereumCommonArtifactFactories {
  /** Absent from a package that predates `TokenCustody`. */
  readonly [EthereumContractName.TokenCustody]?: EthereumTokenCustodyFactory
}

/** One contract's entry in a producer manifest. */
export type EthereumContractArtifact =
  EthereumProducerBindings["EthereumOutpostArtifactManifest"]["contracts"][EthereumCommonContractName]

/** Generated Anchor IDLs keyed by deployment identity. */
export interface SolanaOutpostArtifactIdls {
  readonly [SolanaProgramName.liqsolCore]:
    | typeof liqsolCoreIdl
    | typeof solanaV042LiqsolCoreIdl
    | typeof solanaV047LiqsolCoreIdl
}

/** Ethereum producer bindings and manifest owned by one artifact release. */
export interface EthereumOutpostArtifactSuite {
  /** Exact producer manifest used for compatibility verification. */
  readonly manifest: EthereumProducerBindings["EthereumOutpostArtifactManifest"]
  /** Generated ethers v6 factories keyed by deployment identity. */
  readonly factories: EthereumOutpostArtifactFactories
}

/** Solana producer bindings and manifest owned by one artifact release. */
export interface SolanaOutpostArtifactSuite {
  /** Exact producer manifest used for compatibility verification. */
  readonly manifest:
    | typeof SolanaOutpostArtifactManifest
    | typeof SolanaV042ArtifactManifest
    | typeof SolanaV047ArtifactManifest
  /** Generated Anchor IDLs keyed by deployment identity. */
  readonly idls: SolanaOutpostArtifactIdls
}

/** Paired producer bindings accepted by one SDK Outpost release. */
export interface OutpostArtifactSuite {
  /** Ethereum half of the release suite. */
  readonly ethereum: EthereumOutpostArtifactSuite
  /** Solana half of the release suite. */
  readonly solana: SolanaOutpostArtifactSuite
}

/** One deployment-interface mismatch against a registered artifact suite. */
export interface OutpostArtifactInterfaceMismatch {
  /** Human-readable interface identity. */
  readonly label: string
  /** Digest recorded by the deployment profile. */
  readonly actual: string
  /** Digest published by the producer artifact package. */
  readonly expected: string
}

/** Stands for the digest of a contract the producer package does not publish. */
const UnpublishedInterface = "no published interface"

/** The current package, whose `TokenCustody` binding is present once published. */
const EthereumCurrentBindings: typeof EthereumCurrent &
  EthereumTokenCustodyBindings = EthereumCurrent

/** Current producer package pair compiled into this SDK branch. */
export const CurrentOutpostArtifactSuite = {
  ethereum: {
    manifest: EthereumCurrent.EthereumOutpostArtifactManifest,
    factories: {
      [EthereumContractName.WithdrawalQueue]:
        EthereumCurrent.WithdrawalQueue__factory,
      [EthereumContractName.BAR]: EthereumCurrent.BAR__factory,
      [EthereumContractName.DepositManager]:
        EthereumCurrent.DepositManager__factory,
      [EthereumContractName.LiqEthToken]: EthereumCurrent.LiqEthToken__factory,
      [EthereumContractName.SyndicationPool]:
        EthereumCurrent.SyndicationPool__factory,
      [EthereumContractName.TokenCustody]:
        EthereumCurrentBindings.TokenCustody__factory,
      [EthereumContractName.OPP]: EthereumCurrent.OPP__factory,
      [EthereumContractName.OPPInbound]: EthereumCurrent.OPPInbound__factory
    }
  },
  solana: {
    manifest: SolanaOutpostArtifactManifest,
    idls: {
      [SolanaProgramName.liqsolCore]: liqsolCoreIdl
    }
  }
} satisfies OutpostArtifactSuite

/**
 * Temporary deployment compatibility: remove retained suites and package aliases
 * as soon as all supported deployments converge on the approved RC artifacts.
 * Select by verified artifact identity, never by environment labels.
 */
const RegisteredOutpostArtifactSuites: readonly OutpostArtifactSuite[] = [
  CurrentOutpostArtifactSuite,
  {
    ethereum: {
      manifest: EthereumV046.EthereumOutpostArtifactManifest,
      factories: {
        [EthereumContractName.WithdrawalQueue]:
          EthereumV046.WithdrawalQueue__factory,
        [EthereumContractName.BAR]: EthereumV046.BAR__factory,
        [EthereumContractName.DepositManager]:
          EthereumV046.DepositManager__factory,
        [EthereumContractName.LiqEthToken]: EthereumV046.LiqEthToken__factory,
        [EthereumContractName.SyndicationPool]:
          EthereumV046.SyndicationPool__factory,
        [EthereumContractName.OPP]: EthereumV046.OPP__factory,
        [EthereumContractName.OPPInbound]: EthereumV046.OPPInbound__factory
      }
    },
    solana: {
      manifest: SolanaV047ArtifactManifest,
      idls: { [SolanaProgramName.liqsolCore]: solanaV047LiqsolCoreIdl }
    }
  },
  {
    ethereum: {
      manifest: EthereumV043.EthereumOutpostArtifactManifest,
      factories: {
        [EthereumContractName.WithdrawalQueue]:
          EthereumV043.WithdrawalQueue__factory,
        [EthereumContractName.BAR]: EthereumV043.BAR__factory,
        [EthereumContractName.DepositManager]:
          EthereumV043.DepositManager__factory,
        [EthereumContractName.LiqEthToken]: EthereumV043.LiqEthToken__factory,
        [EthereumContractName.SyndicationPool]:
          EthereumV043.SyndicationPool__factory,
        [EthereumContractName.OPP]: EthereumV043.OPP__factory,
        [EthereumContractName.OPPInbound]: EthereumV043.OPPInbound__factory
      }
    },
    solana: {
      manifest: SolanaV042ArtifactManifest,
      idls: { [SolanaProgramName.liqsolCore]: solanaV042LiqsolCoreIdl }
    }
  }
]

/** Return one contract's manifest entry, absent when the suite predates the contract. */
export function ethereumContractArtifact(
  manifest: EthereumOutpostArtifactSuite["manifest"],
  contractName: EthereumContractName
): EthereumContractArtifact {
  const contracts: Partial<
    Record<EthereumContractName, EthereumContractArtifact>
  > = manifest.contracts
  return contracts[contractName]
}

/** Return Ethereum interface mismatches for one artifact suite. */
function ethereumInterfaceMismatches(
  profile: OutpostDeploymentProfile,
  suite: OutpostArtifactSuite
): OutpostArtifactInterfaceMismatch[] {
  return Object.values(EthereumContractName).flatMap(contractName => {
    const deployment = profile.ethereum.contracts[contractName]
    if (deployment == null) return []
    const artifact = ethereumContractArtifact(
        suite.ethereum.manifest,
        contractName
      ),
      expected = artifact == null ? UnpublishedInterface : artifact.abiSha256
    return deployment.abiSha256 === expected
      ? []
      : [
          {
            label: `Ethereum ${contractName} ABI`,
            actual: deployment.abiSha256,
            expected
          }
        ]
  })
}

/** Return Solana interface mismatches for one artifact suite. */
function solanaInterfaceMismatches(
  profile: OutpostDeploymentProfile,
  suite: OutpostArtifactSuite
): OutpostArtifactInterfaceMismatch[] {
  return Object.values(SolanaProgramName).flatMap(programName => {
    const actual = profile.solana.programs[programName].idlSha256,
      expected = suite.solana.manifest.programs[programName].idlSha256
    return actual === expected
      ? []
      : [
          {
            label: `Solana ${programName} IDL`,
            actual,
            expected
          }
        ]
  })
}

/** Return all profile interface mismatches for one family and suite. */
export function outpostArtifactInterfaceMismatches(
  profile: OutpostDeploymentProfile,
  family: OutpostChainFamily,
  suite: OutpostArtifactSuite
): OutpostArtifactInterfaceMismatch[] {
  return match(family)
    .with(OutpostChainFamily.ethereum, () =>
      ethereumInterfaceMismatches(profile, suite)
    )
    .with(OutpostChainFamily.solana, () =>
      solanaInterfaceMismatches(profile, suite)
    )
    .exhaustive()
}

/** Internal registry for producer package suites compiled into this SDK. */
export namespace OutpostArtifactRegistry {
  /** Return suites whose paired generated interfaces match one profile. */
  export function candidates(
    profile: OutpostDeploymentProfile
  ): readonly OutpostArtifactSuite[] {
    return RegisteredOutpostArtifactSuites.filter(
      suite =>
        outpostArtifactInterfaceMismatches(
          profile,
          OutpostChainFamily.ethereum,
          suite
        ).length === 0 &&
        outpostArtifactInterfaceMismatches(
          profile,
          OutpostChainFamily.solana,
          suite
        ).length === 0
    )
  }
}
