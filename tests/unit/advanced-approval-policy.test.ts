import { describe, expect, it, vi } from "vitest";
import { loadGatewayPolicyConfig } from "../../src/config/policy.js";
import {
  AdvancedApprovalPolicy,
  type AdvancedApprovalPolicyInput
} from "../../src/domain/advanced-approval-policy.js";
import { SpendHistoryService } from "../../src/services/spend-history-service.js";
import type { TxIntentRepository } from "../../src/db/repositories/tx-intent-repository.js";

const baseInput: AdvancedApprovalPolicyInput = {
  ownerNyxUserId: "nyx_alice",
  operation: "TRANSFER",
  chainId: "AELF",
  targetAddress: "ELF_SAFE_DESTINATION_AELF",
  symbol: "ELF",
  rawAmount: "100",
  now: new Date("2030-01-09T10:30:00.000Z")
};

describe("AdvancedApprovalPolicy", () => {
  it("loads valid config and fails closed on malformed caps or address rules", () => {
    const policy = loadGatewayPolicyConfig({
      GATEWAY_ADVANCED_APPROVAL_POLICY_JSON: JSON.stringify({
        addressBook: {
          allow: ["ELF_SAFE_DESTINATION_AELF"],
          deny: ["ELF_BLOCKED_AELF"]
        },
        spendCaps: {
          dailyRaw: "1000",
          weeklyRaw: "5000",
          symbol: "ELF"
        },
        operationCaps: [
          {
            operation: "TRANSFER",
            chainId: "AELF",
            symbol: "ELF",
            maxRaw: "500"
          }
        ]
      })
    });

    expect(policy.advancedApprovalPolicy).toMatchObject({
      addressBook: {
        allow: ["ELF_SAFE_DESTINATION_AELF"],
        deny: ["ELF_BLOCKED_AELF"]
      },
      spendCaps: {
        dailyRaw: "1000",
        weeklyRaw: "5000",
        symbol: "ELF"
      }
    });
    expect(() =>
      loadGatewayPolicyConfig({
        GATEWAY_ADVANCED_APPROVAL_POLICY_JSON: JSON.stringify({
          addressBook: {
            allow: ["*"]
          }
        })
      })
    ).toThrow(/GATEWAY_ADVANCED_APPROVAL_POLICY_JSON: addressBook.allow must use exact addresses/u);
    expect(() =>
      loadGatewayPolicyConfig({
        GATEWAY_ADVANCED_APPROVAL_POLICY_JSON: JSON.stringify({
          operationCaps: [
            {
              operation: "TRANSFER",
              chainId: "AELF",
              maxRaw: "0"
            }
          ]
        })
      })
    ).toThrow(/GATEWAY_ADVANCED_APPROVAL_POLICY_JSON: operationCaps\[0\]\.maxRaw must be greater than zero/u);
  });

  it("keeps the policy disabled when no advanced config is present", () => {
    const policy = new AdvancedApprovalPolicy();

    expect(policy.enabled).toBe(false);
    expect(policy.evaluate(baseInput)).toEqual({
      allowed: true,
      reasons: []
    });
  });

  it("applies deny list before allow list and rejects unknown targets when allow list is configured", () => {
    const policy = new AdvancedApprovalPolicy({
      addressBook: {
        allow: ["ELF_SAFE_DESTINATION_AELF", "ELF_BLOCKED_AELF"],
        deny: ["ELF_BLOCKED_AELF"]
      }
    });

    expect(policy.evaluate({ ...baseInput, targetAddress: "ELF_BLOCKED_AELF" })).toEqual({
      allowed: false,
      reasons: ["ADDRESS_BOOK_DENIED"]
    });
    expect(policy.evaluate({ ...baseInput, targetAddress: "ELF_UNKNOWN_AELF" })).toEqual({
      allowed: false,
      reasons: ["ADDRESS_BOOK_NOT_ALLOWED"]
    });
  });

  it("enforces daily, weekly, and per-operation caps with deterministic raw arithmetic", () => {
    const policy = new AdvancedApprovalPolicy({
      spendCaps: {
        dailyRaw: "150",
        weeklyRaw: "250",
        symbol: "ELF"
      },
      operationCaps: [
        {
          operation: "TRANSFER",
          chainId: "AELF",
          symbol: "ELF",
          maxRaw: "90"
        }
      ]
    });

    expect(
      policy.evaluate(baseInput, {
        dailyRaw: 60n,
        weeklyRaw: 160n
      })
    ).toEqual({
      allowed: false,
      reasons: ["DAILY_SPEND_CAP_EXCEEDED", "WEEKLY_SPEND_CAP_EXCEEDED", "OPERATION_CAP_EXCEEDED"]
    });
  });
});

describe("SpendHistoryService", () => {
  it("queries UTC day and ISO-week windows while excluding unsafe statuses by default", async () => {
    const sumRawAmount = vi.fn(async () => 0n);
    const service = new SpendHistoryService({
      sumRawAmount
    } as unknown as TxIntentRepository);

    await service.getSpendSnapshot({
      ownerNyxUserId: "nyx_alice",
      operation: "TRANSFER",
      chainId: "AELF",
      symbol: "ELF",
      now: new Date("2030-01-09T10:30:00.000Z")
    });

    expect(sumRawAmount).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerNyxUserId: "nyx_alice",
        chainId: "AELF",
        symbol: "ELF",
        createdAtFromInclusive: new Date("2030-01-09T00:00:00.000Z"),
        createdAtToExclusive: new Date("2030-01-09T10:30:00.000Z")
      })
    );
    expect(sumRawAmount).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerNyxUserId: "nyx_alice",
        chainId: "AELF",
        symbol: "ELF",
        createdAtFromInclusive: new Date("2030-01-07T00:00:00.000Z"),
        createdAtToExclusive: new Date("2030-01-09T10:30:00.000Z")
      })
    );
  });

  it("uses the previous Monday for Sunday snapshots without a symbol filter", async () => {
    const sumRawAmount = vi.fn(async () => 0n);
    const service = new SpendHistoryService({
      sumRawAmount
    } as unknown as TxIntentRepository);

    await service.getSpendSnapshot({
      ownerNyxUserId: "nyx_alice",
      operation: "CONTRACT_WRITE",
      chainId: "tDVV",
      now: new Date("2030-01-13T10:30:00.000Z")
    });

    expect(sumRawAmount).toHaveBeenCalledWith(
      expect.not.objectContaining({ symbol: expect.anything() })
    );
    expect(sumRawAmount).toHaveBeenCalledWith(
      expect.objectContaining({
        createdAtFromInclusive: new Date("2030-01-07T00:00:00.000Z")
      })
    );
  });
});
