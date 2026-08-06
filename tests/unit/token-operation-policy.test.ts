import { describe, expect, it } from "vitest";
import {
  assertTokenOperationContext,
  assertTokenOperationPayload,
  tokenOperationKinds,
  type TokenOperationKind
} from "../../src/domain/token-operation.js";
import type { PublicJsonObject } from "../../src/domain/domain-intent.js";

const digest = "a".repeat(64);
const quoteId = "b".repeat(64);
const quotedAt = "2030-01-01T00:00:00.000Z";
const quoteExpiresAt = "2030-01-01T00:05:00.000Z";

describe("Token operation policy", () => {
  it("defines the exact reviewed one-effect operation inventory", () => {
    expect(tokenOperationKinds).toEqual([
      "TOKEN_SEED_PAYMENT_APPROVE",
      "TOKEN_SEED_PURCHASE",
      "TOKEN_SEED_APPROVE",
      "TOKEN_CREATE",
      "TOKEN_ISSUE"
    ]);

    for (const [kind, payload] of Object.entries(validPayloads()) as Array<[
      TokenOperationKind,
      PublicJsonObject
    ]>) {
      expect(() => assertTokenOperationPayload(kind, payload)).not.toThrow();
      expect(typeof payload.contract).toBe("string");
      expect(typeof payload.method).toBe("string");
      expect(payload.contractInput).toBeTypeOf("object");
      expect(Object.keys(payload).filter((key) => key === "method")).toHaveLength(1);
      expect(JSON.stringify(payload)).not.toMatch(/"(?:calls|batch|manifest|params)"/u);
    }
  });

  it("fails closed for unknown operations, keys, missing fields, and method drift", () => {
    const payloads = validPayloads();
    expect(() =>
      assertTokenOperationPayload("TOKEN_UNKNOWN" as TokenOperationKind, payloads.TOKEN_CREATE)
    ).toThrow(/Unsupported Token operation/iu);
    expect(() =>
      assertTokenOperationPayload("TOKEN_CREATE", { ...payloads.TOKEN_CREATE, arbitrary: true })
    ).toThrow(/Unexpected.*arbitrary/iu);

    const { contract: _contract, ...missingContract } = payloads.TOKEN_SEED_PURCHASE;
    expect(() => assertTokenOperationPayload("TOKEN_SEED_PURCHASE", missingContract)).toThrow(/contract.*required/iu);
    expect(() =>
      assertTokenOperationPayload("TOKEN_CREATE", { ...payloads.TOKEN_CREATE, method: "Issue" })
    ).toThrow(/CreateToken/iu);
    expect(() =>
      assertTokenOperationPayload("TOKEN_ISSUE", {
        ...payloads.TOKEN_ISSUE,
        contractInput: {
          ...(payloads.TOKEN_ISSUE.contractInput as PublicJsonObject),
          methodName: "Transfer"
        }
      })
    ).toThrow(/Issue/iu);
  });

  it("enforces canonical symbols, amounts, exact allowances, and signed-int64 bounds", () => {
    const payloads = validPayloads();
    for (const symbol of ["agent", "AGENT-1", "", "ABCDEFGHIJKLMNOPQ"]) {
      expect(() =>
        assertTokenOperationPayload("TOKEN_SEED_PURCHASE", {
          ...payloads.TOKEN_SEED_PURCHASE,
          symbol,
          contractInput: {
            ...(payloads.TOKEN_SEED_PURCHASE.contractInput as PublicJsonObject),
            symbol
          }
        })
      ).toThrow(/symbol/iu);
    }

    for (const amount of [2, "-1", "0", "1e2", "2.0", "01"] as const) {
      expect(() =>
        assertTokenOperationPayload("TOKEN_SEED_PAYMENT_APPROVE", {
          ...payloads.TOKEN_SEED_PAYMENT_APPROVE,
          amount
        })
      ).toThrow(/amount|decimal string/iu);
    }
    expect(() =>
      assertTokenOperationPayload("TOKEN_SEED_PAYMENT_APPROVE", {
        ...payloads.TOKEN_SEED_PAYMENT_APPROVE,
        amount: "2.01"
      })
    ).toThrow(/cap/iu);
    expect(() =>
      assertTokenOperationPayload("TOKEN_SEED_PAYMENT_APPROVE", {
        ...payloads.TOKEN_SEED_PAYMENT_APPROVE,
        rawAmount: "9223372036854775808",
        contractInput: {
          ...(payloads.TOKEN_SEED_PAYMENT_APPROVE.contractInput as PublicJsonObject),
          amount: "9223372036854775808"
        }
      })
    ).toThrow(/signed int64/iu);
    expect(() =>
      assertTokenOperationPayload("TOKEN_SEED_PAYMENT_APPROVE", {
        ...payloads.TOKEN_SEED_PAYMENT_APPROVE,
        spender: ""
      })
    ).toThrow(/spender/iu);
    expect(() =>
      assertTokenOperationPayload("TOKEN_SEED_PAYMENT_APPROVE", {
        ...payloads.TOKEN_SEED_PAYMENT_APPROVE,
        contract: ""
      })
    ).toThrow(/contract/iu);
  });

  it("requires confirmed SEED/create evidence and bounded Token creation/issue values", () => {
    const payloads = validPayloads();
    const create = payloads.TOKEN_CREATE;
    const createInput = create.contractInput as PublicJsonObject;
    const confirmedSeed = create.confirmedSeed as PublicJsonObject;

    expect(() =>
      assertTokenOperationPayload("TOKEN_CREATE", {
        ...create,
        confirmedSeed: { ...confirmedSeed, seedSymbol: "SEED-999" }
      })
    ).toThrow(/confirmed SEED/iu);
    expect(() =>
      assertTokenOperationPayload("TOKEN_CREATE", {
        ...create,
        contractInput: { ...createInput, decimals: 19 }
      })
    ).toThrow(/decimals/iu);
    expect(() =>
      assertTokenOperationPayload("TOKEN_CREATE", {
        ...create,
        contractInput: { ...createInput, totalSupply: "0" }
      })
    ).toThrow(/totalSupply/iu);
    expect(() =>
      assertTokenOperationPayload("TOKEN_CREATE", {
        ...create,
        contractInput: { ...createInput, issuer: "" }
      })
    ).toThrow(/issuer/iu);
    expect(() =>
      assertTokenOperationPayload("TOKEN_CREATE", {
        ...create,
        issueChain: "AELF"
      })
    ).toThrow(/tDVV/iu);
    expect(() =>
      assertTokenOperationPayload("TOKEN_CREATE", {
        ...create,
        contractInput: { ...createInput, externalInfo: { value: [] } }
      })
    ).toThrow(/externalInfo/iu);

    const issue = payloads.TOKEN_ISSUE;
    const issueContractInput = issue.contractInput as PublicJsonObject;
    const issueInput = issueContractInput.issueInput as PublicJsonObject;
    expect(() =>
      assertTokenOperationPayload("TOKEN_ISSUE", {
        ...issue,
        contractInput: {
          ...issueContractInput,
          issueInput: { ...issueInput, amount: "500000000000000001" }
        }
      })
    ).toThrow(/issue cap/iu);
    expect(() =>
      assertTokenOperationPayload("TOKEN_ISSUE", {
        ...issue,
        confirmedCreate: {
          ...(issue.confirmedCreate as PublicJsonObject),
          chainId: "AELF"
        }
      })
    ).toThrow(/confirmed create.*tDVV/iu);
  });

  it("rejects quote/cap omissions, generic execution escape hatches, and secret-shaped fields", () => {
    const purchase = validPayloads().TOKEN_SEED_PURCHASE;
    for (const key of ["quoteId", "contractSetHash", "quoteExpiresAt", "maxPayment"] as const) {
      const candidate = { ...purchase };
      delete candidate[key];
      expect(() => assertTokenOperationPayload("TOKEN_SEED_PURCHASE", candidate)).toThrow(
        new RegExp(key, "iu")
      );
    }

    for (const field of ["provider", "params", "calls", "batch", "manifest", "rawCalldata", "providerPayload"] as const) {
      expect(() =>
        assertTokenOperationPayload("TOKEN_SEED_PURCHASE", { ...purchase, [field]: "forbidden" })
      ).toThrow(/Unexpected|forbidden/iu);
    }
    for (const field of [
      "privateKey",
      "mnemonic",
      "keystore",
      "password",
      "token",
      "Authorization",
      "signature",
      "signedTransaction",
      "journal"
    ] as const) {
      expect(() =>
        assertTokenOperationPayload("TOKEN_SEED_PURCHASE", { ...purchase, [field]: "secret-value" })
      ).toThrow(/Unexpected|forbidden/iu);
    }
  });

  it("rejects exact nested credential keys without rejecting legitimate Token field names", () => {
    const create = validPayloads().TOKEN_CREATE;
    const createInput = create.contractInput as PublicJsonObject;
    const forbiddenKeys = [
      "privateKey",
      "token",
      "authToken",
      "access_token",
      "credential",
      "journal"
    ] as const;

    expect(() => assertTokenOperationPayload("TOKEN_CREATE", create)).not.toThrow();
    for (const key of forbiddenKeys) {
      const sensitiveValue = `sensitive-test-fixture-${key}`;
      let thrown: unknown;
      try {
        assertTokenOperationPayload("TOKEN_CREATE", {
          ...create,
          contractInput: {
            ...createInput,
            externalInfo: { value: { website: "https://example.invalid/token", [key]: sensitiveValue } }
          }
        });
      } catch (error) {
        thrown = error;
      }

      expect(thrown, key).toBeInstanceOf(Error);
      expect(String(thrown), key).not.toContain(sensitiveValue);
    }
  });

  it("enforces the exact chain and prerequisite/target stage policy", () => {
    expect(() =>
      assertTokenOperationContext("TOKEN_SEED_PAYMENT_APPROVE", "AELF", "PREREQUISITE", "workflow-1")
    ).not.toThrow();
    expect(() => assertTokenOperationContext("TOKEN_SEED_PURCHASE", "AELF", "TARGET", "workflow-1")).not.toThrow();
    expect(() => assertTokenOperationContext("TOKEN_SEED_APPROVE", "AELF", "PREREQUISITE", "workflow-2")).not.toThrow();
    expect(() => assertTokenOperationContext("TOKEN_CREATE", "AELF", "TARGET", "workflow-2")).not.toThrow();
    expect(() => assertTokenOperationContext("TOKEN_ISSUE", "tDVV", "TARGET", "workflow-3")).not.toThrow();

    expect(() => assertTokenOperationContext("TOKEN_CREATE", "tDVV", "TARGET", "workflow-2")).toThrow(/AELF/iu);
    expect(() => assertTokenOperationContext("TOKEN_ISSUE", "AELF", "TARGET", "workflow-3")).toThrow(/tDVV/iu);
    expect(() => assertTokenOperationContext("TOKEN_SEED_APPROVE", "AELF", "TARGET", "workflow-2")).toThrow(
      /PREREQUISITE/iu
    );
    expect(() => assertTokenOperationContext("TOKEN_CREATE", "AELF", "PREREQUISITE", "workflow-2")).toThrow(
      /TARGET/iu
    );
  });
});

function validPayloads(): Record<TokenOperationKind, PublicJsonObject> {
  const confirmedSeed = {
    chainId: "AELF",
    purchasePrepareId: "prep_token_seed_purchase",
    purchaseTxId: "tx_token_seed_purchase",
    seedSymbol: "SEED-321",
    tokenSymbol: "AGENT"
  };

  return {
    TOKEN_SEED_PAYMENT_APPROVE: {
      contract: "ELF_MULTI_TOKEN_AELF",
      method: "Approve",
      contractInput: {
        symbol: "ELF",
        spender: "ELF_SYMBOL_REGISTER_AELF",
        amount: "200000000"
      },
      symbol: "ELF",
      spender: "ELF_SYMBOL_REGISTER_AELF",
      amount: "2",
      decimals: 8,
      rawAmount: "200000000",
      maxPayment: "2",
      quoteId,
      quoteExpiresAt,
      contractSetHash: digest
    },
    TOKEN_SEED_PURCHASE: {
      contract: "ELF_SYMBOL_REGISTER_AELF",
      method: "Buy",
      contractInput: {
        symbol: "AGENT",
        issueTo: "ELF_ISSUE_TO_AELF"
      },
      symbol: "AGENT",
      priceSymbol: "ELF",
      paymentAmount: "2",
      paymentDecimals: 8,
      maxPayment: "2",
      issueTo: "ELF_ISSUE_TO_AELF",
      quoteId,
      quotedAt,
      quoteExpiresAt,
      contractSetHash: digest,
      paymentApprovalPrepareId: "prep_token_seed_payment_approve"
    },
    TOKEN_SEED_APPROVE: {
      contract: "ELF_MULTI_TOKEN_AELF",
      method: "Approve",
      contractInput: {
        symbol: "SEED-321",
        spender: "ELF_TOKEN_ADAPTER_AELF",
        amount: "1"
      },
      confirmedSeed,
      spender: "ELF_TOKEN_ADAPTER_AELF",
      maxSeedAmount: "1",
      contractSetHash: digest
    },
    TOKEN_CREATE: {
      contract: "ELF_TOKEN_ADAPTER_AELF",
      method: "CreateToken",
      contractInput: {
        symbol: "AGENT",
        tokenName: "Agent Token",
        seedSymbol: "SEED-321",
        totalSupply: "1000000000000000000",
        decimals: 8,
        owner: "ELF_OWNER_AELF",
        issuer: "ELF_PROXY_ISSUER_AELF",
        isBurnable: true,
        issueChainId: 1_866_392,
        externalInfo: { value: { website: "https://example.invalid/token" } }
      },
      confirmedSeed,
      issueChain: "tDVV",
      contractSetHash: digest
    },
    TOKEN_ISSUE: {
      contract: "ELF_PROXY_ACCOUNT_tDVV",
      method: "ForwardCall",
      contractInput: {
        proxyAccountHash: "c".repeat(64),
        contractAddress: "ELF_MULTI_TOKEN_tDVV",
        methodName: "Issue",
        issueInput: {
          symbol: "AGENT",
          amount: "500000000000000000",
          memo: "Initial bounded issue",
          to: "ELF_RECIPIENT_tDVV"
        }
      },
      confirmedCreate: {
        chainId: "tDVV",
        createPrepareId: "prep_token_create",
        createTxId: "tx_token_create",
        symbol: "AGENT",
        proxyIssuer: "ELF_PROXY_ISSUER_tDVV",
        proxyAccountHash: "c".repeat(64),
        totalSupply: "1000000000000000000"
      },
      maxIssueAmount: "500000000000000000",
      contractSetHash: digest
    }
  };
}
