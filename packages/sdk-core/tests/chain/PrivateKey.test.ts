import { ed25519 } from "@noble/curves/ed25519.js"

import { Base58 } from "@wireio/sdk-core/Base58"
import { PrivateKey } from "@wireio/sdk-core/chain/PrivateKey"
import { KeyType } from "@wireio/sdk-core/chain/KeyType"

/**
 * The fixed vectors wire-sysio's clio tests import (tests/clio_em_key_test.py,
 * tests/clio_system_createlink_test.py): EM is the EIP-155 example secret 0x46 * 32,
 * ED is the ed25519 seed 0x01..0x20.
 */
const EthereumSecret = new Uint8Array(32).fill(0x46),
  EthereumPrivateKey =
    "PVT_EM_0x4646464646464646464646464646464646464646464646464646464646464646",
  EthereumPublicKey =
    "PUB_EM_024bc2a31265153f07e70e0bab08724e6b85e217f8cd628ceb62974247bb493382",
  SolanaSeed = Uint8Array.from({ length: 32 }, (_, index) => index + 1),
  SolanaPrivateKey =
    "PVT_ED_2Ana1pUpv2ZbMVkwF5FXapYeBEjdxDatLn7nvJkhgTSdZd8hbDHTd21as7EAsg7ypityqfsw2pMQKJcVDVcAEsd",
  SolanaPublicKey = "PUB_ED_9C6hybhQ6Aycep9jaUnP6uL9ZYvDjUp1aSkFWPUFJtpj",
  /** An EM secret whose first hex digit is 0, so libfc also reads it from 63 digits. */
  PaddedEthereumSecret = Uint8Array.from([
    0x0a,
    ...new Uint8Array(31).fill(0xbc)
  ]),
  PaddedEthereumHex = `0a${"bc".repeat(31)}`,
  PaddedEthereumPrivateKey = `PVT_EM_0x${PaddedEthereumHex}`,
  /** Code units at or past the end of Base58's 8-bit lookup table. */
  OutOfTableCharacters = ["\u00ff", "\u0100", "\u20ac", "\u{1f600}"]

/** The 64-byte libsodium secret key (seed then public key) for `seed`. */
function solanaSecretKey(seed: Uint8Array): Uint8Array {
  return Uint8Array.from([...seed, ...ed25519.getPublicKey(seed)])
}

describe("PrivateKey", () => {
  describe("generate", () => {
    test("generates K1 key with 32-byte data", () => {
      const pvt = PrivateKey.generate(KeyType.K1)
      expect(pvt.type).toBe(KeyType.K1)
      expect(pvt.data.array.length).toBe(32)
    })

    test("generates R1 key with 32-byte data", () => {
      const pvt = PrivateKey.generate(KeyType.R1)
      expect(pvt.type).toBe(KeyType.R1)
      expect(pvt.data.array.length).toBe(32)
    })

    test("generates EM key with 32-byte data", () => {
      const pvt = PrivateKey.generate(KeyType.EM)
      expect(pvt.type).toBe(KeyType.EM)
      expect(pvt.data.array.length).toBe(32)
    })

    test("generates ED key with 64-byte data", () => {
      const pvt = PrivateKey.generate(KeyType.ED)
      expect(pvt.type).toBe(KeyType.ED)
      expect(pvt.data.array.length).toBe(64)
    })

    test("generates unique keys on each call", () => {
      const a = PrivateKey.generate(KeyType.K1)
      const b = PrivateKey.generate(KeyType.K1)
      expect(a.data.array).not.toEqual(b.data.array)
    })
  })

  describe("from", () => {
    test("roundtrips K1 key through toString/from", () => {
      const pvt = PrivateKey.generate(KeyType.K1)
      const parsed = PrivateKey.from(pvt.toString())
      expect(parsed.type).toBe(KeyType.K1)
      expect(parsed.data.array).toEqual(pvt.data.array)
    })

    test("roundtrips R1 key through toString/from", () => {
      const pvt = PrivateKey.generate(KeyType.R1)
      const parsed = PrivateKey.from(pvt.toString())
      expect(parsed.type).toBe(KeyType.R1)
      expect(parsed.data.array).toEqual(pvt.data.array)
    })

    test("parses EM key with hex encoding", () => {
      const pvt = PrivateKey.generate(KeyType.EM)
      const hex = Array.from(pvt.data.array)
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("")
      const parsed = PrivateKey.from(`PVT_EM_${hex}`)
      expect(parsed.type).toBe(KeyType.EM)
      expect(parsed.data.array).toEqual(pvt.data.array)
    })

    test("parses EM key with 0x-prefixed hex encoding", () => {
      const pvt = PrivateKey.generate(KeyType.EM)
      const hex = Array.from(pvt.data.array)
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("")
      const parsed = PrivateKey.from(`PVT_EM_0x${hex}`)
      expect(parsed.type).toBe(KeyType.EM)
      expect(parsed.data.array).toEqual(pvt.data.array)
    })

    test("EM hex with and without 0x prefix produce same key", () => {
      const pvt = PrivateKey.generate(KeyType.EM)
      const hex = Array.from(pvt.data.array)
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("")
      const a = PrivateKey.from(`PVT_EM_${hex}`)
      const b = PrivateKey.from(`PVT_EM_0x${hex}`)
      expect(a.data.array).toEqual(b.data.array)
    })

    test("throws on invalid PVT format", () => {
      expect(() => PrivateKey.from("PVT_K1")).toThrow("Invalid PVT format")
    })

    test("throws on invalid WIF", () => {
      expect(() => PrivateKey.from("notavalidkey")).toThrow()
    })
  })

  describe("toPublic", () => {
    test("derives public key from K1 private key", () => {
      const pvt = PrivateKey.generate(KeyType.K1)
      const pub = pvt.toPublic()
      expect(pub.type).toBe(KeyType.K1)
      expect(pub.toString()).toMatch(/^PUB_K1_/)
    })

    test("derives public key from R1 private key", () => {
      const pvt = PrivateKey.generate(KeyType.R1)
      const pub = pvt.toPublic()
      expect(pub.type).toBe(KeyType.R1)
      expect(pub.toString()).toMatch(/^PUB_R1_/)
    })

    test("derives public key from EM private key", () => {
      const pvt = PrivateKey.generate(KeyType.EM)
      const pub = pvt.toPublic()
      expect(pub.type).toBe(KeyType.EM)
      expect(pub.toString()).toMatch(/^PUB_EM_/)
    })

    test("derives public key from ED private key", () => {
      const pvt = PrivateKey.generate(KeyType.ED)
      const pub = pvt.toPublic()
      expect(pub.type).toBe(KeyType.ED)
      expect(pub.toString()).toMatch(/^PUB_ED_/)
    })

    test("same private key always derives same public key", () => {
      const pvt = PrivateKey.generate(KeyType.K1)
      const pub1 = pvt.toPublic()
      const pub2 = pvt.toPublic()
      expect(pub1.toString()).toBe(pub2.toString())
    })
  })

  describe("signMessage", () => {
    test("K1 key signs a message and produces a signature", () => {
      const pvt = PrivateKey.generate(KeyType.K1)
      const sig = pvt.signMessage(new Uint8Array([1, 2, 3]))
      expect(sig.type).toBe(KeyType.K1)
      expect(sig.toString()).toMatch(/^SIG_K1_/)
    })

    test("EM key signs a message and produces a signature", () => {
      const pvt = PrivateKey.generate(KeyType.EM)
      const sig = pvt.signMessage(new Uint8Array([1, 2, 3]))
      expect(sig.type).toBe(KeyType.EM)
      expect(sig.toString()).toMatch(/^SIG_EM_/)
    })

    test("ED key signs a message and produces a signature", () => {
      const pvt = PrivateKey.generate(KeyType.ED)
      const sig = pvt.signMessage(new Uint8Array([1, 2, 3]))
      expect(sig.type).toBe(KeyType.ED)
      expect(sig.toString()).toMatch(/^SIG_ED_/)
    })
  })

  describe("from — PVT_ parsing", () => {
    /**
     * Regression: `decodeKey` used to `split("_")` and demand exactly 3 parts.
     * A BLS payload is base64url, whose alphabet INCLUDES "_", so roughly half
     * of all valid `PVT_BLS_…` keys carry one and were rejected as
     * "Invalid PVT format". Measured 150/300 before the fix.
     */
    test("round-trips a BLS key whose base64url payload contains an underscore", () => {
      const underscored = Array.from({ length: 40 }, () =>
        PrivateKey.generate(KeyType.BLS).toString()
      ).filter(encoded => encoded.slice("PVT_BLS_".length).includes("_"))

      // 40 draws at ~50% each — an empty set would itself be the anomaly.
      expect(underscored.length).toBeGreaterThan(0)

      underscored.forEach(encoded => {
        const parsed = PrivateKey.from(encoded)
        expect(parsed.type).toBe(KeyType.BLS)
        expect(parsed.toString()).toBe(encoded)
      })
    })

    test("round-trips every curve exactly", () => {
      ;[KeyType.K1, KeyType.R1, KeyType.EM, KeyType.ED, KeyType.BLS].forEach(
        keyType => {
          const encoded = PrivateKey.generate(keyType).toString()
          expect(PrivateKey.from(encoded).toString()).toBe(encoded)
        }
      )
    })

    test("still rejects a PVT_ string with no second underscore", () => {
      expect(() => PrivateKey.from("PVT_NOSEPARATOR")).toThrow(
        /Invalid PVT format/
      )
    })
  })

  describe("libfc / clio string form", () => {
    test("writes an EM key as PVT_EM_ and the 0x hex secret", () => {
      const key = PrivateKey.regenerate(KeyType.EM, EthereumSecret)
      expect(key.toString()).toBe(EthereumPrivateKey)
      expect(key.toString()).toBe(`PVT_EM_${key.toNativeString()}`)
    })

    test("reads clio's EM key", () => {
      const key = PrivateKey.from(EthereumPrivateKey)
      expect(key.type).toBe(KeyType.EM)
      expect(key.data.array).toEqual(EthereumSecret)
      expect(key.toPublic().toString()).toBe(EthereumPublicKey)
      expect(key.toString()).toBe(EthereumPrivateKey)
    })

    test("writes an ED key as PVT_ED_ and the base58 64-byte secret", () => {
      const key = PrivateKey.regenerate(KeyType.ED, solanaSecretKey(SolanaSeed))
      expect(key.toString()).toBe(SolanaPrivateKey)
      expect(key.toString()).toBe(`PVT_ED_${key.toNativeString()}`)
    })

    test("reads clio's ED key", () => {
      const key = PrivateKey.from(SolanaPrivateKey)
      expect(key.type).toBe(KeyType.ED)
      expect(key.data.array).toEqual(solanaSecretKey(SolanaSeed))
      expect(key.toPublic().toString()).toBe(SolanaPublicKey)
      expect(key.toString()).toBe(SolanaPrivateKey)
    })

    test("rejects an EM secret that is not 32 bytes of hex", () => {
      expect(() => PrivateKey.from(EthereumPrivateKey.slice(0, -2))).toThrow(
        /Invalid private key/
      )
      expect(() =>
        PrivateKey.from(`${EthereumPrivateKey.slice(0, -1)}g`)
      ).toThrow(/Invalid private key/)
    })

    test("reads a 0X prefix as 0x and writes the canonical form", () => {
      const key = PrivateKey.from(
        EthereumPrivateKey.replace("PVT_EM_0x", "PVT_EM_0X")
      )
      expect(key.data.array).toEqual(EthereumSecret)
      expect(key.toString()).toBe(EthereumPrivateKey)
    })

    test("reads uppercase EM hex digits and writes them lowercase", () => {
      const key = PrivateKey.from(`PVT_EM_0X${PaddedEthereumHex.toUpperCase()}`)
      expect(key.data.array).toEqual(PaddedEthereumSecret)
      expect(key.toString()).toBe(PaddedEthereumPrivateKey)
    })

    test.each(["0x", "0X", ""])(
      "left-pads a 63-digit EM secret after prefix %j to 32 bytes",
      prefix => {
        const key = PrivateKey.from(
          `PVT_EM_${prefix}${PaddedEthereumHex.slice(1)}`
        )
        expect(key.data.array).toEqual(PaddedEthereumSecret)
        expect(key.data.array).toEqual(
          PrivateKey.from(PaddedEthereumPrivateKey).data.array
        )
        expect(key.toString()).toBe(PaddedEthereumPrivateKey)
      }
    )

    test.each([
      ["no digits", ""],
      ["a bare 0x prefix", "0x"],
      ["a bare 0X prefix", "0X"],
      ["one digit", "0x4"],
      ["62 digits", `0x${PaddedEthereumHex.slice(2)}`],
      ["65 digits", `0x4${PaddedEthereumHex}`],
      ["66 digits", `0x46${PaddedEthereumHex}`]
    ])("rejects an EM payload of %s", (_, payload) => {
      expect(() => PrivateKey.from(`PVT_EM_${payload}`)).toThrow(
        /Invalid private key/
      )
    })

    test("rejects an ED secret that is not 64 bytes of base58", () => {
      expect(() => PrivateKey.from(SolanaPrivateKey.slice(0, -1))).toThrow(
        /Invalid private key/
      )
      expect(() =>
        PrivateKey.from(`${SolanaPrivateKey.slice(0, -1)}0`)
      ).toThrow(/Invalid private key/)
    })

    test("rejects an ED payload that decodes to 65 bytes", () => {
      const payload = SolanaPrivateKey.slice("PVT_ED_".length)
      ;[`PVT_ED_1${payload}`, `PVT_ED_${payload}zz`].forEach(encoded => {
        expect(Base58.decode(encoded.slice("PVT_ED_".length)).length).toBe(65)
        expect(() => PrivateKey.from(encoded)).toThrow(
          /Invalid private key length for ED25519/
        )
      })
    })

    /**
     * Regression: Base58 let a code unit past its lookup table through as a digit,
     * so a malformed ED key could decode to 64 bytes and import as a different key.
     */
    test.each(OutOfTableCharacters)(
      "rejects an ED key carrying the out-of-table character %j",
      character => {
        const middle = SolanaPrivateKey.length >> 1,
          malformed = `${SolanaPrivateKey.slice(0, middle)}${character}${SolanaPrivateKey.slice(middle + 1)}`
        expect(() => PrivateKey.from(malformed)).toThrow(Base58.DecodingError)
        expect(() => PrivateKey.from(malformed)).toThrow(
          expect.objectContaining({
            code: Base58.ErrorCode.E_INVALID,
            message: expect.stringMatching(/Invalid private key/)
          })
        )
      }
    )

    /**
     * The same characters could fail only the K1 checksum, which
     * `ignoreChecksumError` skipped, importing the corrupted bytes.
     */
    test.each(OutOfTableCharacters)(
      "rejects a K1 key carrying %j even when checksum errors are ignored",
      character => {
        const encoded = PrivateKey.generate(KeyType.K1).toString(),
          malformed = `${encoded.slice(0, -1)}${character}`
        expect(() => PrivateKey.fromString(malformed, true)).toThrow(
          expect.objectContaining({ code: Base58.ErrorCode.E_INVALID })
        )
      }
    )

    test("rejects a private key type libfc has no string form for", () => {
      expect(() =>
        PrivateKey.from(`PVT_WA_${SolanaPrivateKey.slice("PVT_ED_".length)}`)
      ).toThrow(/Unsupported private key type WA/)
    })
  })
})
