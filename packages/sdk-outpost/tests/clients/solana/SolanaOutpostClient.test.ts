import { PublicKey } from "@solana/web3.js"
import { sha256 } from "ethers"
import {
  liqsolCoreIdl as sandboxIdl,
  SolanaOutpostArtifactManifest
} from "@wireio/outpost-solana-artifacts-v0-5-0-preview-1"
import { EthereumOutpostArtifactManifest } from "@wireio/outpost-ethereum-artifacts-v0-5-0-preview-1"
import {
  liqsolCoreIdl as currentIdl,
  SolanaOutpostArtifactManifest as CurrentSolanaManifest
} from "@wireio/outpost-solana-artifacts"
import { EthereumOutpostArtifactManifest as CurrentEthereumManifest } from "@wireio/outpost-ethereum-artifacts"
import {
  liqsolCoreIdl as testnetIdl,
  SolanaOutpostArtifactManifest as TestnetSolanaManifest
} from "@wireio/outpost-solana-artifacts-v0-4-2"
import { EthereumOutpostArtifactManifest as TestnetEthereumManifest } from "@wireio/outpost-ethereum-artifacts-v0-4-3"
import { createRequire } from "node:module"
import { readFileSync } from "node:fs"

import {
  OutpostChainFamily,
  OutpostClient,
  OutpostDeploymentVerifier,
  SolanaProgramName,
  SolanaUpgradeableLoaderProgramId,
  type SolanaOutpostClient,
  type SolanaOutpostClientOptions
} from "@wireio/sdk-outpost"
import {
  createOutpostDeploymentProfileFixture,
  createEthereumProviderFixture,
  createSolanaProgramAccountData,
  createSolanaProgramDataAccountData,
  createSolanaProviderFixture
} from "../../Fixtures.js"

const WrongProgramDataAddress = "SysvarRent111111111111111111111111111111111"
const SolanaProgramDataMetadataByteLength = 45

/** Create the Solana client through the package's only public facade. */
function createSolanaClient(
  options: SolanaOutpostClientOptions
): Promise<SolanaOutpostClient> {
  return OutpostClient.create({
    family: OutpostChainFamily.solana,
    options
  })
}

describe("SolanaOutpostClient", () => {
  it.each([
    {
      name: "Devnet",
      ethereumManifest: CurrentEthereumManifest,
      ethereumPackage: "@wireio/outpost-ethereum-artifacts",
      solanaManifest: CurrentSolanaManifest,
      solanaPackage: "@wireio/outpost-solana-artifacts",
      idl: currentIdl
    },
    {
      name: "Sandbox",
      ethereumManifest: EthereumOutpostArtifactManifest,
      ethereumPackage: "@wireio/outpost-ethereum-artifacts-v0-5-0-preview-1",
      solanaManifest: SolanaOutpostArtifactManifest,
      solanaPackage: "@wireio/outpost-solana-artifacts-v0-5-0-preview-1",
      idl: sandboxIdl
    },
    {
      name: "Testnet",
      ethereumManifest: TestnetEthereumManifest,
      ethereumPackage: "@wireio/outpost-ethereum-artifacts-v0-4-3",
      solanaManifest: TestnetSolanaManifest,
      solanaPackage: "@wireio/outpost-solana-artifacts-v0-4-2",
      idl: testnetIdl
    }
  ])(
    "verifies the $name pair and decodes its 200-epoch history",
    async ({
      ethereumManifest,
      ethereumPackage,
      solanaManifest,
      solanaPackage,
      idl
    }) => {
      const profile = createOutpostDeploymentProfileFixture(
          ethereumManifest,
          ethereumPackage
        ),
        artifact = solanaManifest.programs.liqsolCore,
        binaryPath = createRequire(__filename).resolve(
          `${solanaPackage}/${artifact.programBinaryPath}`
        ),
        programData = createSolanaProgramDataAccountData(
          readFileSync(binaryPath)
        ),
        core = profile.solana.programs.liqsolCore
      core.idlSha256 = artifact.idlSha256
      core.programDataSha256 = sha256(programData).slice(2)
      await expect(
        OutpostDeploymentVerifier.verify({
          family: OutpostChainFamily.ethereum,
          profile,
          provider: createEthereumProviderFixture(
            profile,
            ethereumManifest,
            ethereumPackage
          )
        })
      ).resolves.toMatchObject({
        ethereum: { manifest: ethereumManifest }
      })
      const provider = createSolanaProviderFixture(profile, programData)
      const client = await createSolanaClient({ profile, provider }),
        program = client.program(SolanaProgramName.liqsolCore),
        data = Buffer.alloc(3232)
      Buffer.from(
        idl.accounts.find(
          account => account.name === "pretokenPurchaseHistory"
        )!.discriminator
      ).copy(data)
      data.writeBigUInt64LE(7n, 24 + 200 * 8)
      data[3224] = 255
      const decoded = program.coder.accounts.decode(
        "pretokenPurchaseHistory",
        data
      )
      expect(decoded.syndPerEpoch).toHaveLength(200)
      expect(decoded.syndPerEpoch[0].toString()).toBe("7")
      expect(decoded.bump).toBe(255)
    }
  )

  it("verifies a profile and returns its runtime program address", async () => {
    const profile = createOutpostDeploymentProfileFixture(),
      provider = createSolanaProviderFixture(profile),
      client = await createSolanaClient({ profile, provider }),
      program = client.program(SolanaProgramName.liqsolCore)

    expect(program.programId.toBase58()).toBe(
      profile.solana.programs[SolanaProgramName.liqsolCore].address
    )
  })

  it("keeps cluster genesis verification scoped to each client", async () => {
    const first = createOutpostDeploymentProfileFixture(),
      second = createOutpostDeploymentProfileFixture()
    second.solana.genesisHash = WrongProgramDataAddress
    const firstProvider = createSolanaProviderFixture(first),
      secondProvider = createSolanaProviderFixture(second),
      [firstClient, secondClient] = await Promise.all([
        createSolanaClient({ profile: first, provider: firstProvider }),
        createSolanaClient({ profile: second, provider: secondProvider })
      ])
    expect(firstClient.profile.solana.genesisHash).toBe(
      first.solana.genesisHash
    )
    expect(secondClient.profile.solana.genesisHash).toBe(
      second.solana.genesisHash
    )
    await expect(
      createSolanaClient({ profile: first, provider: secondProvider })
    ).rejects.toThrow("Solana genesis mismatch")
  })

  it("rejects the wrong Solana cluster", async () => {
    const profile = createOutpostDeploymentProfileFixture(),
      provider = createSolanaProviderFixture(profile)
    jest
      .spyOn(provider.connection, "getGenesisHash")
      .mockResolvedValue("9".repeat(32))

    await expect(createSolanaClient({ profile, provider })).rejects.toThrow(
      "Solana genesis mismatch"
    )
  })

  it("rejects a configured program that is not executable", async () => {
    const profile = createOutpostDeploymentProfileFixture(),
      provider = createSolanaProviderFixture(profile)
    jest.spyOn(provider.connection, "getAccountInfo").mockResolvedValue(null)

    await expect(createSolanaClient({ profile, provider })).rejects.toThrow(
      "is not executable"
    )
  })

  it("rejects a Program account pointing at another ProgramData account", async () => {
    const profile = createOutpostDeploymentProfileFixture(),
      provider = createSolanaProviderFixture(profile)
    jest.spyOn(provider.connection, "getAccountInfo").mockResolvedValue({
      data: createSolanaProgramAccountData(WrongProgramDataAddress),
      executable: true,
      lamports: 1,
      owner: SolanaUpgradeableLoaderProgramId,
      rentEpoch: 0
    })

    await expect(createSolanaClient({ profile, provider })).rejects.toThrow(
      "ProgramData mismatch"
    )
  })

  it("rejects a ProgramData code mismatch", async () => {
    const profile = createOutpostDeploymentProfileFixture(),
      provider = createSolanaProviderFixture(profile),
      program = profile.solana.programs[SolanaProgramName.liqsolCore]
    program.programDataSha256 = "f".repeat(64)
    jest
      .spyOn(provider.connection, "getAccountInfo")
      .mockImplementation(async address =>
        address.equals(new PublicKey(program.address))
          ? {
              data: createSolanaProgramAccountData(program.programDataAddress),
              executable: true,
              lamports: 1,
              owner: SolanaUpgradeableLoaderProgramId,
              rentEpoch: 0
            }
          : {
              data: createSolanaProgramDataAccountData(),
              executable: false,
              lamports: 1,
              owner: SolanaUpgradeableLoaderProgramId,
              rentEpoch: 0
            }
      )

    await expect(createSolanaClient({ profile, provider })).rejects.toThrow(
      "ProgramData mismatch"
    )
  })

  it("rejects ProgramData executable bytes from another producer binary", async () => {
    const profile = createOutpostDeploymentProfileFixture(),
      program = profile.solana.programs[SolanaProgramName.liqsolCore],
      incompatibleProgramData = createSolanaProgramDataAccountData()
    incompatibleProgramData[SolanaProgramDataMetadataByteLength] ^= 1
    program.programDataSha256 = sha256(incompatibleProgramData).slice(2)
    const provider = createSolanaProviderFixture(profile)
    jest
      .spyOn(provider.connection, "getAccountInfo")
      .mockImplementation(async address =>
        address.equals(new PublicKey(program.address))
          ? {
              data: createSolanaProgramAccountData(program.programDataAddress),
              executable: true,
              lamports: 1,
              owner: SolanaUpgradeableLoaderProgramId,
              rentEpoch: 0
            }
          : {
              data: incompatibleProgramData,
              executable: false,
              lamports: 1,
              owner: SolanaUpgradeableLoaderProgramId,
              rentEpoch: 0
            }
      )

    await expect(createSolanaClient({ profile, provider })).rejects.toThrow(
      "artifact program mismatch"
    )
  })
})
