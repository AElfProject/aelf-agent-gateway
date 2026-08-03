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
    expect(nyxIdRequiredOperationIds).toContain("getAelfOperatorReadiness");
    expect(catalogResult).toMatchObject({
      valid: true,
      missingRequiredOperationIds: [],
      unexpectedOperationIds: [],
      unexpectedForbiddenOperationIds: [],
      duplicateOperationIds: []
    });
  });
});
