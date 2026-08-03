import { describe, expect, it } from "vitest";
import { AelfAmountError, fromRawAmount, toRawAmount } from "../../src/domain/amount.js";

describe("AelfAmount exact conversion", () => {
  it("converts ELF human amounts to raw units without floating point math", () => {
    expect(toRawAmount("1", 8)).toBe("100000000");
    expect(toRawAmount("1.25", 8)).toBe("125000000");
    expect(toRawAmount("0.00000001", 8)).toBe("1");
    expect(toRawAmount("12345678901234567890.12345678", 8)).toBe("1234567890123456789012345678");
  });

  it("converts raw units back to normalized human amounts", () => {
    expect(fromRawAmount("0", 8)).toBe("0");
    expect(fromRawAmount("1", 8)).toBe("0.00000001");
    expect(fromRawAmount("125000000", 8)).toBe("1.25");
    expect(fromRawAmount("100000000", 8)).toBe("1");
    expect(fromRawAmount("1234567890123456789012345678", 8)).toBe("12345678901234567890.12345678");
  });

  it("allows zero while rejecting negative, malformed, and too-precise human amounts", () => {
    expect(toRawAmount("0", 8)).toBe("0");
    expect(toRawAmount("0.00000000", 8)).toBe("0");
    expect(() => toRawAmount("-1", 8)).toThrow(AelfAmountError);
    expect(() => toRawAmount("1.000000001", 8)).toThrow(AelfAmountError);
    expect(() => toRawAmount("1e-8", 8)).toThrow(AelfAmountError);
    expect(() => toRawAmount("Infinity", 8)).toThrow(AelfAmountError);
  });

  it("returns typed amount error codes", () => {
    expectAmountError("-0.01", "AMOUNT_NEGATIVE");
    expectAmountError("1.000000001", "AMOUNT_TOO_PRECISE");
    expectAmountError("abc", "AMOUNT_MALFORMED");
    expect(() => fromRawAmount("-1", 8)).toThrow(AelfAmountError);
  });
});

function expectAmountError(value: string, code: AelfAmountError["code"]): void {
  try {
    toRawAmount(value, 8);
    throw new Error("Expected amount conversion to fail");
  } catch (error) {
    expect(error).toBeInstanceOf(AelfAmountError);
    expect((error as AelfAmountError).code).toBe(code);
  }
}
