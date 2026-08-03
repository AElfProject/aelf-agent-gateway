import { describe, expect, it } from "vitest";
import {
  ContractAllowlistPolicyError,
  assertContractAllowlistRequest,
  findContractAllowlistEntry,
  isApproveLikeMethod,
  parseContractAllowlistJson
} from "../../src/domain/contract-allowlist.js";
import { loadGatewayPolicyConfig } from "../../src/config/policy.js";

const allowlistJson = JSON.stringify([
  {
    chainId: "AELF",
    contractAddress: " ELF_CONTRACT_ALLOWED_AELF ",
    methodName: "GetBalance",
    methodType: "view",
    riskLevel: "LOW"
  },
  {
    chainId: "AELF",
    contractAddress: "ELF_CONTRACT_ALLOWED_AELF",
    methodName: "Transfer",
    methodType: "write",
    riskLevel: "HIGH"
  },
  {
    chainId: "tDVV",
    contractAddress: "ELF_TOKEN_CONTRACT_tDVV",
    methodName: "Approve",
    methodType: "approve",
    riskLevel: "CRITICAL",
    approveCapRaw: "1000000000"
  }
]);

describe("contract allowlist policy", () => {
  it("parses valid view, write, and approve entries from structured policy config", () => {
    const policy = loadGatewayPolicyConfig({
      CONTRACT_ALLOWLIST_JSON: allowlistJson
    });

    expect(policy.contractAllowlist).toEqual([
      {
        chainId: "AELF",
        contractAddress: "ELF_CONTRACT_ALLOWED_AELF",
        methodName: "GetBalance",
        methodType: "view",
        riskLevel: "LOW"
      },
      {
        chainId: "AELF",
        contractAddress: "ELF_CONTRACT_ALLOWED_AELF",
        methodName: "Transfer",
        methodType: "write",
        riskLevel: "HIGH"
      },
      {
        chainId: "tDVV",
        contractAddress: "ELF_TOKEN_CONTRACT_tDVV",
        methodName: "Approve",
        methodType: "approve",
        riskLevel: "CRITICAL",
        approveCapRaw: "1000000000"
      }
    ]);
  });

  it("rejects malformed JSON before any contract provider can be configured", () => {
    expect(() =>
      loadGatewayPolicyConfig({
        CONTRACT_ALLOWLIST_JSON: "{not-json"
      })
    ).toThrow(/Invalid gateway policy configuration: CONTRACT_ALLOWLIST_JSON: malformed JSON/u);
  });

  it("rejects wildcard and ambiguous allowlist entries", () => {
    expectContractAllowlistError(
      () =>
        parseContractAllowlistJson(
          JSON.stringify([
            {
              chainId: "*",
              contractAddress: "ELF_CONTRACT_ALLOWED_AELF",
              methodName: "Transfer",
              methodType: "write",
              riskLevel: "HIGH"
            }
          ])
        ),
      "CONTRACT_ALLOWLIST_WILDCARD"
    );

    expectContractAllowlistError(
      () =>
        parseContractAllowlistJson(
          JSON.stringify([
            {
              chainId: "AELF",
              contractAddress: "*",
              methodName: "Transfer",
              methodType: "write",
              riskLevel: "HIGH"
            }
          ])
        ),
      "CONTRACT_ALLOWLIST_WILDCARD"
    );

    expectContractAllowlistError(
      () =>
        parseContractAllowlistJson(
          JSON.stringify([
            {
              chainId: "AELF",
              contractAddress: "ELF_CONTRACT_ALLOWED_AELF",
              methodName: "*",
              methodType: "write",
              riskLevel: "HIGH"
            }
          ])
        ),
      "CONTRACT_ALLOWLIST_WILDCARD"
    );

    expectContractAllowlistError(
      () =>
        parseContractAllowlistJson(
          JSON.stringify([
            {
              chainId: "AELF",
              contractAddress: "ELF_CONTRACT_ALLOWED_AELF",
              methodName: "Transfer",
              methodType: "write",
              riskLevel: "HIGH"
            },
            {
              chainId: "AELF",
              contractAddress: "ELF_CONTRACT_ALLOWED_AELF",
              methodName: "Transfer",
              methodType: "approve",
              riskLevel: "CRITICAL",
              approveCapRaw: "100"
            }
          ])
        ),
      "CONTRACT_ALLOWLIST_AMBIGUOUS"
    );
  });

  it("matches chain, contract, method, and method type exactly after canonical normalization", () => {
    const entries = parseContractAllowlistJson(allowlistJson);

    expect(
      findContractAllowlistEntry(entries, {
        chainId: "AELF",
        contractAddress: " ELF_CONTRACT_ALLOWED_AELF ",
        methodName: " GetBalance ",
        methodType: "view"
      })
    ).toMatchObject({
      chainId: "AELF",
      contractAddress: "ELF_CONTRACT_ALLOWED_AELF",
      methodName: "GetBalance",
      methodType: "view"
    });

    expect(
      findContractAllowlistEntry(entries, {
        chainId: "tDVV",
        contractAddress: "ELF_CONTRACT_ALLOWED_AELF",
        methodName: "GetBalance",
        methodType: "view"
      })
    ).toBeUndefined();
    expect(
      findContractAllowlistEntry(entries, {
        chainId: "AELF",
        contractAddress: "ELF_CONTRACT_ALLOWED_AELF",
        methodName: "getbalance",
        methodType: "view"
      })
    ).toBeUndefined();
    expect(
      findContractAllowlistEntry(entries, {
        chainId: "AELF",
        contractAddress: "ELF_CONTRACT_ALLOWED_AELF",
        methodName: "GetBalance",
        methodType: "write"
      })
    ).toBeUndefined();
  });

  it("requires caps for approve-like methods even when configured as write methods", () => {
    expect(isApproveLikeMethod("SetAllowance")).toBe(true);
    expect(isApproveLikeMethod("AuthorizeSpender")).toBe(true);

    expectContractAllowlistError(
      () =>
        parseContractAllowlistJson(
          JSON.stringify([
            {
              chainId: "AELF",
              contractAddress: "ELF_TOKEN_CONTRACT_AELF",
              methodName: "SetAllowance",
              methodType: "write",
              riskLevel: "CRITICAL"
            }
          ])
        ),
      "APPROVE_CAP_REQUIRED"
    );
  });

  it("rejects approve-like requests that are missing cap or exceed the configured cap", () => {
    expectContractAllowlistError(
      () =>
        parseContractAllowlistJson(
          JSON.stringify([
            {
              chainId: "AELF",
              contractAddress: "ELF_TOKEN_CONTRACT_AELF",
              methodName: "Approve",
              methodType: "approve",
              riskLevel: "CRITICAL"
            }
          ])
        ),
      "APPROVE_CAP_REQUIRED"
    );

    const entries = parseContractAllowlistJson(
      JSON.stringify([
        {
          chainId: "AELF",
          contractAddress: "ELF_TOKEN_CONTRACT_AELF",
          methodName: "Approve",
          methodType: "approve",
          riskLevel: "CRITICAL",
          approveCapRaw: "100"
        }
      ])
    );

    expectContractAllowlistError(
      () =>
        assertContractAllowlistRequest(entries, {
          chainId: "AELF",
          contractAddress: "ELF_TOKEN_CONTRACT_AELF",
          methodName: "Approve",
          methodType: "approve",
          params: { amount: "101" }
        }),
      "APPROVE_CAP_EXCEEDED"
    );
  });

  it("allows valid approve requests within cap", () => {
    const entries = parseContractAllowlistJson(allowlistJson);

    expect(
      assertContractAllowlistRequest(entries, {
        chainId: "tDVV",
        contractAddress: "ELF_TOKEN_CONTRACT_tDVV",
        methodName: "Approve",
        methodType: "approve",
        params: { amount: "1000000000" }
      })
    ).toMatchObject({
      chainId: "tDVV",
      contractAddress: "ELF_TOKEN_CONTRACT_tDVV",
      methodName: "Approve",
      methodType: "approve"
    });
  });

  it("enforces params schema before contract writes are accepted", () => {
    const entries = parseContractAllowlistJson(
      JSON.stringify([
        {
          chainId: "AELF",
          contractAddress: "ELF_CONTRACT_ALLOWED_AELF",
          methodName: "Transfer",
          methodType: "write",
          riskLevel: "HIGH",
          paramsSchema: {
            type: "object",
            required: ["amount", "to"],
            properties: {
              amount: { type: "string" },
              to: { type: "string" }
            },
            additionalProperties: false
          }
        }
      ])
    );

    expect(
      assertContractAllowlistRequest(entries, {
        chainId: "AELF",
        contractAddress: "ELF_CONTRACT_ALLOWED_AELF",
        methodName: "Transfer",
        methodType: "write",
        params: { amount: "10", to: "ELF_RECEIVER_AELF" }
      })
    ).toMatchObject({
      chainId: "AELF",
      contractAddress: "ELF_CONTRACT_ALLOWED_AELF",
      methodName: "Transfer",
      methodType: "write"
    });
    expectContractAllowlistError(
      () =>
        assertContractAllowlistRequest(entries, {
          chainId: "AELF",
          contractAddress: "ELF_CONTRACT_ALLOWED_AELF",
          methodName: "Transfer",
          methodType: "write",
          params: { attackerField: true }
        }),
      "CONTRACT_PARAMS_INVALID"
    );
    expectContractAllowlistError(
      () =>
        assertContractAllowlistRequest(entries, {
          chainId: "AELF",
          contractAddress: "ELF_CONTRACT_ALLOWED_AELF",
          methodName: "Transfer",
          methodType: "write",
          params: { amount: "10" }
        }),
      "CONTRACT_PARAMS_INVALID"
    );
    expectContractAllowlistError(
      () =>
        assertContractAllowlistRequest(entries, {
          chainId: "AELF",
          contractAddress: "ELF_CONTRACT_ALLOWED_AELF",
          methodName: "Transfer",
          methodType: "write",
          params: { amount: 10, to: "ELF_RECEIVER_AELF" }
        }),
      "CONTRACT_PARAMS_INVALID"
    );
  });

  it("treats missing or blank allowlist configuration as empty", () => {
    expect(parseContractAllowlistJson(undefined)).toEqual([]);
    expect(parseContractAllowlistJson("   ")).toEqual([]);
    expectContractAllowlistError(() => parseContractAllowlistJson("{}"), "CONTRACT_ALLOWLIST_INVALID");
  });

  it.each([
    [null, "entry must be an object"],
    [{ chainId: 1 }, "chainId must be a string"],
    [{ chainId: " " }, "chainId must not be empty"],
    [{ chainId: "OTHER" }, "chainId must be one of"],
    [{ chainId: "AELF", contractAddress: 1 }, "contractAddress must be a string"],
    [{ chainId: "AELF", contractAddress: "ADDRESS123", methodName: " " }, "methodName must not be empty"],
    [
      { chainId: "AELF", contractAddress: "ADDRESS123", methodName: "Read", methodType: "other" },
      "methodType must be one of"
    ],
    [
      {
        chainId: "AELF",
        contractAddress: "ADDRESS123",
        methodName: "Read",
        methodType: "view",
        riskLevel: "OTHER"
      },
      "riskLevel must be one of"
    ]
  ])("rejects malformed structured entry %#", (partial, message) => {
    expect(() => parseContractAllowlistJson(JSON.stringify([partial]))).toThrow(message);
  });

  it.each([
    ["paramsSchema", []],
    ["approveCapRaw", 100],
    ["approveCapRaw", "0"],
    ["approveCapRaw", "01"],
    ["approveCapHuman", false],
    ["approveCapHuman", "0"],
    ["approveCapHuman", "1."],
    ["description", 7],
    ["description", " "]
  ])("rejects invalid optional field %s=%j", (field, value) => {
    expectContractAllowlistError(
      () =>
        parseContractAllowlistJson(
          JSON.stringify([
            {
              chainId: "AELF",
              contractAddress: "ADDRESS123",
              methodName: "Transfer",
              methodType: "write",
              riskLevel: "HIGH",
              [field]: value
            }
          ])
        ),
      "CONTRACT_ALLOWLIST_INVALID"
    );
  });

  it("recognizes every approve-like method family and rejects ordinary transfer names", () => {
    for (const method of ["APPROVE", "set_allowance", "Authorize-Spender", "Authorization", "Permit Token"]) {
      expect(isApproveLikeMethod(method)).toBe(true);
    }
    expect(isApproveLikeMethod("Transfer")).toBe(false);
  });

  it.each([
    ["array", [], "not-array"],
    ["boolean", true, "true"],
    ["integer", 3, 3.5],
    ["number", 3.5, Number.POSITIVE_INFINITY],
    ["object", { nested: true }, []],
    ["string", "value", 1]
  ] as const)("validates JSON schema type %s", (type, validValue, invalidValue) => {
    const entries = schemaEntries({ type: "object", properties: { value: { type } } });
    expect(
      assertContractAllowlistRequest(entries, schemaRequest({ value: validValue }))
    ).toMatchObject({ methodName: "SetValue" });
    expectContractAllowlistError(
      () => assertContractAllowlistRequest(entries, schemaRequest({ value: invalidValue })),
      "CONTRACT_PARAMS_INVALID"
    );
  });

  it.each([
    [{ type: "string" }, { value: "ok" }],
    [{ type: "object", required: "value" }, { value: "ok" }],
    [{ type: "object", required: [""] }, { value: "ok" }],
    [{ type: "object", properties: [] }, { value: "ok" }],
    [{ type: "object", properties: { value: "string" } }, { value: "ok" }],
    [{ type: "object", properties: { value: { type: ["string"] } } }, { value: "ok" }],
    [{ type: "object", properties: { value: { type: "unknown" } } }, { value: "ok" }]
  ])("rejects unsupported params schema %#", (schema, params) => {
    expectContractAllowlistError(
      () => assertContractAllowlistRequest(schemaEntries(schema), schemaRequest(params)),
      "CONTRACT_PARAMS_INVALID"
    );
  });

  it("accepts unconstrained schemas and defaults missing params to an empty object", () => {
    expect(assertContractAllowlistRequest(schemaEntries({}), schemaRequest(undefined))).toMatchObject({
      methodName: "SetValue"
    });
    expect(
      assertContractAllowlistRequest(
        schemaEntries({ type: "object", properties: { value: {} } }),
        schemaRequest({ value: Symbol("opaque") })
      )
    ).toMatchObject({ methodName: "SetValue" });
  });

  it("resolves raw and human approve caps from explicit fields and fallback params", () => {
    const rawEntries = approveEntries({ approveCapRaw: "100" });
    for (const request of [
      { approveAmountRaw: " 100 " },
      { params: { rawAmount: "99" } },
      { params: { allowance: "98" } },
      { params: { value: "97" } }
    ]) {
      expect(assertContractAllowlistRequest(rawEntries, approveRequest(request))).toMatchObject({
        approveCapRaw: "100"
      });
    }

    const humanEntries = approveEntries({ approveCapHuman: "1.50" });
    for (const request of [
      { approveAmountHuman: "1.5" },
      { params: { humanAmount: "1.49" } },
      { params: { amountHuman: "0.50" } }
    ]) {
      expect(assertContractAllowlistRequest(humanEntries, approveRequest(request))).toMatchObject({
        approveCapHuman: "1.50"
      });
    }
    expectContractAllowlistError(
      () => assertContractAllowlistRequest(humanEntries, approveRequest({ approveAmountHuman: "1.5001" })),
      "APPROVE_CAP_EXCEEDED"
    );
    expectContractAllowlistError(
      () => assertContractAllowlistRequest(rawEntries, approveRequest({ params: { amount: 100 } })),
      "APPROVE_CAP_AMOUNT_REQUIRED"
    );
  });
});

function expectContractAllowlistError(action: () => unknown, code: ContractAllowlistPolicyError["code"]): void {
  try {
    action();
    throw new Error(`Expected ${code}`);
  } catch (error) {
    expect(error).toBeInstanceOf(ContractAllowlistPolicyError);
    expect((error as ContractAllowlistPolicyError).code).toBe(code);
  }
}

function schemaEntries(schema: Record<string, unknown>) {
  return parseContractAllowlistJson(
    JSON.stringify([
      {
        chainId: "AELF",
        contractAddress: "ADDRESS123",
        methodName: "SetValue",
        methodType: "write",
        riskLevel: "HIGH",
        paramsSchema: schema
      }
    ])
  );
}

function schemaRequest(params: Record<string, unknown> | undefined) {
  return {
    chainId: "AELF" as const,
    contractAddress: "ADDRESS123",
    methodName: "SetValue",
    methodType: "write" as const,
    ...(params === undefined ? {} : { params })
  };
}

function approveEntries(cap: { approveCapRaw?: string; approveCapHuman?: string }) {
  return parseContractAllowlistJson(
    JSON.stringify([
      {
        chainId: "AELF",
        contractAddress: "TOKENADDRESS123",
        methodName: "Approve",
        methodType: "approve",
        riskLevel: "CRITICAL",
        ...cap
      }
    ])
  );
}

function approveRequest(input: {
  params?: Record<string, unknown>;
  approveAmountRaw?: string;
  approveAmountHuman?: string;
}) {
  return {
    chainId: "AELF" as const,
    contractAddress: "TOKENADDRESS123",
    methodName: "Approve",
    methodType: "approve" as const,
    ...input
  };
}
