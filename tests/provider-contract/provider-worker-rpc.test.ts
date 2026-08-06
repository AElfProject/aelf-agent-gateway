import { describe, expect, it, vi } from "vitest";
import { WorkerJournalError } from "../../provider-worker/journal.js";
import {
  ProviderWorkerRpcRouter,
  WorkerRpcError,
  createProviderWorkerRpcRouter,
  publicError,
  sanitizeWorkerError
} from "../../provider-worker/rpc.js";
import {
  parseWorkerRequest,
  workerDispatchOperationValues,
  workerMethodValues
} from "../../src/adapters/provider-worker-contract.js";
import { tokenOperationKinds } from "../../src/domain/token-operation.js";

describe("provider worker RPC routing", () => {
  it("rejects unsupported handlers and sanitizes every public error family", async () => {
    const router = new ProviderWorkerRpcRouter({});
    await expect(router.handle(request("health", {}))).rejects.toMatchObject({
      code: "METHOD_NOT_SUPPORTED",
      retriable: false
    });

    expect(sanitizeWorkerError(new WorkerRpcError("WORKER_UNAVAILABLE"))).toEqual(
      publicError("WORKER_UNAVAILABLE")
    );
    expect(sanitizeWorkerError(new WorkerJournalError("JOURNAL_UNAVAILABLE", "private", true))).toEqual(
      publicError("JOURNAL_UNAVAILABLE", true)
    );
    expect(sanitizeWorkerError(new Error("private provider failure"))).toEqual(
      publicError("PROVIDER_ERROR", false)
    );
  });

  it("routes every curated EOA and CA method to the owning provider", async () => {
    const eoa = fakeEoa();
    const ca = fakeCa();
    const router = createProviderWorkerRpcRouter(eoa as never, ca as never);

    await expect(
      router.handle(request("health", { requiredDispatchOperations: [...workerDispatchOperationValues] }))
    ).resolves.toMatchObject({
      healthy: true,
      journalReady: true,
      protocolVersion: 1,
      dispatchOperations: [...workerDispatchOperationValues]
    });
    await expect(router.handle(request("provisionWallet", { walletType: "EOA" }))).resolves.toEqual({ owner: "eoa" });
    await expect(router.handle(request("provisionWallet", { walletType: "CA" }))).resolves.toEqual({ owner: "ca" });
    await expect(router.handle(request("getProvision", { provisioningId: "provision_eoa" }))).resolves.toEqual({ owner: "eoa" });
    await expect(router.handle(request("getBalance", { address: "ELF_A_AELF" }))).resolves.toEqual({ balance: "1" });
    await expect(router.handle(request("getPortfolio", { address: "ELF_A_AELF" }))).resolves.toEqual({ assets: [] });
    await expect(router.handle(request("getTokenList", { address: "ELF_A_AELF" }))).resolves.toEqual({ tokens: [] });
    await expect(router.handle(request("estimateTransferFee", { symbol: "ELF" }))).resolves.toEqual({ rawAmount: "1" });
    await expect(router.handle(request("viewContract", { methodName: "Get" }))).resolves.toEqual({ value: "ok" });
    await expect(router.handle(request("startCaAuthorization", { sessionId: "session" }))).resolves.toEqual({ status: "STARTED" });
    await expect(router.handle(request("sendCaChallenge", { sessionId: "session" }))).resolves.toEqual({ status: "SENT" });
    await expect(router.handle(request("submitCaProof", { sessionId: "session" }))).resolves.toEqual({ status: "READY" });
    await expect(router.handle(request("getCaAuthorization", { sessionId: "session" }))).resolves.toEqual({ status: "READY" });
    await expect(router.handle(request("prepareDispatch", { walletType: "EOA" }))).resolves.toEqual({ owner: "eoa-signer" });
    await expect(router.handle(request("prepareDispatch", { walletType: "CA" }))).resolves.toEqual({ owner: "ca-signer" });
    await expect(router.handle(request("submitDispatch", { dispatchRef: "dispatch_eoa" }))).resolves.toEqual({ owner: "eoa-submit" });
    await expect(router.handle(request("getDispatch", { dispatchRef: "dispatch_eoa" }))).resolves.toEqual({ owner: "eoa-dispatch" });

    expect(eoa.provisionWallet).toHaveBeenCalledOnce();
    expect(ca.provisionWallet).toHaveBeenCalledOnce();
    expect(eoa.prepareDispatch).toHaveBeenCalledOnce();
    expect(ca.prepareDispatch).toHaveBeenCalledOnce();
  });

  it("advertises the deterministic Token effect catalog without adding provider-native RPC methods", async () => {
    const eoa = fakeEoa();
    const router = createProviderWorkerRpcRouter(eoa as never);

    await expect(router.handle(request("health", {}))).resolves.toMatchObject({
      methods: [...workerMethodValues],
      dispatchOperations: [...workerDispatchOperationValues]
    });
    expect(workerDispatchOperationValues.slice(-tokenOperationKinds.length)).toEqual(tokenOperationKinds);
    expect(workerMethodValues).not.toEqual(
      expect.arrayContaining([
        "executeProvider",
        "sendRawTransaction",
        "buySeed",
        "createToken",
        "issueToken"
      ])
    );

    for (const method of [
      "executeProvider",
      "sendRawTransaction",
      "buySeed",
      "createToken",
      "issueToken"
    ]) {
      expect(() => parseWorkerRequest(request(method, {}))).toThrow(/unknown worker method/iu);
    }
  });

  it("routes Token prepare to EOA exactly once and rejects CA without fallback", async () => {
    const eoa = fakeEoa();
    const ca = fakeCa();
    const router = createProviderWorkerRpcRouter(eoa as never, ca as never);
    const tokenPayload = {
      walletType: "EOA",
      operation: "TOKEN_CREATE"
    };

    await expect(router.handle(request("prepareDispatch", tokenPayload))).resolves.toEqual({
      owner: "eoa-signer"
    });
    await expect(
      router.handle(request("prepareDispatch", { ...tokenPayload, walletType: "CA" }))
    ).rejects.toMatchObject({ code: "METHOD_NOT_SUPPORTED", retriable: false });

    expect(eoa.prepareDispatch).toHaveBeenCalledOnce();
    expect(ca.prepareDispatch).not.toHaveBeenCalled();
  });

  it("rejects unknown Token operations and secret or mutable execution fields at the RPC parser", () => {
    const basePayload = {
      dispatchRef: "dispatch_token",
      prepareId: "prepare_token",
      payloadHash: "a".repeat(64),
      walletType: "EOA",
      walletRef: "wallet_token",
      operation: "TOKEN_CREATE",
      chainId: "AELF",
      immutablePayload: { safe: "metadata" }
    };

    expect(() => parseWorkerRequest(request("prepareDispatch", basePayload))).not.toThrow();
    expect(() =>
      parseWorkerRequest(
        request("prepareDispatch", { ...basePayload, operation: "TOKEN_ARBITRARY" })
      )
    ).toThrow(/operation is not supported/iu);

    for (const forbidden of [
      "privateKey",
      "signedBytes",
      "rawTransaction",
      "providerPayload",
      "providerCommand"
    ]) {
      expect(() =>
        parseWorkerRequest(
          request("prepareDispatch", {
            ...basePayload,
            immutablePayload: { safe: "metadata", [forbidden]: "forbidden-value" }
          })
        )
      ).toThrow(/forbidden|invalid JSON field/iu);
    }

    for (const forbidden of ["provider", "providerMethod", "contractMethod", "rawTx"]) {
      expect(() =>
        parseWorkerRequest(
          request("prepareDispatch", { ...basePayload, [forbidden]: "mutable-execution-input" })
        )
      ).toThrow(/additional field/iu);
    }
  });

  it("falls through only for exact missing-record errors and preserves the original error without CA", async () => {
    const eoa = fakeEoa();
    const ca = fakeCa();
    eoa.getProvision.mockRejectedValueOnce(new WorkerRpcError("RESOURCE_NOT_FOUND", false));
    eoa.submitDispatch.mockRejectedValueOnce(new WorkerJournalError("DISPATCH_NOT_FOUND", "missing"));
    eoa.getDispatch.mockRejectedValueOnce(new WorkerRpcError("DISPATCH_NOT_FOUND", false));
    const router = createProviderWorkerRpcRouter(eoa as never, ca as never);

    await expect(router.handle(request("getProvision", { provisioningId: "provision_ca" }))).resolves.toEqual({ owner: "ca" });
    await expect(router.handle(request("submitDispatch", { dispatchRef: "dispatch_ca" }))).resolves.toEqual({ owner: "ca-submit" });
    await expect(router.handle(request("getDispatch", { dispatchRef: "dispatch_ca" }))).resolves.toEqual({ owner: "ca-dispatch" });

    eoa.getProvision.mockRejectedValueOnce(new WorkerRpcError("PROVIDER_ERROR", false));
    await expect(router.handle(request("getProvision", { provisioningId: "broken" }))).rejects.toMatchObject({
      code: "PROVIDER_ERROR"
    });

    const withoutCa = createProviderWorkerRpcRouter(eoa as never);
    eoa.getProvision.mockRejectedValueOnce(new WorkerRpcError("RESOURCE_NOT_FOUND", false));
    await expect(withoutCa.handle(request("getProvision", { provisioningId: "missing" }))).rejects.toMatchObject({
      code: "RESOURCE_NOT_FOUND"
    });
    await expect(withoutCa.handle(request("startCaAuthorization", {}))).rejects.toMatchObject({
      code: "METHOD_NOT_SUPPORTED"
    });
    await expect(withoutCa.handle(request("getProvision", { provisioningId: 42 }))).rejects.toMatchObject({
      code: "INVALID_REQUEST"
    });
    await expect(withoutCa.handle(request("getCaAuthorization", { sessionId: 42 }))).rejects.toMatchObject({
      code: "METHOD_NOT_SUPPORTED"
    });
  });
});

function request(method: string, payload: Record<string, unknown>) {
  return {
    version: 1,
    requestId: `request_${method}`,
    traceId: `trace_${method}`,
    method,
    payload
  } as never;
}

function fakeEoa() {
  return {
    provisionWallet: vi.fn(async () => ({ owner: "eoa" })),
    getProvision: vi.fn(async () => ({ owner: "eoa" })),
    getBalance: vi.fn(async () => ({ balance: "1" })),
    getPortfolio: vi.fn(async () => ({ assets: [] })),
    getTokenList: vi.fn(async () => ({ tokens: [] })),
    estimateTransferFee: vi.fn(async () => ({ rawAmount: "1" })),
    viewContract: vi.fn(async () => ({ value: "ok" })),
    prepareDispatch: vi.fn(async () => ({ owner: "eoa-signer" })),
    submitDispatch: vi.fn(async () => ({ owner: "eoa-submit" })),
    getDispatch: vi.fn(async () => ({ owner: "eoa-dispatch" }))
  };
}

function fakeCa() {
  return {
    isHealthy: vi.fn(() => true),
    provisionWallet: vi.fn(async () => ({ owner: "ca" })),
    getProvision: vi.fn(async () => ({ owner: "ca" })),
    startCaAuthorization: vi.fn(async () => ({ status: "STARTED" })),
    sendCaChallenge: vi.fn(async () => ({ status: "SENT" })),
    submitCaProof: vi.fn(async () => ({ status: "READY" })),
    getCaAuthorization: vi.fn(async () => ({ status: "READY" })),
    prepareDispatch: vi.fn(async () => ({ owner: "ca-signer" })),
    submitDispatch: vi.fn(async () => ({ owner: "ca-submit" })),
    getDispatch: vi.fn(async () => ({ owner: "ca-dispatch" }))
  };
}
