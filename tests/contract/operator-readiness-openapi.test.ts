import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import {
  nyxIdRequiredOperationIds,
  validateNyxIdCatalogContract
} from "../../src/domain/nyxid-catalog-contract.js";

describe("OpenAPI contract boundary: operator readiness", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    app = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8787,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: "test-gateway-token"
      }
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("publishes a secured admin-only readiness endpoint in the exact NyxID catalog", async () => {
    const response = await app.inject({ method: "GET", url: "/openapi.json" });
    const document = response.json();
    const operation = document.paths["/admin/operator-readiness"].get;
    const catalogResult = validateNyxIdCatalogContract(document);

    expect(response.statusCode).toBe(200);
    expect(operation).toMatchObject({
      tags: ["admin"],
      operationId: "getAelfOperatorReadiness",
      security: [{ GatewayBearerAuth: [] }]
    });
    expect(operation.responses["200"].content["application/json"].schema.required).toEqual([
      "ok",
      "traceId",
      "generatedAt",
      "status",
      "storage",
      "audit",
      "approvals",
      "approvalProvider",
      "poller",
      "catalog",
      "writeMode",
      "worker",
      "eoa",
      "ca",
      "nodes",
      "aelfscan",
      "identity",
      "dispatch",
      "token",
      "domainProviders"
    ]);
    expect(operation.responses["200"].content["application/json"].schema.properties.storage.required).toEqual([
      "backend",
      "status",
      "ready",
      "migrationStatus"
    ]);
    expect(operation.responses["200"].content["application/json"].schema.properties.catalog.required).toEqual([
      "status",
      "requiredOperationIds",
      "forbiddenOperationIdsPresent",
      "requiredOperationCount",
      "forbiddenOperationCount",
      "operatorOperationIds",
      "operatorOperationsInRequiredCatalog"
    ]);
    expect(
      operation.responses["200"].content["application/json"].schema.properties.domainProviders.required
    ).toEqual(["awaken", "tomorrowDao", "eforest"]);
    const tokenReadiness =
      operation.responses["200"].content["application/json"].schema.properties.token;
    expect(tokenReadiness).toMatchObject({
      required: ["status", "quote", "contracts"],
      additionalProperties: false,
      properties: {
        status: { enum: ["ready", "degraded", "disabled"] },
        quote: {
          required: ["status"],
          additionalProperties: false,
          properties: {
            status: { enum: ["missing", "fresh", "stale", "expired", "unknown"] }
          }
        },
        contracts: {
          required: ["status"],
          additionalProperties: false,
          properties: { status: { enum: ["ready", "incomplete"] } }
        }
      }
    });
    const serializedTokenReadiness = JSON.stringify(tokenReadiness).toLowerCase();
    for (const forbidden of [
      "symbol",
      "quoteid",
      "contractsethash",
      "provider",
      "raw",
      "address",
      "path",
      "url"
    ]) {
      expect(serializedTokenReadiness).not.toContain(forbidden);
    }
    const approvalProvider =
      operation.responses["200"].content["application/json"].schema.properties.approvalProvider;
    expect(approvalProvider.required).toEqual([
      "provider",
      "status",
      "readOnlyReady",
      "writeReady",
      "session",
      "push",
      "worker",
      "poller",
      "queue",
      "remediationCodes"
    ]);
    expect(approvalProvider.additionalProperties).toBe(false);
    const serializedApprovalSchema = JSON.stringify(approvalProvider).toLowerCase();
    for (const forbidden of [
      "ownernyxuserid",
      "userid",
      "approvalid",
      "prepareid",
      "requestid",
      "deviceid",
      "walletid",
      "address",
      "profiledir",
      "baseurl",
      "rawerror"
    ]) {
      expect(serializedApprovalSchema).not.toContain(forbidden);
    }
    expect(nyxIdRequiredOperationIds).toContain("getAelfOperatorReadiness");
    expect(nyxIdRequiredOperationIds).toHaveLength(75);
    expect(new Set(nyxIdRequiredOperationIds)).toHaveLength(75);
    expect(catalogResult.generatedOperationIds).toHaveLength(75);
    expect(catalogResult).toMatchObject({
      valid: true,
      missingRequiredOperationIds: [],
      unexpectedOperationIds: [],
      unexpectedForbiddenOperationIds: [],
      duplicateOperationIds: []
    });

    const readinessSchema = operation.responses["200"].content["application/json"].schema;
    for (const boundedObject of [
      readinessSchema,
      readinessSchema.properties.writeMode,
      readinessSchema.properties.worker,
      readinessSchema.properties.eoa,
      readinessSchema.properties.ca,
      readinessSchema.properties.nodes,
      readinessSchema.properties.nodes.properties.chains,
      readinessSchema.properties.nodes.properties.chains.properties.AELF,
      readinessSchema.properties.aelfscan,
      readinessSchema.properties.identity,
      readinessSchema.properties.dispatch,
      readinessSchema.properties.token,
      readinessSchema.properties.token.properties.quote,
      readinessSchema.properties.token.properties.contracts,
      readinessSchema.properties.domainProviders,
      readinessSchema.properties.domainProviders.properties.awaken,
      readinessSchema.properties.domainProviders.properties.awaken.properties.read,
      readinessSchema.properties.storage,
      readinessSchema.properties.audit,
      readinessSchema.properties.approvals,
      readinessSchema.properties.approvalProvider,
      readinessSchema.properties.poller,
      readinessSchema.properties.catalog
    ]) {
      expect(boundedObject.additionalProperties).toBe(false);
    }

    const serializedSchema = JSON.stringify(readinessSchema);
    for (const forbiddenSentinel of [
      "ELF_SCHEMA_ADDRESS_SENTINEL",
      "schema-wallet-id-sentinel",
      "schema-owner-id-sentinel",
      "schema-private-url-sentinel",
      "schema-profile-directory-sentinel",
      "schema-credential-sentinel",
      "schema-provider-body-sentinel",
      "schema-raw-response-sentinel",
      "schema-local-path-sentinel",
      "schema-signed-bytes-sentinel"
    ]) {
      expect(serializedSchema).not.toContain(forbiddenSentinel);
    }
  });
});
