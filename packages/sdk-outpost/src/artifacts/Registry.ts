import {
  BAR__factory,
  WithdrawalQueue__factory,
  DepositManager__factory,
  LiqEthToken__factory,
  SyndicationPool__factory,
  EthereumOutpostArtifactManifest,
  OPPInbound__factory,
  OPP__factory
} from "@wireio/outpost-ethereum-artifacts"
import * as EthereumV050Preview1 from "@wireio/outpost-ethereum-artifacts-v0-5-0-preview-1"
import * as EthereumV060Preview2 from "@wireio/outpost-ethereum-artifacts-v0-6-0-preview-2"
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
  SolanaOutpostArtifactManifest as SolanaV050Preview1ArtifactManifest,
  liqsolCoreIdl as solanaV050Preview1LiqsolCoreIdl
} from "@wireio/outpost-solana-artifacts-v0-5-0-preview-1"
import * as SolanaV060Preview3 from "@wireio/outpost-solana-artifacts-v0-6-0-preview-3"
import { match } from "ts-pattern"

import {
  EthereumContractName,
  EthereumSwapEndpoint,
  NativePoolName,
  OutpostChainFamily,
  SolanaProgramName,
  type OutpostDeploymentProfile
} from "../deployments/index.js"

type EthereumProducerBindings =
  | typeof import("@wireio/outpost-ethereum-artifacts")
  | typeof EthereumV043
  | typeof EthereumV050Preview1
  | typeof EthereumV060Preview2

/** Generated ethers factories keyed by the contract name in a verified profile. */
export type EthereumOutpostArtifactFactories = {
  readonly [Name in EthereumContractName]: EthereumProducerBindings[`${Name}__factory`]
}

/** Generated Anchor IDLs keyed by deployment identity. */
export interface SolanaOutpostArtifactIdls {
  readonly [SolanaProgramName.liqsolCore]:
    | typeof liqsolCoreIdl
    | typeof solanaV042LiqsolCoreIdl
    | typeof solanaV050Preview1LiqsolCoreIdl
    | typeof SolanaV060Preview3.liqsolCoreIdl
}

/** Ethereum producer bindings and manifest owned by one artifact release. */
export interface EthereumOutpostArtifactSuite {
  /** Whether this manager caps the protocol fee at outstanding token shares. */
  readonly capDepositFeeAtTotalShares: boolean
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
    | typeof SolanaV050Preview1ArtifactManifest
    | typeof SolanaV060Preview3.SolanaOutpostArtifactManifest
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

/** Current producer package pair compiled into this SDK branch. */
export const CurrentOutpostArtifactSuite = {
  ethereum: {
    capDepositFeeAtTotalShares: true,
    manifest: EthereumOutpostArtifactManifest,
    factories: {
      [EthereumContractName.WithdrawalQueue]: WithdrawalQueue__factory,
      [EthereumContractName.BAR]: BAR__factory,
      [EthereumContractName.DepositManager]: DepositManager__factory,
      [EthereumContractName.LiqEthToken]: LiqEthToken__factory,
      [EthereumContractName.SyndicationPool]: SyndicationPool__factory,
      [EthereumContractName.OPP]: OPP__factory,
      [EthereumContractName.OPPInbound]: OPPInbound__factory
    }
  },
  solana: {
    manifest: SolanaOutpostArtifactManifest,
    idls: {
      [SolanaProgramName.liqsolCore]: liqsolCoreIdl
    }
  }
} satisfies OutpostArtifactSuite

/** Paired bindings for the first release with both outpost pool clients. */
export const NativePoolArtifactSuite = {
  ethereum: {
    capDepositFeeAtTotalShares: true,
    manifest: EthereumV060Preview2.EthereumOutpostArtifactManifest,
    factories: {
      [EthereumContractName.WithdrawalQueue]:
        EthereumV060Preview2.WithdrawalQueue__factory,
      [EthereumContractName.BAR]: EthereumV060Preview2.BAR__factory,
      [EthereumContractName.DepositManager]:
        EthereumV060Preview2.DepositManager__factory,
      [EthereumContractName.LiqEthToken]:
        EthereumV060Preview2.LiqEthToken__factory,
      [EthereumContractName.SyndicationPool]:
        EthereumV060Preview2.SyndicationPool__factory,
      [EthereumContractName.OPP]: EthereumV060Preview2.OPP__factory,
      [EthereumContractName.OPPInbound]:
        EthereumV060Preview2.OPPInbound__factory
    }
  },
  solana: {
    manifest: SolanaV060Preview3.SolanaOutpostArtifactManifest,
    idls: { [SolanaProgramName.liqsolCore]: SolanaV060Preview3.liqsolCoreIdl }
  }
} satisfies OutpostArtifactSuite

/**
 * Temporary deployment compatibility: remove retained suites and package aliases
 * as soon as all supported deployments converge on the approved RC artifacts.
 * Select by verified artifact identity, never by environment labels.
 */
export const RegisteredArtifactSuites: readonly OutpostArtifactSuite[] = [
  CurrentOutpostArtifactSuite,
  NativePoolArtifactSuite,
  {
    ethereum: {
      capDepositFeeAtTotalShares: false,
      manifest: EthereumV050Preview1.EthereumOutpostArtifactManifest,
      factories: {
        [EthereumContractName.WithdrawalQueue]:
          EthereumV050Preview1.WithdrawalQueue__factory,
        [EthereumContractName.BAR]: EthereumV050Preview1.BAR__factory,
        [EthereumContractName.DepositManager]:
          EthereumV050Preview1.DepositManager__factory,
        [EthereumContractName.LiqEthToken]:
          EthereumV050Preview1.LiqEthToken__factory,
        [EthereumContractName.SyndicationPool]:
          EthereumV050Preview1.SyndicationPool__factory,
        [EthereumContractName.OPP]: EthereumV050Preview1.OPP__factory,
        [EthereumContractName.OPPInbound]:
          EthereumV050Preview1.OPPInbound__factory
      }
    },
    solana: {
      manifest: SolanaV050Preview1ArtifactManifest,
      idls: {
        [SolanaProgramName.liqsolCore]: solanaV050Preview1LiqsolCoreIdl
      }
    }
  },
  {
    ethereum: {
      capDepositFeeAtTotalShares: false,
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

/** Producer-only identities absent from the retained deployments. */
export const NativeEthereumContracts = [
  NativePoolName.LiqETHSplitParityPool,
  ...Object.values(EthereumSwapEndpoint)
] as const

/** Contract identities checked against both the producer ABI and the deployed runtime. */
export const EthereumContracts = [
  ...Object.values(EthereumContractName),
  ...NativeEthereumContracts
] as const

/** Distinguish the optional native contracts from bindings shared by every suite. */
export function isNativeEthereumContract(
  name: `${keyof OutpostDeploymentProfile["ethereum"]["contracts"]}`
): name is `${(typeof NativeEthereumContracts)[number]}` {
  return NativeEthereumContracts.some(entry => entry === name)
}

/** Return Ethereum interface mismatches for one artifact suite. */
function ethereumInterfaceMismatches(
  profile: OutpostDeploymentProfile,
  suite: OutpostArtifactSuite
): OutpostArtifactInterfaceMismatch[] {
  return EthereumContracts.flatMap(name => {
    const deployment = profile.ethereum.contracts[name]
    if (deployment == null) return []
    const expected = isNativeEthereumContract(name)
      ? suite === NativePoolArtifactSuite
        ? NativePoolArtifactSuite.ethereum.manifest.contracts[name].abiSha256
        : "a pool-capable suite"
      : suite.ethereum.manifest.contracts[name].abiSha256
    return deployment.abiSha256 === expected
      ? []
      : [
          {
            label: `Ethereum ${name} ABI`,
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
  const pool = profile.solana.programs[NativePoolName.liqSwap],
    expectedPool = NativePoolArtifactSuite.solana.manifest.quoteHelper.idlSha256
  if (
    pool &&
    (suite !== NativePoolArtifactSuite || pool.idlSha256 !== expectedPool)
  ) {
    return [
      {
        label: `Solana ${NativePoolName.liqSwap} IDL`,
        actual: pool.idlSha256,
        expected:
          suite === NativePoolArtifactSuite
            ? expectedPool
            : "a pool-capable suite"
      }
    ]
  }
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
    return RegisteredArtifactSuites.filter(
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
