import { describe, expect, it } from "vitest";
import {
  AelfAddressError,
  formatAelfAddress,
  parseAelfAddress,
  resolveAelfAddressForChain
} from "../../src/domain/address.js";

const baseAddress = "AELFBASEADDRESS1234567890";

describe("aelf address validation", () => {
  it("accepts base addresses and formats supported chain suffixes", () => {
    expect(parseAelfAddress(baseAddress)).toEqual({
      baseAddress,
      address: baseAddress
    });
    expect(formatAelfAddress(baseAddress, "AELF")).toBe(`ELF_${baseAddress}_AELF`);
    expect(formatAelfAddress(baseAddress, "tDVV")).toBe(`ELF_${baseAddress}_tDVV`);
  });

  it("accepts AELF and tDVV chain-suffixed addresses", () => {
    expect(parseAelfAddress(`ELF_${baseAddress}_AELF`)).toEqual({
      baseAddress,
      chainId: "AELF",
      address: `ELF_${baseAddress}_AELF`
    });
    expect(parseAelfAddress(`ELF_${baseAddress}_tDVV`)).toEqual({
      baseAddress,
      chainId: "tDVV",
      address: `ELF_${baseAddress}_tDVV`
    });
  });

  it("resolves base or suffixed addresses for a requested chain", () => {
    expect(resolveAelfAddressForChain(baseAddress, "AELF")).toEqual({
      baseAddress,
      chainId: "AELF",
      address: `ELF_${baseAddress}_AELF`
    });
    expect(resolveAelfAddressForChain(`ELF_${baseAddress}_tDVV`, "tDVV")).toEqual({
      baseAddress,
      chainId: "tDVV",
      address: `ELF_${baseAddress}_tDVV`
    });
  });

  it("returns typed errors for unsupported suffixes, malformed addresses, and chain mismatch", () => {
    expectAddressError(`ELF_${baseAddress}_BAD`, "AELF_ADDRESS_UNSUPPORTED_CHAIN_SUFFIX");
    expectAddressError("ELF__AELF", "AELF_ADDRESS_MALFORMED");
    expectAddressError("not an address", "AELF_ADDRESS_MALFORMED");

    try {
      resolveAelfAddressForChain(`ELF_${baseAddress}_AELF`, "tDVV");
      throw new Error("Expected chain mismatch");
    } catch (error) {
      expect(error).toBeInstanceOf(AelfAddressError);
      expect((error as AelfAddressError).code).toBe("AELF_ADDRESS_CHAIN_MISMATCH");
    }
  });
});

function expectAddressError(value: string, code: AelfAddressError["code"]): void {
  try {
    parseAelfAddress(value);
    throw new Error("Expected address validation to fail");
  } catch (error) {
    expect(error).toBeInstanceOf(AelfAddressError);
    expect((error as AelfAddressError).code).toBe(code);
  }
}
