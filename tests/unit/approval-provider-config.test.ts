import { describe, expect, it } from "vitest";
import { loadApprovalProviderConfig } from "../../src/config/approval-provider.js";

const limits = [
  ["NYXID_APPROVAL_TIMEOUT_MS", 1_000, 15_000],
  ["NYXID_APPROVAL_POLL_INTERVAL_MS", 1_000, 60_000],
  ["NYXID_APPROVAL_POLL_BATCH_SIZE", 1, 100],
  ["NYXID_APPROVAL_RECOVERY_PAGE_LIMIT", 1, 20],
  ["NYXID_APPROVAL_CIRCUIT_FAILURE_THRESHOLD", 1, 50],
  ["NYXID_APPROVAL_CIRCUIT_OPEN_MS", 1_000, 300_000],
  ["NYXID_APPROVAL_EXPIRY_GRACE_MS", 0, 300_000]
] as const;

describe("loadApprovalProviderConfig", () => {
  it("uses the complete NyxID default configuration", () => {
    expect(loadApprovalProviderConfig({})).toEqual({
      provider: "NYXID",
      profileDir: `${process.env.HOME}/.nyxid/profiles/aelf-gateway-approval`,
      requirePush: true,
      timeoutMs: 5_000,
      pollIntervalMs: 5_000,
      pollBatchSize: 50,
      recoveryPageLimit: 5,
      circuitFailureThreshold: 5,
      circuitOpenMs: 30_000,
      expiryGraceMs: 120_000
    });
  });

  it("allows local only as the explicit provider fallback", () => {
    expect(loadApprovalProviderConfig({ GATEWAY_APPROVAL_PROVIDER: " local " }).provider).toBe("LOCAL");
    for (const value of ["unknown", "NYXID", "LOCAL"]) {
      expect(() => loadApprovalProviderConfig({ GATEWAY_APPROVAL_PROVIDER: value })).toThrow(
        /GATEWAY_APPROVAL_PROVIDER/u
      );
    }
  });

  it.each(["", " ", "\t"])('rejects an explicitly blank provider value %j', (value) => {
    expect(() => loadApprovalProviderConfig({ GATEWAY_APPROVAL_PROVIDER: value })).toThrow(
      /GATEWAY_APPROVAL_PROVIDER/u
    );
  });

  it.each(limits)("rejects invalid and out-of-range %s", (setting, min, max) => {
    for (const value of ["", " ", String(min - 1), String(max + 1), "1.2", "NaN", "Infinity"]) {
      expect(() => loadApprovalProviderConfig({ [setting]: value })).toThrow(new RegExp(setting, "u"));
    }
    expect(loadApprovalProviderConfig({ [setting]: String(min) })).toBeDefined();
    expect(loadApprovalProviderConfig({ [setting]: String(max) })).toBeDefined();
  });

  it("strictly validates boolean, profile, URLs, and secret aliases", () => {
    for (const value of ["", " ", "TRUE", "1", "yes", " false "]) {
      expect(() => loadApprovalProviderConfig({ NYXID_APPROVAL_REQUIRE_PUSH: value })).toThrow(
        /NYXID_APPROVAL_REQUIRE_PUSH/u
      );
    }
    for (const value of ["", "relative/profile", "/tmp/\u0000profile"]) {
      expect(() => loadApprovalProviderConfig({ NYXID_APPROVAL_PROFILE_DIR: value })).toThrow(
        /NYXID_APPROVAL_PROFILE_DIR/u
      );
    }
    expect(loadApprovalProviderConfig({ NYXID_APPROVAL_BASE_URL: "https://nyx.example.test///" }).baseUrl).toBe(
      "https://nyx.example.test"
    );
    expect(loadApprovalProviderConfig({ NYXID_APPROVAL_BASE_URL: "http://127.0.0.1:8080/" }).baseUrl).toBe(
      "http://127.0.0.1:8080"
    );
    for (const value of ["http://nyx.example.test", "https://u:p@nyx.example.test", "https://nyx.example.test?q=1", "https://nyx.example.test#x", "ftp://nyx.example.test"]) {
      expect(() => loadApprovalProviderConfig({ NYXID_APPROVAL_BASE_URL: value })).toThrow(/NYXID_APPROVAL_BASE_URL/u);
    }
    expect(() => loadApprovalProviderConfig({ NYXID_APPROVAL_ACCESS_TOKEN: "secret" })).toThrow(
      /NYXID_APPROVAL_ACCESS_TOKEN/u
    );
  });
});
