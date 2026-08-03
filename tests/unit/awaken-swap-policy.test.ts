import { describe, expect, it } from "vitest";
import {
  calculateAwakenExpiry,
  calculateMinimumAmountOut,
  compareDecimalStrings,
  toAwakenAtomicAmount
} from "../../src/services/awaken-write-service.js";

describe("Awaken swap policy", () => {
  it("compares decimal strings without losing precision above Number.MAX_SAFE_INTEGER", () => {
    expect(compareDecimalStrings("9007199254740993.00000001", "9007199254740993.00000000")).toBe(1);
    expect(compareDecimalStrings("0.1000", "0.1")).toBe(0);
    expect(compareDecimalStrings("99999999999999999999", "100000000000000000000")).toBe(-1);
  });

  it("calculates exact minimum output and floors only at token precision", () => {
    expect(calculateMinimumAmountOut("100.00000000", 125)).toBe("98.75");
    expect(calculateMinimumAmountOut("99999999999999999999.99999999", 100)).toBe(
      "98999999999999999999.9999999901"
    );
    expect(calculateMinimumAmountOut("2.5", 100, 6)).toBe("2.475");
    expect(calculateMinimumAmountOut("0.00000001", 100, 8)).toBe("0");
  });

  it("derives a deterministic quote expiry and rejects invalid TTLs", () => {
    const now = new Date("2030-01-01T00:00:00.000Z");
    expect(calculateAwakenExpiry(now, 60_000)).toBe("2030-01-01T00:01:00.000Z");
    expect(() => calculateAwakenExpiry(now, 0)).toThrow(/quote TTL/u);
    expect(() => calculateAwakenExpiry(now, Number.MAX_SAFE_INTEGER)).toThrow(/quote TTL/u);
  });

  it("aligns ABI deadlines to seconds and converts decimal amounts without rounding", () => {
    expect(calculateAwakenExpiry(new Date("2030-01-01T00:00:00.987Z"), 60_000)).toBe(
      "2030-01-01T00:01:00.000Z"
    );
    expect(toAwakenAtomicAmount("1.25", 8, "amountIn")).toBe("125000000");
    expect(toAwakenAtomicAmount("92233720368.54775807", 8, "amountIn")).toBe("9223372036854775807");
    expect(() => toAwakenAtomicAmount("0.000000001", 8, "amountIn")).toThrow(/precision/u);
    expect(() => toAwakenAtomicAmount("92233720368.54775808", 8, "amountIn")).toThrow(/int64/u);
  });
});
