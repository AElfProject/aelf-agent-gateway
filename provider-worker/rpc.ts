import {
  workerMethodValues,
  workerDispatchOperationValues,
  providerWorkerProtocolVersion,
  workerPublicErrorCatalog,
  type WorkerMethod,
  type WorkerPublicError,
  type WorkerPublicErrorCode,
  type WorkerRequestFor,
  type WorkerResultFor,
  type TokenWorkerDispatchOperation,
  tokenWorkerDispatchOperationValues
} from "../src/adapters/provider-worker-contract.js";
import { WalletTypeSignerRouter } from "../src/adapters/wallet-type-signer.js";
import { WorkerJournalError } from "./journal.js";
import type { CaWorkerProvider } from "./providers/ca.js";
import type { EoaWorkerProvider } from "./providers/eoa.js";

export type ProviderWorkerMethodHandlers = {
  [M in WorkerMethod]?: (
    payload: WorkerRequestFor<M>["payload"],
    request: WorkerRequestFor<M>
  ) => Promise<WorkerResultFor<M>>;
};

export class WorkerRpcError extends Error {
  constructor(
    readonly code: WorkerPublicErrorCode,
    readonly retriable = workerPublicErrorCatalog[code].retriable
  ) {
    super(workerPublicErrorCatalog[code].message);
    this.name = "WorkerRpcError";
  }
}

export class ProviderWorkerRpcRouter {
  constructor(private readonly handlers: ProviderWorkerMethodHandlers) {}

  async handle(request: WorkerRequestFor<WorkerMethod>): Promise<unknown> {
    const handler = this.handlers[request.method] as
      | ((payload: unknown, request: WorkerRequestFor<WorkerMethod>) => Promise<unknown>)
      | undefined;
    if (handler === undefined) {
      throw new WorkerRpcError("METHOD_NOT_SUPPORTED", false);
    }
    return await handler(request.payload, request);
  }
}

export function createProviderWorkerRpcRouter(
  eoa: EoaWorkerProvider,
  ca?: CaWorkerProvider
): ProviderWorkerRpcRouter {
  const signer =
    ca === undefined ? eoa : new WalletTypeSignerRouter({ EOA: eoa, CA: ca });
  return new ProviderWorkerRpcRouter({
    health: async () => ({
      healthy: ca?.isHealthy() ?? true,
      protocolVersion: providerWorkerProtocolVersion,
      journalReady: ca?.isHealthy() ?? true,
      methods: [...workerMethodValues],
      dispatchOperations: [...workerDispatchOperationValues]
    }),
    provisionWallet: async (payload) =>
      payload.walletType === "CA"
        ? await requireCa(ca).provisionWallet(payload as never)
        : await eoa.provisionWallet(payload as never),
    getProvision: async (payload) => {
      const provisioningId = readStringField(payload, "provisioningId");
      return await resolveAcrossWalletProviders(
        async () => await eoa.getProvision(provisioningId),
        ca === undefined ? undefined : async () => await ca.getProvision(provisioningId)
      );
    },
    getBalance: async (payload) => await eoa.getBalance(payload as never),
    getPortfolio: async (payload) => await eoa.getPortfolio(payload as never),
    getTokenList: async (payload) => await eoa.getTokenList(payload as never),
    estimateTransferFee: async (payload) => await eoa.estimateTransferFee(payload),
    viewContract: async (payload) => await eoa.viewContract(payload as never),
    startCaAuthorization: async (payload) =>
      await requireCa(ca).startCaAuthorization(payload as never),
    sendCaChallenge: async (payload) =>
      await requireCa(ca).sendCaChallenge(payload as never),
    submitCaProof: async (payload) =>
      await requireCa(ca).submitCaProof(payload as never),
    getCaAuthorization: async (payload) =>
      await requireCa(ca).getCaAuthorization(readStringField(payload, "sessionId")),
    prepareDispatch: async (payload) => {
      if (isTokenOperation(payload.operation) && payload.walletType !== "EOA") {
        throw new WorkerRpcError("METHOD_NOT_SUPPORTED", false);
      }
      return await signer.prepareDispatch(payload);
    },
    submitDispatch: async (payload) =>
      await resolveAcrossWalletProviders(
        async () => await eoa.submitDispatch(payload),
        ca === undefined ? undefined : async () => await ca.submitDispatch(payload)
      ),
    getDispatch: async (payload) => {
      const dispatchRef = readStringField(payload, "dispatchRef");
      return await resolveAcrossWalletProviders(
        async () => await eoa.getDispatch(dispatchRef),
        ca === undefined ? undefined : async () => await ca.getDispatch(dispatchRef)
      );
    }
  });
}

export function sanitizeWorkerError(error: unknown): WorkerPublicError {
  if (error instanceof WorkerRpcError) {
    return publicError(error.code, error.retriable);
  }
  if (error instanceof WorkerJournalError) {
    return publicError(error.code, error.retriable);
  }
  return publicError("PROVIDER_ERROR", false);
}

export function publicError(
  code: WorkerPublicErrorCode,
  retriable = workerPublicErrorCatalog[code].retriable
): WorkerPublicError {
  return {
    code,
    message: workerPublicErrorCatalog[code].message,
    retriable
  };
}

function readStringField(payload: Record<string, unknown>, field: string): string {
  const value = payload[field];
  if (typeof value !== "string") {
    throw new WorkerRpcError("INVALID_REQUEST", false);
  }
  return value;
}

function requireCa(provider: CaWorkerProvider | undefined): CaWorkerProvider {
  if (provider === undefined) {
    throw new WorkerRpcError("METHOD_NOT_SUPPORTED", false);
  }
  return provider;
}

async function resolveAcrossWalletProviders<Result>(
  eoa: () => Promise<Result>,
  ca: (() => Promise<Result>) | undefined
): Promise<Result> {
  try {
    return await eoa();
  } catch (error) {
    if (!isMissingProviderRecord(error)) {
      throw error;
    }
    if (ca === undefined) {
      throw error;
    }
  }
  return await ca();
}

function isMissingProviderRecord(error: unknown): boolean {
  return (
    (error instanceof WorkerRpcError &&
      (error.code === "RESOURCE_NOT_FOUND" || error.code === "DISPATCH_NOT_FOUND")) ||
    (error instanceof WorkerJournalError && error.code === "DISPATCH_NOT_FOUND")
  );
}

function isTokenOperation(value: string): value is TokenWorkerDispatchOperation {
  return tokenWorkerDispatchOperationValues.includes(value as TokenWorkerDispatchOperation);
}
