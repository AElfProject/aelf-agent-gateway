import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildCatalogVerifierApp } from "../../scripts/verify-nyxid-catalog.js";

const contractPath =
  "kitty-specs/12-live-transaction-acceptance-01KZAHY3/contracts/token-lifecycle.openapi.yaml";

const tokenOperations = [
  ["get", "/tokens/seeds/quote", "getAelfTokenSeedQuote"],
  ["post", "/tokens/seeds/purchase/prepare", "prepareAelfTokenSeedPurchase"],
  ["post", "/tokens/seeds/purchase/send", "sendAelfTokenSeedPurchase"],
  ["post", "/tokens/create/prepare", "prepareAelfTokenCreate"],
  ["post", "/tokens/create/send", "sendAelfTokenCreate"],
  ["post", "/tokens/issues/prepare", "prepareAelfTokenIssue"],
  ["post", "/tokens/issues/send", "sendAelfTokenIssue"]
] as const;

const sendPaths = [
  "/tokens/seeds/purchase/send",
  "/tokens/create/send",
  "/tokens/issues/send"
] as const;

describe("Mission 12 curated Token lifecycle OpenAPI contract", () => {
  let app: Awaited<ReturnType<typeof buildCatalogVerifierApp>>;
  let document: OpenApiDocument;

  beforeAll(async () => {
    app = await buildCatalogVerifierApp();
    await app.ready();
    const response = await app.inject({ method: "GET", url: "/openapi.json" });
    expect(response.statusCode).toBe(200);
    document = response.json<OpenApiDocument>();
  });

  afterAll(async () => {
    await app.close();
  });

  it("publishes exactly the seven literal method, path, and operationId tuples", () => {
    const canonical = parse(readFileSync(contractPath, "utf8")) as OpenApiDocument;

    for (const [method, path, operationId] of tokenOperations) {
      expect(document.paths[path]?.[method]?.operationId, `${method.toUpperCase()} ${path}`).toBe(
        operationId
      );
      expect(document.paths[path]?.[method]?.operationId).toBe(
        canonical.paths[path]?.[method]?.operationId
      );
    }

    const generatedTokenOperations = Object.entries(document.paths)
      .filter(([path]) => path.startsWith("/tokens/"))
      .flatMap(([path, pathItem]) =>
        Object.entries(pathItem).map(([method, operation]) => [
          method,
          path,
          operation.operationId
        ])
      );
    expect(generatedTokenOperations).toEqual(tokenOperations);
  });

  it("keeps the provider-verified symbol contract and bounded prepare status codes", () => {
    const quote = requireOperation(document, "get", "/tokens/seeds/quote");
    const symbol = quote.parameters?.find((parameter) => parameter.name === "symbol");
    expect(symbol).toMatchObject({
      in: "query",
      required: true,
      schema: { type: "string", pattern: "^[A-Z]{1,10}$" }
    });

    for (const path of [
      "/tokens/seeds/purchase/prepare",
      "/tokens/create/prepare",
      "/tokens/issues/prepare"
    ] as const) {
      expect(Object.keys(requireOperation(document, "post", path).responses ?? {})).toContain("201");
    }
  });

  it("defines every Token send as strict prepareId-only with durable and in-progress results", () => {
    for (const path of sendPaths) {
      const operation = requireOperation(document, "post", path);
      const schema = operation.requestBody?.content?.["application/json"]?.schema;

      expect(schema, path).toEqual({
        type: "object",
        required: ["prepareId"],
        properties: {
          prepareId: expect.objectContaining({ type: "string", minLength: 1, maxLength: 128 })
        },
        additionalProperties: false
      });
      expect(Object.keys(operation.responses ?? {}).sort()).toEqual(
        expect.arrayContaining(["200", "202"])
      );
    }
  });

  it("publishes identity-free prepare DTOs with a closed summary allowlist", () => {
    const expectedSummaryFields = [
      "allowanceMode",
      "amount",
      "approvedTokenCap",
      "contractSetHash",
      "createPrepareId",
      "deadline",
      "decimals",
      "expectedFee",
      "expectedPrerequisiteCount",
      "isBurnable",
      "issueChain",
      "maximumPayment",
      "maxIssueAmount",
      "paymentAmount",
      "paymentDecimals",
      "priceSymbol",
      "prerequisitePrepareId",
      "projectedExposure",
      "purchasePrepareId",
      "quotedAt",
      "quoteExpiresAt",
      "quoteId",
      "remainingSupply",
      "reserve",
      "seedSymbol",
      "symbol",
      "tokenName",
      "totalSupply"
    ];

    for (const path of [
      "/tokens/seeds/purchase/prepare",
      "/tokens/create/prepare",
      "/tokens/issues/prepare"
    ] as const) {
      const responseSchema = requireResponseSchema(
        requireOperation(document, "post", path),
        "201"
      );
      expect(responseSchema.required).not.toEqual(
        expect.arrayContaining(["walletId", "workflowId"])
      );
      expect(responseSchema.properties).not.toHaveProperty("walletId");
      expect(responseSchema.properties).not.toHaveProperty("workflowId");

      const summary = responseSchema.properties?.preview?.properties?.summary;
      expect(summary?.additionalProperties).toBe(false);
      expect(Object.keys(summary?.properties ?? {}).sort()).toEqual(
        [...expectedSummaryFields].sort()
      );
      expect(JSON.stringify(responseSchema)).not.toMatch(
        /walletId|workflowId|owner|issuer|recipient|proxyIssuer|proxyAccount|spender|issueTo|fromAddress|toAddress/iu
      );
    }
  });

  it("exposes no generic provider, raw transaction, approval shortcut, or mutable send field", () => {
    const serializedTokenSurface = JSON.stringify(
      Object.fromEntries(
        Object.entries(document.paths).filter(([path]) => path.startsWith("/tokens/"))
      )
    );
    const operationIds = tokenOperations.map(([, , operationId]) => operationId);

    expect(operationIds).not.toEqual(
      expect.arrayContaining([
        "approveAelfTokenSpender",
        "callAelfTokenContract",
        "dispatchAelfTokenProvider",
        "sendAelfRawTransaction",
        "signAelfTokenTransaction"
      ])
    );
    for (const forbiddenField of [
      "provider",
      "methodName",
      "contractAddress",
      "args",
      "params",
      "signedTransaction",
      "rawTransaction",
      "privateKey",
      "mnemonic",
      "approvalDecision"
    ]) {
      for (const path of sendPaths) {
        const schema = requireOperation(document, "post", path).requestBody?.content?.[
          "application/json"
        ]?.schema;
        expect(schema?.properties).not.toHaveProperty(forbiddenField);
      }
    }
    expect(serializedTokenSurface).not.toMatch(
      /rawAelf|providerPayload|signedTransaction|privateKey|mnemonic|keystore/iu
    );
  });
});

interface OpenApiSchema {
  type?: string;
  required?: string[];
  properties?: Record<string, OpenApiSchema>;
  additionalProperties?: boolean;
  minLength?: number;
  maxLength?: number;
}

interface OpenApiParameter {
  name?: string;
  in?: string;
  required?: boolean;
  schema?: OpenApiSchema & { pattern?: string };
}

interface OpenApiOperation {
  operationId?: string;
  parameters?: OpenApiParameter[];
  requestBody?: { content?: { "application/json"?: { schema?: OpenApiSchema } } };
  responses?: Record<string, {
    content?: { "application/json"?: { schema?: OpenApiSchema } };
  }>;
}

function requireResponseSchema(
  operation: OpenApiOperation,
  status: string
): OpenApiSchema {
  const schema = operation.responses?.[status]?.content?.["application/json"]?.schema;
  if (schema === undefined) throw new Error(`Missing ${status} JSON response schema`);
  return schema;
}

interface OpenApiDocument {
  paths: Record<string, Record<string, OpenApiOperation>>;
}

function requireOperation(
  document: OpenApiDocument,
  method: string,
  path: string
): OpenApiOperation {
  const operation = document.paths[path]?.[method];
  if (operation === undefined) {
    throw new Error(`Missing ${method.toUpperCase()} ${path}`);
  }
  return operation;
}
