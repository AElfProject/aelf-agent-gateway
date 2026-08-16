import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { allGovernedApprovalOperations } from "../../src/domain/approval-projection.js";
import {
  nyxIdForbiddenOperationIds,
  nyxIdV030RequiredCatalogOperations,
  validateNyxIdCatalogContract
} from "../../src/domain/nyxid-catalog-contract.js";

const CONTRACT_PATH =
  "kitty-specs/1-nyxid-aelf-wallet-gateway-01KX0Q5W/contracts/aelf-wallet-gateway.openapi.yaml";

describe("OpenAPI contract boundary: NyxID discovers implemented routes by stable operationId", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("serves valid OpenAPI 3.1 JSON with operationIds matching the canonical contract", async () => {
    const canonical = parse(readFileSync(CONTRACT_PATH, "utf8"));
    const response = await app.inject({ method: "GET", url: "/openapi.json" });

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("application/json");

    const document = response.json();
    const actualOperationIds = nyxIdV030RequiredCatalogOperations.map((operation) => {
      return document.paths[operation.path][operation.method].operationId;
    });

    expect(document.openapi).toBe("3.1.0");
    expect(document.info.title).toBe("aelf Agent Gateway");
    expect(actualOperationIds).toEqual(nyxIdV030RequiredCatalogOperations.map((operation) => operation.operationId));

    for (const operation of nyxIdV030RequiredCatalogOperations) {
      const canonicalOperation = canonical.paths[operation.path]?.[operation.method];
      if (canonicalOperation !== undefined) {
        expect(document.paths[operation.path][operation.method].operationId).toBe(canonicalOperation.operationId);
      }
    }
  });

  it("completes the OpenAPI response without re-entering the error handler", async () => {
    const isolatedApp = await buildApp();
    let responseError: Error | undefined;
    isolatedApp.addHook("onError", async (_request, _reply, error) => {
      responseError = error;
    });

    try {
      await isolatedApp.ready();
      const response = await isolatedApp.inject({ method: "GET", url: "/openapi.json" });

      expect(response.statusCode).toBe(200);
      expect(responseError).toBeUndefined();
    } finally {
      await isolatedApp.close();
    }
  });

  it("serves Swagger UI without forcing HTTP deployments to upgrade same-port assets", async () => {
    const response = await app.inject({ method: "GET", url: "/docs" });
    const contentSecurityPolicy = response.headers["content-security-policy"];

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/html");
    expect(contentSecurityPolicy).toContain("default-src 'self'");
    expect(contentSecurityPolicy).not.toContain("upgrade-insecure-requests");
    expect(response.body).toContain("/docs/static/swagger-ui-bundle.js");
  });

  it("satisfies the NyxID catalog drift contract for required and forbidden operationIds", async () => {
    const response = await app.inject({ method: "GET", url: "/openapi.json" });
    const result = validateNyxIdCatalogContract(response.json());

    expect(result).toMatchObject({
      valid: true,
      missingRequiredOperationIds: [],
      unexpectedForbiddenOperationIds: [],
      duplicateOperationIds: [],
      unsafeSendAelfTransferReasons: [],
      unsafeSendAelfContractWriteReasons: [],
      unsafeSendAelfCaRecoverReasons: [],
      unsafeSendAelfGuardianMutationReasons: [],
      unsafeDomainSendReasons: []
    });
  });

  it("keeps listAelfAuditEvents aligned with the canonical admin audit contract", async () => {
    const canonical = parse(readFileSync(CONTRACT_PATH, "utf8"));
    const response = await app.inject({ method: "GET", url: "/openapi.json" });
    const document = response.json();
    const generated = document.paths["/admin/audit-events"].get;
    const expected = canonical.paths["/admin/audit-events"].get;

    expect(generated.tags).toEqual(expected.tags);
    expect(generated.operationId).toBe(expected.operationId);
    expect(generated.parameters[0]).toMatchObject({
      name: expected.parameters[0].name,
      in: expected.parameters[0].in,
      schema: expected.parameters[0].schema
    });
    expect(generated.responses["200"].content["application/json"].schema).toEqual(
      expected.responses["200"].content["application/json"].schema
    );
    expect(document.components.schemas.AuditEventPublic).toEqual(canonical.components.schemas.AuditEventPublic);
  });

  it("documents the shared error envelope with traceId for generated routes", async () => {
    const response = await app.inject({ method: "GET", url: "/openapi.json" });
    const document = response.json();

    expect(document.components.schemas.ErrorEnvelope.required).toEqual(["ok", "traceId", "error"]);
    expect(document.components.schemas.ErrorEnvelope.properties.error.required).toEqual([
      "code",
      "message",
      "retriable"
    ]);
  });

  it("adds only optional sanitized provider progress to approval responses", async () => {
    const response = await app.inject({ method: "GET", url: "/openapi.json" });
    const document = response.json();
    const approvalSchema = document.paths["/approvals/{approvalId}"].get.responses["200"]
      .content["application/json"].schema;

    expect(approvalSchema.required).toEqual(["approvalId", "prepareId", "status", "expiresAt", "summary"]);
    expect(approvalSchema.properties.provider).toEqual({ type: "string", enum: ["LOCAL", "NYXID"] });
    expect(approvalSchema.properties.deliveryStatus.enum).toEqual([
      "QUEUED",
      "CLAIMED",
      "RETRY_WAIT",
      "DELIVERED",
      "AMBIGUOUS",
      "FAILED_TERMINAL"
    ]);
    expect(approvalSchema.properties.externalExpiresAt).toMatchObject({ type: "string", format: "date-time" });
    expect(approvalSchema.properties.approvalUrl).toMatchObject({ type: "string", format: "uri" });
    for (const forbidden of ["nyxRequestId", "ownerNyxUserId", "accessToken", "refreshToken", "deviceToken"]) {
      expect(JSON.stringify(approvalSchema)).not.toContain(forbidden);
    }
  });

  it("publishes the exact closed operation set for projected approval summaries", async () => {
    const response = await app.inject({ method: "GET", url: "/openapi.json" });
    const document = response.json();
    const approvalSchema = document.paths["/approvals/{approvalId}"].get.responses["200"]
      .content["application/json"].schema;
    const projectionSchema = approvalSchema.properties.summary.oneOf.find(
      (candidate: Record<string, any>) => candidate.required?.includes("version") === true
    );
    const specializedOperations = new Set([
      "TRANSFER",
      "CONTRACT_WRITE",
      "CA_RECOVER",
      "CA_GUARDIAN_MUTATION"
    ]);
    const projectedOperations = allGovernedApprovalOperations.filter(
      (operation) => !specializedOperations.has(operation)
    );

    expect(projectionSchema?.properties.operation.enum).toEqual(projectedOperations);
    expect(projectedOperations).toHaveLength(19);
    expect(projectionSchema?.properties.operation.enum).toEqual(expect.arrayContaining([
      "DAO_CREATE",
      "NFT_SEED_PAYMENT_APPROVE",
      "TOKEN_SEED_PAYMENT_APPROVE",
      "TOKEN_SEED_PURCHASE",
      "TOKEN_SEED_APPROVE",
      "TOKEN_CREATE",
      "TOKEN_ISSUE"
    ]));
    expect(projectionSchema?.properties.operation.enum).not.toContain("UNKNOWN_OPERATION");
  });

  it("declares bearer security for the protected chains operation", async () => {
    const response = await app.inject({ method: "GET", url: "/openapi.json" });
    const document = response.json();

    expect(document.paths["/chains"].get.security).toEqual([{ GatewayBearerAuth: [] }]);
  });

  it("keeps signer secrets and raw Portkey operations out of the agent-facing OpenAPI surface", async () => {
    const response = await app.inject({ method: "GET", url: "/openapi.json" });
    const document = response.json();
    const operations = Object.values(document.paths).flatMap((pathItem) =>
      Object.values(pathItem as Record<string, { operationId?: string }>).map((operation) => operation.operationId)
    );
    const sendBodySchema =
      document.paths["/transfers/send"].post.requestBody.content["application/json"].schema;
    const serializedRequestSchemas = JSON.stringify(
      Object.values(document.paths).flatMap((pathItem) =>
        Object.values(pathItem as Record<string, { requestBody?: unknown }>).map((operation) => operation.requestBody)
      )
    );

    expect(operations).not.toEqual(expect.arrayContaining([...nyxIdForbiddenOperationIds]));
    expect(sendBodySchema).toMatchObject({
      required: ["prepareId"],
      additionalProperties: false
    });
    expect(Object.keys(sendBodySchema.properties)).toEqual(["prepareId"]);
    for (const forbiddenField of ["privateKey", "mnemonic", "walletPassword", "rawKeystore", "keystore"]) {
      expect(serializedRequestSchemas).not.toContain(forbiddenField);
    }
  });

  it("keeps local HTML UI operationIds out of the agent-facing OpenAPI surface", async () => {
    const response = await app.inject({ method: "GET", url: "/openapi.json" });
    const document = response.json();
    const operations = Object.values(document.paths).flatMap((pathItem) =>
      Object.values(pathItem as Record<string, { operationId?: string }>).map((operation) => operation.operationId)
    );

    expect(operations).not.toEqual(
      expect.arrayContaining([
        "getAelfApprovalPage",
        "decideAelfApprovalFromPage",
        "getAelfAuditDashboard",
        "renderAelfApprovalUi",
        "renderAelfAuditUi",
        "portkeyCaForwardCall",
        "portkeyCaRecover",
        "rawPortkeyCaGuardianMutation",
        "portkeyCaImport",
        "portkeyCaExport"
      ])
    );
    expect(document.paths["/approvals/{approvalId}/decision"]?.post?.operationId).toBeUndefined();
    expect(document.paths["/admin/audit-dashboard"]?.get?.operationId).toBeUndefined();
  });

  it("publishes contract write prepare/send with immutable send body", async () => {
    const response = await app.inject({ method: "GET", url: "/openapi.json" });
    const document = response.json();
    const prepare = document.paths["/contracts/write/prepare"].post;
    const send = document.paths["/contracts/write/send"].post;
    const sendBodySchema = send.requestBody.content["application/json"].schema;

    expect(prepare.operationId).toBe("prepareAelfContractWrite");
    expect(send.operationId).toBe("sendAelfContractWrite");
    expect(sendBodySchema).toMatchObject({
      required: ["prepareId"],
      additionalProperties: false
    });
    expect(Object.keys(sendBodySchema.properties)).toEqual(["prepareId"]);
  });

  it("publishes curated CA prepare/send operations with immutable send bodies", async () => {
    const response = await app.inject({ method: "GET", url: "/openapi.json" });
    const document = response.json();
    const recoverPrepare = document.paths["/ca/recover/prepare"].post;
    const recoverSend = document.paths["/ca/recover/send"].post;
    const guardianPrepare = document.paths["/ca/guardians/prepare"].post;
    const guardianSend = document.paths["/ca/guardians/send"].post;

    expect(recoverPrepare.operationId).toBe("prepareAelfCaRecover");
    expect(recoverSend.operationId).toBe("sendAelfCaRecover");
    expect(guardianPrepare.operationId).toBe("prepareAelfGuardianMutation");
    expect(guardianSend.operationId).toBe("sendAelfGuardianMutation");
    for (const send of [recoverSend, guardianSend]) {
      const sendBodySchema = send.requestBody.content["application/json"].schema;
      expect(sendBodySchema).toMatchObject({
        required: ["prepareId"],
        additionalProperties: false
      });
      expect(Object.keys(sendBodySchema.properties)).toEqual(["prepareId"]);
    }
  });

  it("publishes every governed domain send with a prepareId-only body", async () => {
    const response = await app.inject({ method: "GET", url: "/openapi.json" });
    const document = response.json();
    const sendPaths = [
      "/defi/awaken/swaps/send",
      "/dao/proposals/send",
      "/dao/votes/send",
      "/nfts/collections/send",
      "/nfts/items/send",
      "/nfts/listings/send",
      "/nfts/purchases/send",
      "/nfts/transfers/send"
    ];

    for (const path of sendPaths) {
      const schema = document.paths[path].post.requestBody.content["application/json"].schema;
      expect(schema.required).toEqual(["prepareId"]);
      expect(Object.keys(schema.properties)).toEqual(["prepareId"]);
      expect(schema.additionalProperties).toBe(false);
    }
  });

  it("requires one bounded idempotency key on every prepare operation", async () => {
    const response = await app.inject({ method: "GET", url: "/openapi.json" });
    const document = response.json();
    const preparePaths = [
      "/transfers/prepare",
      "/contracts/write/prepare",
      "/ca/recover/prepare",
      "/ca/guardians/prepare",
      "/defi/awaken/swaps/prepare",
      "/dao/proposals/prepare",
      "/dao/votes/prepare",
      "/nfts/collections/prepare",
      "/nfts/items/prepare",
      "/nfts/listings/prepare",
      "/nfts/purchases/prepare",
      "/nfts/transfers/prepare"
    ];

    for (const path of preparePaths) {
      const bodySchema = document.paths[path].post.requestBody.content["application/json"].schema;
      const variants = bodySchema.oneOf ?? bodySchema.anyOf ?? [bodySchema];
      for (const variant of variants) {
        expect(variant.required).toContain("idempotencyKey");
        expect(variant.properties.idempotencyKey).toMatchObject({
          type: "string",
          minLength: 8,
          maxLength: 128,
          pattern: "^[\\x21-\\x7e]+$"
        });
      }
    }
  });

  it("publishes Mission 8 read-only and bounded audit export operations", async () => {
    const response = await app.inject({ method: "GET", url: "/openapi.json" });
    const document = response.json();

    expect(document.paths["/wallets/{walletId}/active"].post.operationId).toBe("setAelfActiveWallet");
    expect(document.paths["/wallets/{walletId}/tokens"].get.operationId).toBe("getAelfTokenList");
    expect(document.paths["/explorer/blocks/{blockId}"].get.operationId).toBe("getAelfscanBlockDetail");
    expect(document.paths["/explorer/statistics"].get.operationId).toBe("getAelfscanStatistics");
    expect(document.paths["/explorer/tokens/{tokenId}"].get.operationId).toBe("getAelfscanTokenDetail");
    expect(document.paths["/explorer/nfts/{collection}/{tokenId}"].get.operationId).toBe("getAelfscanNftDetail");
    expect(document.paths["/explorer/contracts/{contractAddress}/events"].get.operationId).toBe(
      "listAelfscanContractEvents"
    );
    expect(document.paths["/admin/audit-events/export"].get.operationId).toBe("exportAelfAuditEvents");
    expect(document.paths["/admin/audit-events/export"].get.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "format",
          in: "query",
          required: true
        }),
        expect.objectContaining({
          name: "limit",
          in: "query"
        })
      ])
    );
  });
});
