import { describe, expect, it } from "vitest";
import { RiskPolicy } from "../../src/domain/risk-policy.js";
import { toRawAmount } from "../../src/domain/amount.js";

describe("RiskPolicy", () => {
  it("allows default ELF transfers within MVP policy limits", () => {
    const policy = new RiskPolicy();
    const decision = policy.evaluateTransfer({
      chainId: "AELF",
      symbol: "ELF",
      humanAmount: "1.25",
      rawAmount: toRawAmount("1.25", 8),
      decimals: 8,
      toAddress: "ELF_DESTINATION123456_AELF"
    });

    expect(decision).toMatchObject({
      allowed: true,
      riskLevel: "LOW",
      reasons: [],
      approvalTtlSeconds: 300,
      memoPrefix: "nyxid:"
    });
  });

  it("returns explicit denial reasons for unsupported symbol and over-limit amounts", () => {
    const policy = new RiskPolicy();
    const decision = policy.evaluateTransfer({
      chainId: "AELF",
      symbol: "USDT",
      humanAmount: "21",
      rawAmount: toRawAmount("21", 8),
      decimals: 8,
      toAddress: "ELF_DESTINATION123456_AELF"
    });

    expect(decision.allowed).toBe(false);
    expect(decision.riskLevel).toBe("FORBIDDEN");
    expect(decision.reasons).toEqual([
      "SYMBOL_NOT_ALLOWED:USDT",
      "SINGLE_TRANSFER_LIMIT_EXCEEDED",
      "DAILY_TRANSFER_LIMIT_EXCEEDED"
    ]);
  });

  it("denies known exchange-like transfers from the dapp chain by default", () => {
    const policy = new RiskPolicy();
    const decision = policy.evaluateTransfer({
      chainId: "tDVV",
      symbol: "ELF",
      humanAmount: "1",
      rawAmount: toRawAmount("1", 8),
      decimals: 8,
      toAddress: "ELF_EXCHANGEDESTINATION_tDVV"
    });

    expect(decision.allowed).toBe(false);
    expect(decision.reasons).toContain("EXCHANGE_TRANSFER_FROM_DAPP_CHAIN_DENIED");
  });
});
