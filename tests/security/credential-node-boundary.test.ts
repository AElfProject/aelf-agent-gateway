import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import {
  NyxIdCredentialNodeConfigError,
  validateNyxIdCredentialNodeProfile
} from "../../src/config/nyxid-credential-node.js";
import { containsSecretMaterial, redactSecrets } from "../../src/domain/secret-redaction.js";
import { scanSecretLeaks } from "../../scripts/secret-scan.js";
import { createCredentialNodeHarness } from "../support/credential-node-harness.js";

describe("Credential Node credential boundary", () => {
  const gatewayToken = "node-local-gateway-token";
  const delegationValue = "nyx_delegation_fake_value";
  const profile = validateNyxIdCredentialNodeProfile({
    serviceSlug: "aelf-wallet-gateway",
    gatewayBaseUrl: "http://127.0.0.1:8787",
    openApiUrl: "http://127.0.0.1:8787/openapi.json",
    credentialName: "GATEWAY_TOKEN_NAME",
    nodeId: "node-local-001"
  });
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    app = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8_787,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: gatewayToken
      }
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("keeps mission 3 contract artifacts scanner-clean by default", async () => {
    await expect(scanSecretLeaks({ rootDir: process.cwd() })).resolves.toEqual([]);
  });

  it("flags Credential Node registration, auth, bearer, and delegation leaks in evidence files", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "nyxid-node-secret-scan-"));
    try {
      await writeFile(
        join(tempDir, "evidence.md"),
        [
          "node registration token: nyx_nreg_12345678",
          "node auth token: nyx_node_12345678",
          "authorization: Bearer abcdefghi",
          "x-nyxid-delegation-token = should-not-appear"
        ].join("\n")
      );

      const findings = await scanSecretLeaks({
        rootDir: tempDir,
        includePaths: ["evidence.md"]
      });

      expect(findings.map((finding) => finding.reason)).toEqual(
        expect.arrayContaining([
          "NyxID node registration token",
          "NyxID node auth token",
          "bearer credential",
          "NyxID delegation token field"
        ])
      );
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it("flags CA guardian and raw contract signing material in evidence files", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "ca-contract-secret-scan-"));
    try {
      await writeFile(
        join(tempDir, "ca-evidence.md"),
        [
          "manager_key: local-manager-material",
          "guardianSecret = local-guardian-material",
          "verificationCode: 123456",
          "rawSignedTx = unsigned-or-signed-payload"
        ].join("\n")
      );

      const findings = await scanSecretLeaks({
        rootDir: tempDir,
        includePaths: ["ca-evidence.md"]
      });

      expect(findings.map((finding) => finding.reason)).toEqual(
        expect.arrayContaining([
          "manager key field",
          "guardian secret field",
          "verification code field",
          "raw signed tx field"
        ])
      );
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it("rejects Credential Node credential names that imply wallet signing material", () => {
    for (const credentialName of ["WALLET_PASSWORD_SOURCE", "PRIVATE_KEY", "RAW_KEYSTORE", "SIGNER_ENV"]) {
      try {
        validateNyxIdCredentialNodeProfile({
          serviceSlug: "aelf-wallet-gateway",
          gatewayBaseUrl: "http://127.0.0.1:8787",
          openApiUrl: "http://127.0.0.1:8787/openapi.json",
          credentialName
        });
        throw new Error("Expected Credential Node profile validation to fail");
      } catch (error) {
        expect(error).toBeInstanceOf(NyxIdCredentialNodeConfigError);
        expect((error as NyxIdCredentialNodeConfigError).code).toBe("NYXID_NODE_CREDENTIAL_FORBIDDEN");
        expect((error as Error).message).not.toContain(credentialName);
      }
    }
  });

  it("keeps harness response and evidence free of bearer and delegation values", async () => {
    const harness = createCredentialNodeHarness({
      app,
      profile,
      gatewayBearerCredential: gatewayToken,
      identity: {
        userId: "nyx-node-user"
      }
    });
    const result = await harness.forward({
      path: "/chains",
      headers: {
        "x-nyxid-delegation-token": delegationValue
      }
    });
    const serializedResult = JSON.stringify(result);
    const redactedHeaders = redactSecrets({
      authorization: `Bearer ${gatewayToken}`,
      "x-nyxid-delegation-token": delegationValue
    });

    expect(result.statusCode).toBe(200);
    expect(result.evidence).toMatchObject({
      credentialInjected: true,
      containsWalletSigningCredential: false
    });
    expect(containsSecretMaterial(result)).toBe(false);
    expect(serializedResult).not.toContain(gatewayToken);
    expect(serializedResult).not.toContain(delegationValue);
    expect(JSON.stringify(redactedHeaders)).not.toContain(gatewayToken);
    expect(JSON.stringify(redactedHeaders)).not.toContain(delegationValue);
  });
});
