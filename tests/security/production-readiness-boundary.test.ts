import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scanSecretLeaks } from "../../scripts/secret-scan.js";
import {
  nyxIdForbiddenOperationIds,
  nyxIdRequiredCatalogOperations,
  validateNyxIdCatalogContract
} from "../../src/domain/nyxid-catalog-contract.js";

describe("production readiness security boundary", () => {
  it("keeps Mission 5 docs and readiness artifacts scanner-clean", async () => {
    await expect(scanSecretLeaks({ rootDir: process.cwd() })).resolves.toEqual([]);
  });

  it("flags Postgres, portfolio, poller, readiness, and advanced policy secret leaks", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "production-readiness-secret-scan-"));
    try {
      await writeFile(
        join(tempDir, "mission-5-evidence.md"),
        [
          "GATEWAY_POSTGRES_CONNECTION_STRING=postgres://gateway:db-password-value@db.internal/aelf_gateway",
          "GATEWAY_POSTGRES_PASSWORD = db-password-value",
          "{\"portfolio\":{\"privateKey\":\"provider-private-material\"}}",
          "tx_poller_provider_secret: provider-secret-value",
          "{\"advancedPolicy\":{\"walletPassword\":\"operator-secret-value\"}}"
        ].join("\n")
      );

      const findings = await scanSecretLeaks({
        rootDir: tempDir,
        includePaths: ["mission-5-evidence.md"]
      });

      expect(findings.map((finding) => finding.reason)).toEqual(
        expect.arrayContaining([
          "Postgres DSN credential",
          "Postgres password field",
          "private key field",
          "provider secret field",
          "wallet password field"
        ])
      );
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it("flags secrets and personal paths in all mission artifacts while allowing documented placeholders", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "mission-privacy-scan-"));
    try {
      const missionDir = join(tempDir, "kitty-specs", "example-mission");
      await mkdir(missionDir, { recursive: true });
      await writeFile(
        join(missionDir, "evidence.md"),
        [
          "workspace: /Users/local-developer/workspace/aelf-agent-gateway",
          "authorization: Bearer synthetic-token-value",
          "database: postgres://gateway:synthetic-password@db.invalid/gateway",
          "rawSignedTx = synthetic-signed-payload",
          "placeholder: /Users/project-owner/workspace/aelf-agent-gateway",
          '{"privateKey":true,"private_key":"synthetic-leaked-private-material"}',
          '{"privateKey":true}'
        ].join("\n")
      );
      await writeFile(
        join(missionDir, "evidence.csv"),
        [
          "kind,value",
          'auth,"authorization: Bearer synthetic-csv-token-value"',
          "database,postgres://gateway:synthetic-csv-password@db.invalid/gateway",
          'transaction,"rawSignedTx = synthetic-csv-signed-payload"',
          "workspace,/Users/csv-developer/workspace/aelf-agent-gateway"
        ].join("\n")
      );
      await writeFile(
        join(missionDir, "evidence.jsonl"),
        '{"database":"postgres://gateway:synthetic-jsonl-password@db.invalid/gateway"}\n'
      );

      const findings = await scanSecretLeaks({ rootDir: tempDir });

      expect(findings.map((finding) => finding.reason)).toEqual(
        expect.arrayContaining([
          "personal filesystem path",
          "bearer credential",
          "Postgres DSN credential",
          "raw signed tx field"
        ])
      );
      expect(findings).not.toContainEqual(
        expect.objectContaining({
          file: "kitty-specs/example-mission/evidence.md",
          line: 5
        })
      );
      expect(findings).toContainEqual({
        file: "kitty-specs/example-mission/evidence.md",
        line: 6,
        reason: "private key field"
      });
      expect(findings).not.toContainEqual(
        expect.objectContaining({
          file: "kitty-specs/example-mission/evidence.md",
          line: 7
        })
      );
      expect(findings.filter((finding) => finding.file.endsWith("evidence.csv"))).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ reason: "bearer credential" }),
          expect.objectContaining({ reason: "Postgres DSN credential" }),
          expect.objectContaining({ reason: "raw signed tx field" }),
          expect.objectContaining({ reason: "personal filesystem path" })
        ])
      );
      expect(findings).toContainEqual({
        file: "kitty-specs/example-mission/evidence.jsonl",
        line: 1,
        reason: "Postgres DSN credential"
      });
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it("keeps portfolio and approved operator readiness in the exact catalog", () => {
    expect(nyxIdRequiredCatalogOperations).toContainEqual({
      method: "get",
      path: "/wallets/{walletId}/portfolio",
      operationId: "getAelfPortfolio"
    });
    expect(nyxIdRequiredCatalogOperations.map((operation) => operation.operationId)).toContain(
      "getAelfOperatorReadiness"
    );
  });

  it("fails catalog validation for raw portfolio and operator mutation operation IDs", () => {
    const document = buildCatalogDocument();
    document.paths["/wallets/{walletId}/portfolio/raw"] = {
      get: { operationId: "rawAelfPortfolio" }
    };
    document.paths["/admin/tx-poller/run"] = {
      post: { operationId: "runAelfTxPoller" }
    };
    document.paths["/admin/policy"] = {
      post: { operationId: "configureAelfPolicy" }
    };

    const result = validateNyxIdCatalogContract(document);

    expect(nyxIdForbiddenOperationIds).toEqual(
      expect.arrayContaining(["rawAelfPortfolio", "runAelfTxPoller", "configureAelfPolicy"])
    );
    expect(result.valid).toBe(false);
    expect(result.unexpectedForbiddenOperationIds).toEqual([
      "rawAelfPortfolio",
      "runAelfTxPoller",
      "configureAelfPolicy"
    ]);
  });
});

function buildCatalogDocument(): {
  openapi: string;
  paths: Record<string, Record<string, Record<string, unknown>>>;
} {
  const document: {
    openapi: string;
    paths: Record<string, Record<string, Record<string, unknown>>>;
  } = {
    openapi: "3.1.0",
    paths: {}
  };

  for (const operation of nyxIdRequiredCatalogOperations) {
    const pathItem = document.paths[operation.path] ?? {};
    document.paths[operation.path] = pathItem;
    pathItem[operation.method] =
      operation.operationId === "sendAelfTransfer" || operation.operationId === "sendAelfContractWrite"
        ? {
            operationId: operation.operationId,
            requestBody: {
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["prepareId"],
                    properties: {
                      prepareId: { type: "string" }
                    },
                    additionalProperties: false
                  }
                }
              }
            }
          }
        : { operationId: operation.operationId };
  }

  return document;
}
