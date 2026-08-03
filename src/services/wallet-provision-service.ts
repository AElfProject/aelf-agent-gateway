import { randomUUID } from "node:crypto";
import {
  PortkeyEoaAdapterError,
  type PortkeyEoaAdapter
} from "../adapters/portkey-eoa-adapter.js";
import {
  providerWorkerProtocolVersion,
  type ProviderWorkerRpc,
  type WorkerMethod,
  type WorkerPayloadFor,
  type WorkerResultFor
} from "../adapters/provider-worker-contract.js";
import type { CaAuthSessionRepository } from "../db/repositories/ca-auth-session-repository.js";
import type {
  WalletProvision,
  WalletProvisionRepository
} from "../db/repositories/wallet-provision-repository.js";
import type { WalletProfileRepository } from "../db/repositories/wallet-profile-repository.js";
import {
  AtomicPersistenceError,
  type GatewayUnitOfWork
} from "../db/unit-of-work.js";
import {
  computeWalletProvisionPayloadHash,
  createDeterministicWalletId,
  maskLoginIdentifier,
  normalizeWalletProvisionRequest,
  parseWorkerWalletProvisionResult,
  toWalletProvisionPublic,
  toWorkerStorageRef,
  type CreateWalletProvisionRequest,
  type NormalizedWalletProvisionRequest,
  type WorkerWalletProvisionResult
} from "../domain/wallet-provision.js";
import { GatewayHttpError } from "../schemas/errors.js";
import type { NyxIdentityContext } from "./nyx-identity-service.js";
import type { WalletProvisionPublic } from "./production-closure-types.js";
import { toPublicWallet, type AelfWalletPublic } from "./wallet-service.js";

export type CreateWalletProvisionOutcome =
  | { statusCode: 201; body: AelfWalletPublic }
  | { statusCode: 202; body: WalletProvisionPublic };

export interface WalletProvisionServiceDependencies {
  unitOfWork: GatewayUnitOfWork;
  walletProvisionRepository: WalletProvisionRepository;
  caAuthSessionRepository: CaAuthSessionRepository;
  walletRepository: WalletProfileRepository;
  worker?: ProviderWorkerRpc;
  eoaAdapter?: PortkeyEoaAdapter;
  caEnabled: boolean;
  preferWorkerForEoa: boolean;
}

export interface WalletProvisionServiceOptions {
  now?: () => Date;
  idFactory?: () => string;
  requestIdFactory?: () => string;
  traceIdFactory?: () => string;
  ttlMs?: number;
}

class WorkerProvisionError extends Error {
  constructor(
    readonly code: string,
    readonly retriable: boolean
  ) {
    super(code);
    this.name = "WorkerProvisionError";
  }
}

export class WalletProvisionService {
  private readonly inFlight = new Map<string, Promise<CreateWalletProvisionOutcome>>();
  private readonly ttlMs: number;

  constructor(
    private readonly dependencies: WalletProvisionServiceDependencies,
    private readonly options: WalletProvisionServiceOptions = {}
  ) {
    this.ttlMs = options.ttlMs ?? 15 * 60 * 1_000;
    if (!Number.isInteger(this.ttlMs) || this.ttlMs < 60_000 || this.ttlMs > 24 * 60 * 60 * 1_000) {
      throw new Error("Wallet provision TTL must be between one minute and one day");
    }
  }

  async create(
    identity: NyxIdentityContext,
    input: CreateWalletProvisionRequest
  ): Promise<CreateWalletProvisionOutcome> {
    const ownerNyxUserId = requireOwner(identity);
    let normalized: NormalizedWalletProvisionRequest;
    try {
      normalized = normalizeWalletProvisionRequest(input);
    } catch (error) {
      throw invalidWalletProvision(error);
    }
    if (normalized.walletType === "CA" && !this.dependencies.caEnabled) {
      throw new GatewayHttpError("Portkey CA wallet support is disabled by policy", {
        code: "CA_WALLET_DISABLED",
        statusCode: 403,
        retriable: false
      });
    }
    const now = this.now();
    let provision: WalletProvision;
    try {
      provision = await this.dependencies.unitOfWork.createOrGetWalletProvision({
        id: `provision_${this.options.idFactory?.() ?? randomUUID()}`,
        ownerNyxUserId,
        walletType: normalized.walletType,
        ...(normalized.label === undefined ? {} : { label: normalized.label }),
        idempotencyKey: normalized.idempotencyKey,
        payloadHash: computeWalletProvisionPayloadHash(normalized),
        maskedIdentifier: maskLoginIdentifier(normalized.loginIdentifier) ?? null,
        expiresAt: new Date(now.getTime() + this.ttlMs),
        createdAt: now,
        updatedAt: now
      });
    } catch (error) {
      throw mapAtomicError(error);
    }

    if (provision.status === "ACTIVE") {
      return { statusCode: 201, body: await this.requireProvisionWallet(ownerNyxUserId, provision) };
    }

    const running = this.inFlight.get(provision.id);
    if (running !== undefined) {
      return await running;
    }
    const execution = this.resume(ownerNyxUserId, provision, normalized);
    this.inFlight.set(provision.id, execution);
    try {
      return await execution;
    } finally {
      if (this.inFlight.get(provision.id) === execution) {
        this.inFlight.delete(provision.id);
      }
    }
  }

  async get(identity: NyxIdentityContext, provisioningId: string): Promise<WalletProvisionPublic> {
    const ownerNyxUserId = requireOwner(identity);
    const provision = await this.dependencies.walletProvisionRepository.getByOwner(
      ownerNyxUserId,
      normalizeIdentifier("provisioningId", provisioningId)
    );
    if (provision === undefined) {
      throw provisionNotFound();
    }
    if (provision.status === "PROVISIONING") {
      const result = await this.getWorkerProvision(provision);
      if (result.status === "ACTIVE") {
        const finalized = await this.finalizeActive(ownerNyxUserId, provision, result);
        return toWalletProvisionPublic(finalized.provision);
      }
    }
    return await this.toPublicProvision(provision);
  }

  async finalizeCaProvision(
    ownerNyxUserId: string,
    provisioningId: string,
    caSessionId: string
  ): Promise<AelfWalletPublic | undefined> {
    const provision = await this.dependencies.walletProvisionRepository.getByOwner(
      ownerNyxUserId,
      provisioningId
    );
    if (provision === undefined || provision.walletType !== "CA") {
      throw provisionNotFound();
    }
    const result = await this.getWorkerProvision(provision);
    if (result.status !== "ACTIVE") {
      return undefined;
    }
    const finalized = await this.finalizeActive(ownerNyxUserId, provision, result, caSessionId);
    return toPublicWallet(finalized.wallet);
  }

  private async resume(
    ownerNyxUserId: string,
    provision: WalletProvision,
    input: NormalizedWalletProvisionRequest
  ): Promise<CreateWalletProvisionOutcome> {
    if (provision.status === "AUTH_REQUIRED" || provision.status === "PROVISIONING") {
      return { statusCode: 202, body: await this.toPublicProvision(provision) };
    }
    const providerRef = provision.providerRef ?? provision.id;
    let current = provision;
    try {
      const transition = await this.dependencies.walletProvisionRepository.transition(
        ownerNyxUserId,
        provision.id,
        {
          expectedStatuses: provision.status === "FAILED" ? ["FAILED"] : ["PENDING"],
          status: "PROVISIONING",
          providerRef,
          errorCode: null,
          ...(provision.status === "FAILED"
            ? { expectedProviderRef: providerRef, retriable: true }
            : {}),
          updatedAt: this.now()
        }
      );
      if (transition.outcome === "NOT_FOUND") {
        throw provisionNotFound();
      }
      current = transition.provision;
      if (transition.outcome === "STATE_MISMATCH" && current.status !== "PROVISIONING") {
        return { statusCode: 202, body: await this.toPublicProvision(current) };
      }

      const result = await this.provisionWithProvider(ownerNyxUserId, current.id, input);
      if (result.status === "ACTIVE") {
        const finalized = await this.finalizeActive(ownerNyxUserId, current, result);
        return { statusCode: 201, body: toPublicWallet(finalized.wallet) };
      }
      if (result.status === "PROVISIONING") {
        return { statusCode: 202, body: await this.toPublicProvision(current) };
      }
      const next = await this.dependencies.walletProvisionRepository.transition(
        ownerNyxUserId,
        current.id,
        {
          expectedStatuses: ["PROVISIONING"],
          status: result.status,
          providerRef: result.providerRef ?? providerRef,
          maskedIdentifier: result.maskedIdentifier ?? current.maskedIdentifier,
          errorCode: null,
          updatedAt: this.now()
        }
      );
      if (next.outcome === "NOT_FOUND") {
        throw provisionNotFound();
      }
      return { statusCode: 202, body: await this.toPublicProvision(next.provision) };
    } catch (error) {
      if (error instanceof GatewayHttpError) {
        throw error;
      }
      await this.markFailed(ownerNyxUserId, current, error);
      throw mapProviderError(error);
    }
  }

  private async provisionWithProvider(
    ownerNyxUserId: string,
    provisioningId: string,
    input: NormalizedWalletProvisionRequest
  ): Promise<WorkerWalletProvisionResult> {
    if (
      input.walletType === "EOA" &&
      !this.dependencies.preferWorkerForEoa &&
      this.dependencies.eoaAdapter !== undefined
    ) {
      return await this.provisionEoaWithAdapter(ownerNyxUserId, provisioningId, input);
    }

    if (this.dependencies.worker !== undefined) {
      const result = await this.requestWorker("provisionWallet", {
        provisioningId,
        walletType: input.walletType,
        ...(input.label === undefined ? {} : { label: input.label }),
        ...(input.chainId === undefined ? {} : { chainId: input.chainId }),
        ...(input.loginIdentifier === undefined
          ? {}
          : { loginIdentifier: input.loginIdentifier })
      });
      return parseWorkerWalletProvisionResult(result, provisioningId, input.walletType);
    }

    if (input.walletType === "EOA" && this.dependencies.eoaAdapter !== undefined) {
      return await this.provisionEoaWithAdapter(ownerNyxUserId, provisioningId, input);
    }

    throw new WorkerProvisionError("WORKER_UNAVAILABLE", true);
  }

  private async provisionEoaWithAdapter(
    ownerNyxUserId: string,
    provisioningId: string,
    input: NormalizedWalletProvisionRequest
  ): Promise<WorkerWalletProvisionResult> {
    const adapter = this.dependencies.eoaAdapter;
    if (adapter === undefined) {
      throw new WorkerProvisionError("WORKER_UNAVAILABLE", true);
    }
    const metadata = await adapter.createWallet({
      ownerNyxUserId,
      provisioningId,
      ...(input.label === undefined ? {} : { label: input.label })
    });
    return parseWorkerWalletProvisionResult(
      {
        provisioningId,
        walletType: "EOA",
        status: "ACTIVE",
        providerRef: metadata.providerWalletId ?? metadata.baseAddress,
        baseAddress: metadata.baseAddress,
        aelfAddress: metadata.aelfAddress,
        tdvvAddress: metadata.tdvvAddress,
        expiresAt: new Date(this.now().getTime() + this.ttlMs).toISOString()
      },
      provisioningId,
      "EOA"
    );
  }

  private async getWorkerProvision(provision: WalletProvision): Promise<WorkerWalletProvisionResult> {
    const result = await this.requestWorker("getProvision", { provisioningId: provision.id });
    return parseWorkerWalletProvisionResult(result, provision.id, provision.walletType);
  }

  private async finalizeActive(
    ownerNyxUserId: string,
    provision: WalletProvision,
    result: WorkerWalletProvisionResult,
    caSessionId?: string
  ) {
    if (
      result.providerRef === undefined ||
      result.baseAddress === undefined ||
      result.aelfAddress === undefined ||
      result.tdvvAddress === undefined
    ) {
      throw new WorkerProvisionError("PROVIDER_ERROR", false);
    }
    let current = provision;
    if (current.status !== "PROVISIONING") {
      const transition = await this.dependencies.walletProvisionRepository.transition(
        ownerNyxUserId,
        current.id,
        {
          expectedStatuses: [current.status],
          status: "PROVISIONING",
          providerRef: result.providerRef,
          errorCode: null,
          ...(current.status === "FAILED"
            ? { expectedProviderRef: current.providerRef ?? result.providerRef, retriable: true }
            : {}),
          updatedAt: this.now()
        }
      );
      if (transition.outcome === "NOT_FOUND") {
        throw provisionNotFound();
      }
      current = transition.provision;
    }

    const existingWallets = await this.dependencies.walletRepository.listByOwner(ownerNyxUserId);
    try {
      return await this.dependencies.unitOfWork.finalizeWalletProvision({
        ownerNyxUserId,
        provisionId: current.id,
        wallet: {
          id: createDeterministicWalletId(current.id),
          ownerNyxUserId,
          walletType: current.walletType,
          label: current.label,
          baseAddress: result.baseAddress,
          aelfAddress: result.aelfAddress,
          tdvvAddress: result.tdvvAddress,
          storageRef: toWorkerStorageRef(current.walletType, result.providerRef),
          active: existingWallets.length === 0,
          caHash: result.caHash ?? null,
          caAddress: result.caAddress ?? null,
          createdAt: this.now(),
          updatedAt: this.now()
        },
        ...(caSessionId === undefined ? {} : { caSessionId }),
        updatedAt: this.now()
      });
    } catch (error) {
      throw mapAtomicError(error);
    }
  }

  private async requireProvisionWallet(
    ownerNyxUserId: string,
    provision: WalletProvision
  ): Promise<AelfWalletPublic> {
    if (provision.walletId === null) {
      throw new GatewayHttpError("Active wallet provision has no wallet profile", {
        code: "WALLET_PROVISION_INTEGRITY_ERROR",
        statusCode: 500,
        retriable: false
      });
    }
    const wallet = await this.dependencies.walletRepository.getByOwner(
      ownerNyxUserId,
      provision.walletId
    );
    if (wallet === undefined) {
      throw new GatewayHttpError("Active wallet provision has no wallet profile", {
        code: "WALLET_PROVISION_INTEGRITY_ERROR",
        statusCode: 500,
        retriable: false
      });
    }
    return toPublicWallet(wallet);
  }

  private async toPublicProvision(provision: WalletProvision): Promise<WalletProvisionPublic> {
    const session =
      provision.walletType === "CA"
        ? await this.dependencies.caAuthSessionRepository.findByTarget(
            provision.ownerNyxUserId,
            "WALLET_CREATE",
            provision.id
          )
        : undefined;
    return toWalletProvisionPublic(provision, session?.id);
  }

  private async markFailed(
    ownerNyxUserId: string,
    provision: WalletProvision,
    error: unknown
  ): Promise<void> {
    if (provision.status !== "PROVISIONING") {
      return;
    }
    await this.dependencies.walletProvisionRepository.transition(ownerNyxUserId, provision.id, {
      expectedStatuses: ["PROVISIONING"],
      status: "FAILED",
      errorCode: publicProviderErrorCode(error),
      updatedAt: this.now()
    });
  }

  private async requestWorker<M extends WorkerMethod>(
    method: M,
    payload: WorkerPayloadFor<M>
  ): Promise<WorkerResultFor<M>> {
    const worker = this.dependencies.worker;
    if (worker === undefined) {
      throw new WorkerProvisionError("WORKER_UNAVAILABLE", true);
    }
    let response;
    try {
      response = await worker.request({
        version: providerWorkerProtocolVersion,
        requestId: normalizeIdentifier(
          "requestId",
          this.options.requestIdFactory?.() ?? `request_${randomUUID()}`
        ),
        traceId: normalizeIdentifier(
          "traceId",
          this.options.traceIdFactory?.() ?? `wallet_provision_${randomUUID()}`
        ),
        method,
        payload
      } as never);
    } catch {
      throw new WorkerProvisionError("WORKER_UNAVAILABLE", true);
    }
    if (!response.ok) {
      throw new WorkerProvisionError(response.error.code, response.error.retriable);
    }
    return response.result as WorkerResultFor<M>;
  }

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }
}

function requireOwner(identity: NyxIdentityContext): string {
  if (identity.userId === undefined) {
    throw new GatewayHttpError("NyxID user identity is required", {
      code: "UNAUTHORIZED",
      statusCode: 401,
      retriable: false
    });
  }
  return identity.userId;
}

function normalizeIdentifier(field: string, value: string): string {
  const normalized = value.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(normalized)) {
    throw new GatewayHttpError(`${field} is invalid`, {
      code: "INVALID_REQUEST",
      statusCode: 400,
      retriable: false
    });
  }
  return normalized;
}

function invalidWalletProvision(error: unknown): GatewayHttpError {
  return new GatewayHttpError(error instanceof Error ? error.message : "Wallet provision request is invalid", {
    code: "INVALID_WALLET_PROVISION",
    statusCode: 400,
    retriable: false
  });
}

function provisionNotFound(): GatewayHttpError {
  return new GatewayHttpError("Wallet provision was not found for NyxID owner", {
    code: "WALLET_PROVISION_NOT_FOUND",
    statusCode: 404,
    retriable: false
  });
}

function mapAtomicError(error: unknown): GatewayHttpError {
  if (!(error instanceof AtomicPersistenceError)) {
    throw error;
  }
  if (error.code === "IDEMPOTENCY_PAYLOAD_MISMATCH") {
    return new GatewayHttpError("Idempotency key is bound to a different wallet payload", {
      code: error.code,
      statusCode: 409,
      retriable: false
    });
  }
  if (error.code === "CA_AUTH_REQUIRED") {
    return new GatewayHttpError("READY CA authorization is required", {
      code: error.code,
      statusCode: 409,
      retriable: false
    });
  }
  return new GatewayHttpError("Wallet provision state changed concurrently", {
    code: error.code,
    statusCode: 409,
    retriable: false
  });
}

function mapProviderError(error: unknown): GatewayHttpError {
  if (error instanceof GatewayHttpError) {
    return error;
  }
  if (error instanceof PortkeyEoaAdapterError) {
    const unavailable = error.code === "PORTKEY_EOA_PROVIDER_UNAVAILABLE";
    return new GatewayHttpError(error.message, {
      code: unavailable ? "WALLET_PROVIDER_UNAVAILABLE" : "WALLET_PROVIDER_INVALID_RESPONSE",
      statusCode: unavailable ? 503 : 502,
      retriable: unavailable
    });
  }
  const retriable = error instanceof WorkerProvisionError ? error.retriable : true;
  return new GatewayHttpError("Wallet provider is unavailable", {
    code: "WALLET_PROVIDER_UNAVAILABLE",
    statusCode: retriable ? 503 : 502,
    retriable
  });
}

function publicProviderErrorCode(error: unknown): string {
  if (error instanceof PortkeyEoaAdapterError) {
    return error.code === "PORTKEY_EOA_PROVIDER_UNAVAILABLE"
      ? "WALLET_PROVIDER_UNAVAILABLE"
      : "WALLET_PROVIDER_INVALID_RESPONSE";
  }
  return error instanceof WorkerProvisionError && /^[A-Z0-9_]{1,120}$/u.test(error.code)
    ? error.code
    : "WALLET_PROVIDER_UNAVAILABLE";
}
