import { describe, expect, it } from "vitest";
import {
  assertNftSupplyWithinLimit,
  decimalToAtomicAmount,
  calculateNftIntentExpiry,
  compareNftDecimalStrings,
  digestNftMetadata,
  normalizeNftCollectionSymbol,
  normalizeNftItemSymbol,
  normalizeNftMetadata,
  normalizeNftQuantity,
  normalizeNftRoyaltyBps
} from "../../src/services/nft-write-service.js";

describe("NFT operation policy", () => {
  it("compares decimal and integer strings without JS-number precision loss", () => {
    expect(compareNftDecimalStrings("9007199254740993.00000001", "9007199254740993.00000000")).toBe(1);
    expect(compareNftDecimalStrings("0.1000", "0.1")).toBe(0);
    expect(compareNftDecimalStrings("99999999999999999999", "100000000000000000000")).toBe(-1);
    expect(normalizeNftQuantity("9007199254740993", "quantity")).toBe("9007199254740993");
    expect(normalizeNftQuantity("9223372036854775807", "quantity")).toBe("9223372036854775807");
    expect(() => normalizeNftQuantity("9223372036854775808", "quantity")).toThrow(/signed int64/iu);
    expect(() => normalizeNftQuantity("1.5", "quantity")).toThrow(/positive integer string/iu);
  });

  it("enforces collection/item symbols and configured supply bounds", () => {
    expect(normalizeNftCollectionSymbol(" art-0 ", ["ART", "GAME"])).toBe("ART-0");
    expect(normalizeNftItemSymbol("art-42", ["ART", "GAME"])).toBe("ART-42");
    expect(() => normalizeNftCollectionSymbol("ART-1", ["ART"])).toThrow(/collection symbol/iu);
    expect(() => normalizeNftItemSymbol("ART-0", ["ART"])).toThrow(/item symbol/iu);
    expect(() => normalizeNftItemSymbol("OTHER-1", ["ART"])).toThrow(/prefix/iu);
    expect(() => normalizeNftItemSymbol("ABCDEFGHIJKLMNOP-1234567890123456", ["ABCDEFGHIJKLMNOP"])).toThrow(
      /item symbol/iu
    );
    expect(assertNftSupplyWithinLimit("9007199254740993", "9007199254740994")).toBe("9007199254740993");
    expect(assertNftSupplyWithinLimit("9223372036854775807", "9999999999999999999")).toBe(
      "9223372036854775807"
    );
    expect(() => assertNftSupplyWithinLimit("9223372036854775808", "9999999999999999999")).toThrow(
      /signed int64/iu
    );
    expect(() => assertNftSupplyWithinLimit("9007199254740995", "9007199254740994")).toThrow(/supply.*cap/iu);
  });

  it("bounds metadata and royalties while producing a stable public digest", () => {
    const first = normalizeNftMetadata({ rarity: "legendary", artist: "Nyx" }, 1_024);
    const second = normalizeNftMetadata({ artist: "Nyx", rarity: "legendary" }, 1_024);
    expect(digestNftMetadata(first)).toBe(digestNftMetadata(second));
    expect(digestNftMetadata(first)).toMatch(/^[a-f0-9]{64}$/u);
    expect(normalizeNftRoyaltyBps(500, 1_000)).toBe(500);
    expect(() => normalizeNftRoyaltyBps(1_001, 1_000)).toThrow(/royalty.*limit/iu);
    expect(() => normalizeNftMetadata({ description: "x".repeat(1_000) }, 128)).toThrow(/metadata.*byte/iu);
    expect(() => normalizeNftMetadata({ privateKey: "must-not-pass" }, 1_024)).toThrow(/secret material/iu);
    expect(() => normalizeNftMetadata({ note: `Bearer ${"a".repeat(24)}` }, 1_024)).toThrow(
      /secret material/iu
    );
    expect(() => normalizeNftMetadata({ digest: "a".repeat(64) }, 1_024)).toThrow(/secret material/iu);
    expect(() => normalizeNftMetadata({ nested: { authorization: "credential" } }, 1_024)).toThrow(
      /secret material/iu
    );
    expect(() => normalizeNftMetadata({ nested: { value: "not-a-string" } }, 1_024)).toThrow(/string values/iu);
    expect(() => normalizeNftMetadata({ " padded ": "not-canonical" }, 1_024)).toThrow(/keys.*invalid/iu);
    expect(() => normalizeNftMetadata({ __ft_image_uri: "ipfs://shadow" }, 1_024)).toThrow(/reserved/iu);
    expect(normalizeNftMetadata({ image: "ipfs://agent-art", artist: "Nyx" }, 1_024)).toEqual({
      artist: "Nyx",
      image: "ipfs://agent-art"
    });
    expect(() => normalizeNftMetadata({ image: " ipfs://agent-art " }, 1_024)).toThrow(/image.*canonical/iu);
  });

  it("converts human payment amounts to bounded atomic signed-int64 values", () => {
    expect(decimalToAtomicAmount("5.00000001", 8, "paymentAmount")).toBe("500000001");
    expect(decimalToAtomicAmount("1", 0, "paymentAmount")).toBe("1");
    expect(decimalToAtomicAmount("1.2300", 2, "paymentAmount")).toBe("123");
    expect(decimalToAtomicAmount("92233720368.54775807", 8, "paymentAmount")).toBe("9223372036854775807");
    expect(() => decimalToAtomicAmount("92233720368.54775808", 8, "paymentAmount")).toThrow(/signed int64/iu);
    expect(() => decimalToAtomicAmount("0.000000001", 8, "paymentAmount")).toThrow(/decimals/iu);
    expect(() => decimalToAtomicAmount("1e2", 8, "paymentAmount")).toThrow(/decimal string/iu);
    expect(() => decimalToAtomicAmount("1", 19, "paymentAmount")).toThrow(/decimals/iu);
  });

  it("derives bounded expiry without accepting unsafe TTLs", () => {
    const now = new Date("2030-01-01T00:00:00.000Z");
    expect(calculateNftIntentExpiry(now, 60_000)).toBe("2030-01-01T00:01:00.000Z");
    expect(calculateNftIntentExpiry(now, 60_000, "2030-01-01T00:00:30.000Z")).toBe(
      "2030-01-01T00:00:30.000Z"
    );
    expect(() => calculateNftIntentExpiry(now, 0)).toThrow(/TTL/iu);
    expect(() => calculateNftIntentExpiry(now, Number.MAX_SAFE_INTEGER)).toThrow(/TTL/iu);
    expect(() => calculateNftIntentExpiry(now, 60_000, "2029-12-31T23:59:59.000Z")).toThrow(/expiry.*future/iu);
  });
});
