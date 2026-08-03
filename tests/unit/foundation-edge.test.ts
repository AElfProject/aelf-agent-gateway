import { describe, expect, it } from "vitest";
import { loadGatewayWriteMode } from "../../src/config/write-mode.js";
import { assertIntentSendable } from "../../src/domain/approval-state.js";
import { formatAelfAddress } from "../../src/domain/address.js";
import { AelfAmountError, fromRawAmount, toRawAmount } from "../../src/domain/amount.js";
import { RiskPolicy } from "../../src/domain/risk-policy.js";
import { loadGatewayConfig } from "../../src/schemas/common.js";
import { createErrorEnvelope, GatewayHttpError } from "../../src/schemas/errors.js";
import { normalizePrepareIdempotencyKey } from "../../src/services/prepare-idempotency.js";

describe("foundation defensive branches", () => {
  it("normalizes optional gateway settings without retaining empty secrets", () => {
    expect(
      loadGatewayConfig({
        GATEWAY_BEARER_TOKEN: "",
        NYXID_CREDENTIAL_NODE_URL: ""
      })
    ).toEqual({
      host: "127.0.0.1",
      logLevel: "info",
      nodeEnv: "development",
      port: 8_787
    });

    expect(
      loadGatewayConfig({
        GATEWAY_BEARER_TOKEN: " local-token ",
        NYXID_CREDENTIAL_NODE_URL: " https://nyx.example.test/credentials "
      })
    ).toMatchObject({
      gatewayBearerToken: "local-token",
      nyxIdCredentialNodeUrl: "https://nyx.example.test/credentials"
    });

    expect(() => loadGatewayConfig(null as unknown as Record<string, string | undefined>)).toThrow(
      /environment/u
    );
  });

  it("rejects unsupported runtime environments before selecting a write mode", () => {
    expect(() => loadGatewayWriteMode({ NODE_ENV: "staging" })).toThrow(
      /NODE_ENV must be development, test, or production/u
    );
    expect(loadGatewayWriteMode({ NODE_ENV: "test" })).toBe("enabled");
  });

  it("validates and trims prepare idempotency keys", () => {
    expect(normalizePrepareIdempotencyKey("  request-123  ")).toBe("request-123");
    expect(() => normalizePrepareIdempotencyKey("short")).toThrow(GatewayHttpError);
    expect(() => normalizePrepareIdempotencyKey(undefined as unknown as string)).toThrow(
      GatewayHttpError
    );
    expect(() => normalizePrepareIdempotencyKey("request key with spaces")).toThrow(
      /visible ASCII/u
    );
  });

  it("covers exact amount conversion boundaries", () => {
    expect(fromRawAmount("42", 0)).toBe("42");
    expect(() => fromRawAmount("1.5", 8)).toThrow(AelfAmountError);
    expect(() => toRawAmount("1", -1)).toThrowError(/Decimals must be an integer/u);
    expect(() => toRawAmount("1", 1.5)).toThrowError(/Decimals must be an integer/u);
    expect(() => toRawAmount("1", 256)).toThrowError(/Decimals must be an integer/u);
  });

  it("keeps an already suffixed address on the requested chain", () => {
    expect(formatAelfAddress("ELF_12345678_AELF", "AELF")).toBe("ELF_12345678_AELF");
  });

  it("rejects every non-sendable terminal intent state", () => {
    expect(() => assertIntentSendable("EXPIRED")).toThrow(/expired/u);
    expect(() => assertIntentSendable("SENT")).toThrow(/not sendable/u);
  });

  it("reports a runtime chain outside the configured allowlist", () => {
    const decision = new RiskPolicy().evaluateTransfer({
      chainId: "invalid-chain" as "AELF",
      decimals: 8,
      humanAmount: "1",
      rawAmount: "100000000",
      symbol: "ELF",
      toAddress: "ELF_12345678_AELF"
    });

    expect(decision.reasons).toContain("CHAIN_NOT_ALLOWED:invalid-chain");
  });

  it("applies safe HTTP error defaults and preserves public details", () => {
    const error = new GatewayHttpError("provider unavailable", {
      code: "PROVIDER_UNAVAILABLE",
      details: { provider: "aelf-node" }
    });

    expect(error).toMatchObject({
      code: "PROVIDER_UNAVAILABLE",
      details: { provider: "aelf-node" },
      retriable: false,
      statusCode: 500
    });
    expect(
      createErrorEnvelope("trace-1", {
        code: error.code,
        details: { provider: "aelf-node" },
        message: error.message,
        retriable: error.retriable
      })
    ).toMatchObject({ error: { details: { provider: "aelf-node" } } });
  });
});
