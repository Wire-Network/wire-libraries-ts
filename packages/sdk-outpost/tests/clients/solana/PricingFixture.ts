import { BN } from "@coral-xyz/anchor"
import type { SolanaCoreProgram } from "@wireio/sdk-outpost"

/** Encode both RPC accounts using the selected release's Anchor coder. */
export function mockDepositPricing(
  program: SolanaCoreProgram,
  depositFeeMultiplier = 2
) {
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
      .spyOn(program.provider.connection, "getMultipleAccountsInfoAndContext")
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
  return { config, history, pricing }
}
