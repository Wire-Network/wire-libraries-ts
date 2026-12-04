import type { Program } from "@coral-xyz/anchor"
import {
  BAR__factory,
  IERC1155__factory,
  OPP__factory,
  OPPInbound__factory
} from "@wireio/outpost-ethereum-artifacts"
import {
  liqsolCoreIdl,
  type LiqsolCore
} from "@wireio/outpost-solana-artifacts"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"

import {
  EthereumContractName,
  OutpostArtifactManifests,
  OutpostChainFamily,
  SolanaProgramName,
  assertOutpostArtifactCompatibility
} from "@wireio/sdk-outpost"

import { createOutpostDeploymentProfileFixture } from "../Fixtures.js"

const PackageRequire = createRequire(__filename)

/** Return the SHA-256 digest for one installed producer-package file. */
function installedPackageFileSha256(
  packageName: string,
  packagePath: string
): string {
  return createHash("sha256")
    .update(
      readFileSync(PackageRequire.resolve(`${packageName}/${packagePath}`))
    )
    .digest("hex")
}

describe("source-owned outpost artifacts", () => {
  it("records exact producer package identity", () => {
    expect(OutpostArtifactManifests.ethereum.package.name).toBe(
      "@wireio/outpost-ethereum-artifacts"
    )
    expect(OutpostArtifactManifests.solana.package.name).toBe(
      "@wireio/outpost-solana-artifacts"
    )
    expect(OutpostArtifactManifests.ethereum.package.version).toBe(
      "0.5.0-preview.2"
    )
    expect(OutpostArtifactManifests.solana.package.version).toBe(
      "0.5.0-preview.2"
    )
    expect(OutpostArtifactManifests.ethereum.source.revision).toBe(
      "86333eb55276d287c2d8dde46e50a2181b0ccbec"
    )
    expect(OutpostArtifactManifests.solana.source.revision).toBe(
      "9f9bcdb11c84f8af44e7938b56dc180342c4b899"
    )
    expect(OutpostArtifactManifests.solana.source.wireSysioRevision).toBe(
      "e8c1431359c33f1c63e085f38f39f903d531b077"
    )
    expect(OutpostArtifactManifests.ethereum.source.clusterArchiveSha256).toBe(
      "bdd0e62aea5da626ca3a75b13838fb60f21ee2dca358eccb9c24556fc2eba549"
    )
    expect(OutpostArtifactManifests.solana.source.handoffArchiveSha256).toBe(
      "5ff1612c91234788150d4d1df19c42cee936614e640b0ec9280aa9b5aed58195"
    )
  })

  it("ships checksum-valid Ethereum runtimes and Solana program inputs", () => {
    Object.values(OutpostArtifactManifests.ethereum.contracts).forEach(
      artifact => {
        expect(
          installedPackageFileSha256(
            OutpostArtifactManifests.ethereum.package.name,
            artifact.runtimeBytecodePath
          )
        ).toBe(artifact.runtimeBytecodeSha256)
      }
    )

    const solanaProgram =
      OutpostArtifactManifests.solana.programs[SolanaProgramName.liqsolCore]
    expect(
      installedPackageFileSha256(
        OutpostArtifactManifests.solana.package.name,
        solanaProgram.idlPath
      )
    ).toBe(solanaProgram.idlSha256)
    expect(
      installedPackageFileSha256(
        OutpostArtifactManifests.solana.package.name,
        solanaProgram.programBinaryPath
      )
    ).toBe(solanaProgram.programBinarySha256)
  })

  it.each(Object.values(OutpostChainFamily))(
    "accepts a runtime deployment aligned with %s artifacts",
    family => {
      expect(() =>
        assertOutpostArtifactCompatibility(
          createOutpostDeploymentProfileFixture(),
          family
        )
      ).not.toThrow()
    }
  )

  it("rejects a runtime deployment with an incompatible Ethereum ABI", () => {
    const profile = createOutpostDeploymentProfileFixture()
    profile.ethereum.contracts[EthereumContractName.OPPInbound].abiSha256 =
      "f".repeat(64)

    expect(() =>
      assertOutpostArtifactCompatibility(profile, OutpostChainFamily.ethereum)
    ).toThrow("Ethereum OPPInbound ABI interface mismatch")
  })

  it("rejects a runtime deployment with an incompatible Solana IDL", () => {
    const profile = createOutpostDeploymentProfileFixture()
    profile.solana.programs[SolanaProgramName.liqsolCore].idlSha256 =
      "f".repeat(64)

    expect(() =>
      assertOutpostArtifactCompatibility(profile, OutpostChainFamily.solana)
    ).toThrow("Solana liqsolCore IDL interface mismatch")
  })

  it("generates active transport and node-owner surfaces", () => {
    const accountNames: Array<keyof Program<LiqsolCore>["account"]> = [
      "outpostConfig",
      "operatorRegistry"
    ]
    expect(OPP__factory.abi.length).toBeGreaterThan(0)
    expect(
      OPP__factory.createInterface().getFunction("addAttestation")
    ).toBeDefined()
    expect(
      OPPInbound__factory.createInterface().getFunction("epochIn")
    ).toBeDefined()
    expect(
      BAR__factory.createInterface().getFunction("wireNodesContract")
    ).toBeDefined()
    expect(
      BAR__factory.createInterface().getFunction("commitNode")
    ).toBeDefined()
    expect(
      IERC1155__factory.createInterface().getFunction("balanceOf")
    ).toBeDefined()
    expect(
      IERC1155__factory.createInterface().getFunction("setApprovalForAll")
    ).toBeDefined()
    expect(
      liqsolCoreIdl.instructions.map(instruction => instruction.name)
    ).toEqual(
      expect.arrayContaining([
        "epochIn",
        "dispatchAttestations",
        "synd",
        "desynd"
      ])
    )
    expect(accountNames).toEqual(["outpostConfig", "operatorRegistry"])
  })
})
