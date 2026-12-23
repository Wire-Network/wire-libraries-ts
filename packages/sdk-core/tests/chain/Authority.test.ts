import { Authority } from "@wireio/sdk-core/chain/Authority"
import { Bytes } from "@wireio/sdk-core/chain/Bytes"
import { KeyType } from "@wireio/sdk-core/chain/KeyType"
import { PublicKey } from "@wireio/sdk-core/chain/PublicKey"

/** A key of the given type whose bytes are 0x02, `second`, then zeros. */
function createKey(type: KeyType, second: number, length = 33): PublicKey {
  const data = new Uint8Array(length)
  data.set([0x02, second])
  return new PublicKey(type, data)
}

/** A WebAuthn key with the given second byte of the point, user presence and relying party ID. */
function createWebAuthnKey(
  second: number,
  userPresence: number,
  relyingPartyId: string
): PublicKey {
  const point = new Uint8Array(33)
  point.set([0x02, second])
  const id = Bytes.from(relyingPartyId, "utf8").array
  const lengthPrefix =
    id.length < 0x80 ? [id.length] : [(id.length & 0x7f) | 0x80, id.length >> 7]
  return new PublicKey(
    KeyType.WA,
    Uint8Array.from([...point, userPresence, ...lengthPrefix, ...id])
  )
}

/** Hex of each key, which shows its type and bytes. */
function toHex(keys: PublicKey[]): string[] {
  return keys.map(key => key.toHexString())
}

/** The keys of an authority created with `keys` in the given order. */
function sortedByAuthority(keys: PublicKey[]): PublicKey[] {
  return Authority.from({
    threshold: 1,
    keys: keys.map(key => ({ key, weight: 1 }))
  }).keys.map(({ key }) => key)
}

describe("Authority", () => {
  describe("key order", () => {
    it.each([KeyType.K1, KeyType.R1, KeyType.EM])(
      "sorts %s keys by unsigned byte value",
      type => {
        const ascending = [0x00, 0x01, 0x10, 0x7f, 0x80, 0xff].map(second =>
          createKey(type, second)
        )
        expect(toHex(sortedByAuthority([...ascending].reverse()))).toEqual(
          toHex(ascending)
        )
      }
    )

    it("sorts keys by type first", () => {
      const ascending = [
        createKey(KeyType.K1, 0xff),
        createKey(KeyType.R1, 0x80),
        createWebAuthnKey(0x70, 0, "wire.network"),
        createKey(KeyType.EM, 0x60),
        createKey(KeyType.ED, 0x50, 32),
        createKey(KeyType.BLS, 0x40, 96)
      ]
      expect(toHex(sortedByAuthority([...ascending].reverse()))).toEqual(
        toHex(ascending)
      )
    })

    it("sorts WebAuthn keys by point, user presence and relying party ID", () => {
      const ascending = [
        createWebAuthnKey(0x7f, 2, "z"),
        createWebAuthnKey(0x80, 0, "a"),
        createWebAuthnKey(0x80, 0, "a".repeat(200)),
        createWebAuthnKey(0x80, 0, "b"),
        createWebAuthnKey(0x80, 1, "a")
      ]
      expect(toHex(sortedByAuthority([...ascending].reverse()))).toEqual(
        toHex(ascending)
      )
    })
  })

  it("sorts accounts by the numeric value of actor and permission", () => {
    const ascending = [
      "alice@active",
      "alice@owner",
      "alice.a@active",
      "alice1@active",
      "alicea@active",
      "bob@active"
    ]
    const { accounts } = Authority.from({
      threshold: 1,
      accounts: [...ascending].reverse().map(permission => {
        const [actor, name] = permission.split("@")
        return { permission: { actor, permission: name }, weight: 1 }
      })
    })
    expect(accounts.map(({ permission }) => String(permission))).toEqual(
      ascending
    )
  })
})
