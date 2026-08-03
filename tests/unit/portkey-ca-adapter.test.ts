import { describe, expect, it, vi } from "vitest";
import {
  PortkeyCaAdapter,
  type PortkeyCaProvider
} from "../../src/adapters/portkey-ca-adapter.js";
import type { GatewayPolicyConfig } from "../../src/config/policy.js";
import { GatewayHttpError } from "../../src/schemas/errors.js";

const baseAddress = "CAPUBLICBASEADDRESS123456";
const validWallet = {
  baseAddress,
  aelfAddress: `ELF_${baseAddress}_AELF`,
  tdvvAddress: `ELF_${baseAddress}_tDVV`,
  caHash: "a".repeat(64),
  caAddress: `ELF_${baseAddress}_AELF`,
  storageRef: `portkey-ca://wallets/${baseAddress}`
};

describe("Portkey CA adapter", () => {
  it("enforces wallet policy and provider availability before invocation", async () => {
    const provider = providerReturning(validWallet);
    await expect(new PortkeyCaAdapter({ ...enabledPolicy, portkeyCaEnabled: false }, provider).createWallet({
      ownerNyxUserId: "nyx_ca"
    })).rejects.toMatchObject({ code: "CA_WALLET_DISABLED", statusCode: 403, retriable: false });
    expect(provider.createWallet).not.toHaveBeenCalled();

    await expect(new PortkeyCaAdapter(enabledPolicy).createWallet({ ownerNyxUserId: "nyx_ca" })).rejects.toMatchObject({
      code: "CA_WALLET_PROVIDER_UNAVAILABLE",
      statusCode: 503,
      retriable: true
    });
  });

  it("normalizes explicit, mapped, alias, and default public wallet metadata", async () => {
    await expect(new PortkeyCaAdapter(enabledPolicy, providerReturning(validWallet)).createWallet({
      ownerNyxUserId: "nyx_ca"
    })).resolves.toEqual(validWallet);

    await expect(new PortkeyCaAdapter(enabledPolicy, providerReturning({
      baseAddress,
      addresses: {
        AELF: `ELF_${baseAddress}_AELF`,
        tDVV: `ELF_${baseAddress}_tDVV`
      },
      ca_hash: "public-ca-hash",
      ca_address: `ELF_${baseAddress}_AELF`,
      storage_ref: `portkey-ca://wallets/${baseAddress}`
    })).createWallet({ ownerNyxUserId: "nyx_ca" })).resolves.toEqual({
      ...validWallet,
      caHash: "public-ca-hash"
    });

    await expect(new PortkeyCaAdapter(enabledPolicy, providerReturning({
      baseAddress,
      caHash: "public-ca-hash",
      caAddress: `ELF_${baseAddress}_AELF`,
      storageRef: `portkey-ca://wallets/${baseAddress}`
    })).createWallet({ ownerNyxUserId: "nyx_ca" })).resolves.toMatchObject({
      aelfAddress: `ELF_${baseAddress}_AELF`,
      tdvvAddress: `ELF_${baseAddress}_tDVV`
    });
  });

  it("rejects malformed, secret-bearing, and inconsistent wallet responses", async () => {
    for (const response of [null, [], {}, { ...validWallet, baseAddress: "" }]) {
      await expect(
        new PortkeyCaAdapter(enabledPolicy, providerReturning(response)).createWallet({ ownerNyxUserId: "nyx_ca" })
      ).rejects.toMatchObject({ code: "CA_PROVIDER_INVALID_RESPONSE" });
    }
    for (const response of [
      { ...validWallet, privateKey: "secret" },
      { ...validWallet, storageRef: "portkey-ca://wallets/private-key-material" },
      { ...validWallet, caHash: "provider-secret-material" },
      { ...validWallet, caAddress: "authorization-token-material" }
    ]) {
      await expect(
        new PortkeyCaAdapter(enabledPolicy, providerReturning(response)).createWallet({ ownerNyxUserId: "nyx_ca" })
      ).rejects.toMatchObject({ code: expect.stringMatching(/CA_PROVIDER_(?:SECRET_EXPOSURE|INVALID_RESPONSE)/u) });
    }

    await expect(
      new PortkeyCaAdapter(enabledPolicy, providerReturning({
        ...validWallet,
        aelfAddress: "ELF_DIFFERENTBASE_AELF"
      })).createWallet({ ownerNyxUserId: "nyx_ca" })
    ).rejects.toMatchObject({ code: "CA_PROVIDER_INVALID_RESPONSE" });
    await expect(
      new PortkeyCaAdapter(enabledPolicy, providerReturning({ ...validWallet, addresses: [] })).createWallet({
        ownerNyxUserId: "nyx_ca"
      })
    ).resolves.toEqual(validWallet);
  });

  it("preserves safe Gateway errors and maps opaque create failures", async () => {
    const safe = new GatewayHttpError("safe provider failure", {
      code: "CA_SAFE_FAILURE",
      statusCode: 409,
      retriable: false
    });
    await expect(
      new PortkeyCaAdapter(enabledPolicy, providerRejecting(safe)).createWallet({ ownerNyxUserId: "nyx_ca" })
    ).rejects.toBe(safe);
    await expect(
      new PortkeyCaAdapter(enabledPolicy, providerRejecting(new Error("private detail"))).createWallet({
        ownerNyxUserId: "nyx_ca"
      })
    ).rejects.toMatchObject({ code: "CA_WALLET_PROVIDER_UNAVAILABLE", retriable: true });
  });

  it("normalizes operation aliases and every supported status for recover and guardian mutation", async () => {
    for (const status of [undefined, null, "", "SENT", "TX_PENDING", "CONFIRMED", "FAILED"] as const) {
      const txId = "b".repeat(64);
      const provider: PortkeyCaProvider = {
        createWallet: vi.fn(),
        recoverWallet: vi.fn(async () => ({ transactionId: txId, status })),
        mutateGuardian: vi.fn(async () => ({ txId, status }))
      };
      const adapter = new PortkeyCaAdapter(enabledPolicy, provider);
      const expectedStatus = status === undefined || status === null || status === "" ? "SENT" : status;
      await expect(adapter.recoverWallet({} as never)).resolves.toEqual({ txId, status: expectedStatus });
      await expect(adapter.mutateGuardian({} as never)).resolves.toEqual({ txId, status: expectedStatus });
    }
  });

  it("rejects unsafe operation responses and maps provider availability failures", async () => {
    const missing = new PortkeyCaAdapter(enabledPolicy, { createWallet: vi.fn() });
    await expect(missing.recoverWallet({} as never)).rejects.toMatchObject({ code: "CA_OPERATION_PROVIDER_UNAVAILABLE" });
    await expect(missing.mutateGuardian({} as never)).rejects.toMatchObject({ code: "CA_OPERATION_PROVIDER_UNAVAILABLE" });

    for (const response of [
      null,
      {},
      { txId: "bad" },
      { txId: "c".repeat(64), status: "UNKNOWN" },
      { txId: "c".repeat(64), rawSignedTransaction: "secret" }
    ]) {
      const adapter = new PortkeyCaAdapter(enabledPolicy, {
        createWallet: vi.fn(),
        recoverWallet: vi.fn(async () => response)
      });
      await expect(adapter.recoverWallet({} as never)).rejects.toMatchObject({
        code: expect.stringMatching(/CA_(?:PROVIDER_(?:SECRET_EXPOSURE|INVALID_RESPONSE)|OPERATION_PROVIDER_INVALID_RESPONSE)/u)
      });
    }

    const safe = new GatewayHttpError("safe operation error", {
      code: "CA_SAFE_OPERATION_FAILURE",
      statusCode: 409,
      retriable: false
    });
    const safeAdapter = new PortkeyCaAdapter(enabledPolicy, {
      createWallet: vi.fn(),
      recoverWallet: vi.fn(async () => Promise.reject(safe))
    });
    await expect(safeAdapter.recoverWallet({} as never)).rejects.toBe(safe);

    const failed = new PortkeyCaAdapter(enabledPolicy, {
      createWallet: vi.fn(),
      mutateGuardian: vi.fn(async () => Promise.reject(new Error("private provider detail")))
    });
    await expect(failed.mutateGuardian({} as never)).rejects.toMatchObject({
      code: "CA_OPERATION_PROVIDER_UNAVAILABLE",
      statusCode: 503,
      retriable: true
    });
  });
});

function providerReturning(response: unknown): PortkeyCaProvider & { createWallet: ReturnType<typeof vi.fn> } {
  return { createWallet: vi.fn(async () => response) };
}

function providerRejecting(error: unknown): PortkeyCaProvider {
  return { createWallet: vi.fn(async () => Promise.reject(error)) };
}

const enabledPolicy: GatewayPolicyConfig = {
  requireGatewayBearerToken: false,
  portkeyCaEnabled: true,
  portkeyCaRecoveryEnabled: true,
  portkeyCaGuardianMutationEnabled: true,
  contractWriteEnabled: false,
  contractWriteAllowlist: [],
  storageBackend: "sqlite"
};
