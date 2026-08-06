import { describe, expect, it } from "vitest";
import {
  containsSecretMaterial,
  findSecretMaterial,
  redactApprovalTelemetry,
  redactSecrets,
  hashRedactedPayload
} from "../../src/domain/secret-redaction.js";
import {
  createInMemoryAuditService,
  recordApprovalRuntimeAudit
} from "../../src/services/audit-service.js";

describe("secret redaction boundary", () => {
  it("redacts nested wallet, authorization, delegation, and provider secrets", () => {
    const fixture = {
      Authorization: "Bearer local-secret",
      wallet: {
        privateKey: "priv-key-value",
        mnemonic: "seed words should never escape",
        rawKeystore: "{\"crypto\":\"ciphertext\"}",
        managerKey: "manager-private-material",
        nested: {
          walletPassword: "wallet-password",
          providerApiKey: "provider-key"
        }
      },
      response: [
        {
          X_NyxID_Delegation_Token: "nyx-delegation",
          harmless: "public-value"
        }
      ]
    };

    const redacted = redactSecrets(fixture);
    const serialized = JSON.stringify(redacted);

    expect(serialized).toContain("public-value");
    expect(serialized).not.toContain("local-secret");
    expect(serialized).not.toContain("priv-key-value");
    expect(serialized).not.toContain("seed words");
    expect(serialized).not.toContain("ciphertext");
    expect(serialized).not.toContain("manager-private-material");
    expect(serialized).not.toContain("wallet-password");
    expect(serialized).not.toContain("provider-key");
    expect(serialized).not.toContain("nyx-delegation");
    expect(containsForbiddenSecret(redacted)).toBe(false);
  });

  it("detects nested provider secrets and secret-looking hex values before persistence", () => {
    const providerPayload = {
      result: {
        wallet: {
          publicAddress: "ELF_PUBLIC_AELF",
          metadata: [
            {
              label: "innocent field",
              value: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
            }
          ],
          nested: {
            Authorization: "Bearer local-secret"
          }
        }
      }
    };

    const findings = findSecretMaterial(providerPayload);

    expect(containsSecretMaterial(providerPayload)).toBe(true);
    expect(findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "result.wallet.metadata[0].value", reason: "secret-looking value" }),
        expect.objectContaining({ path: "result.wallet.nested.Authorization", reason: "forbidden key" })
      ])
    );
  });

  it("detects manager-key shaped CA provider material as secret material", () => {
    expect(containsSecretMaterial({ managerKey: "manager-private-material" })).toBe(true);
    expect(containsSecretMaterial({ manager_key: "manager-private-material" })).toBe(true);
    expect(containsSecretMaterial({ managerPrivate: "manager-private-material" })).toBe(true);
    expect(containsSecretMaterial({ managerAddress: "ELF_MANAGER_PUBLIC_AELF" })).toBe(false);
  });

  it.each([
    [{ access_token: "access-token-value" }, "access-token-value"],
    [{ RefreshToken: "refresh-token-value" }, "refresh-token-value"],
    [{ device_token: "device-token-value" }, "device-token-value"],
    [{ profileContent: "profile-file-value" }, "profile-file-value"],
    [{ projection: { amount: "5", recipient: "private" } }, "recipient"],
    [{ memo: "private memo" }, "private memo"],
    [{ rawBody: "raw provider body" }, "raw provider body"],
    [{ params: { arbitrary: "private params" } }, "private params"],
    [{ signedBytes: "deadbeef" }, "deadbeef"],
    [{ nested: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJzZWNyZXQifQ.signaturevalue" }, "signaturevalue"],
    [{ nested: "https://user:password@example.test/path?access_token=secret#fragment" }, "access_token"]
  ])("redacts Mission 11 sensitive classes without echoing values", (fixture, forbidden) => {
    const redacted = JSON.stringify(redactApprovalTelemetry(fixture));
    expect(redacted).not.toContain(forbidden);
    expect(containsSecretMaterial({ providerPayload: fixture })).toBe(true);
  });

  it("bounds recursion and handles circular or binary collections deterministically", () => {
    const circular: Record<string, unknown> = { harmless: "visible" };
    circular.self = circular;
    circular.bytes = Buffer.from("signed-provider-bytes");
    let deep: Record<string, unknown> = circular;
    for (let index = 0; index < 40; index += 1) {
      deep = { nested: deep };
    }

    expect(() => redactSecrets(deep)).not.toThrow();
    expect(() => findSecretMaterial(deep)).not.toThrow();
    expect(JSON.stringify(redactSecrets(deep))).not.toContain("signed-provider-bytes");
  });

  it("redacts shallow cycles, binary values, and opaque collections", () => {
    const circularArray: unknown[] = [];
    circularArray.push(circularArray);
    const circularObject: Record<string, unknown> = {};
    circularObject.self = circularObject;

    expect(redactSecrets(Buffer.from("signed-bytes"))).toBe("[REDACTED]");
    expect(redactSecrets(new Uint8Array([1, 2, 3]))).toBe("[REDACTED]");
    expect(redactSecrets(new ArrayBuffer(4))).toBe("[REDACTED]");
    expect(redactSecrets(circularArray)).toEqual(["[REDACTED]"]);
    expect(redactSecrets(circularObject)).toEqual({ self: "[REDACTED]" });
    expect(redactSecrets(new Map([["token", "private"]]))).toBe("[REDACTED]");
    expect(redactSecrets(new Set(["private"]))).toBe("[REDACTED]");
    expect(redactSecrets(new Date("2030-01-01T00:00:00.000Z"))).toBe("2030-01-01T00:00:00.000Z");
  });

  it("flags root binary values, shallow cycles, and opaque collections without exposing contents", () => {
    const circularArray: unknown[] = [];
    circularArray.push(circularArray);
    const circularObject: Record<string, unknown> = {};
    circularObject.self = circularObject;

    for (const value of [
      Buffer.from("signed-bytes"),
      new Uint8Array([1, 2, 3]),
      new ArrayBuffer(4),
      circularArray,
      circularObject,
      new Map([["token", "private"]]),
      new Set(["private"])
    ]) {
      expect(findSecretMaterial(value)).toEqual([
        expect.objectContaining({ reason: "secret-looking value" })
      ]);
    }
  });

  it("recognizes credential URLs and produces order-stable redacted hashes", () => {
    expect(redactSecrets("https://user:password@example.test/path")).toBe("[REDACTED]");
    expect(hashRedactedPayload({ b: [2, { z: 3 }], a: 1 })).toBe(
      hashRedactedPayload({ a: 1, b: [2, { z: 3 }] })
    );
  });

  it("records FR-022 runtime correlation as opaque hashes with a final redaction guard", async () => {
    const audit = createInMemoryAuditService();
    const localCorrelation = "local-approval-identifier";
    const externalCorrelation = "external-request-identifier";

    const stored = await recordApprovalRuntimeAudit(audit, {
      traceId: "trace-runtime-audit",
      provider: "NYXID",
      localCorrelation,
      externalCorrelation,
      correlationClass: "TX_INTENT",
      decisionChannel: "mobile_push",
      decisionStatus: "APPROVED",
      eventTime: "2030-01-01T00:00:01.000Z"
    });
    const serialized = JSON.stringify(stored);

    expect(stored).toMatchObject({
      traceId: "trace-runtime-audit",
      operationId: "syncNyxApprovalDecision",
      status: "SUCCESS",
      errorCode: "NYXID:MOBILE_PUSH:APPROVED"
    });
    expect(stored.requestHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(stored.responseHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(serialized).not.toContain(localCorrelation);
    expect(serialized).not.toContain(externalCorrelation);
  });
});

function containsForbiddenSecret(value: unknown): boolean {
  const serialized = JSON.stringify(value);
  return /local-secret|priv-key-value|seed words|ciphertext|manager-private-material|wallet-password|provider-key|nyx-delegation/u.test(serialized);
}
