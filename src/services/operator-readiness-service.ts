import type { NyxIdIdentityMode } from "../config/identity.js";
import type { ProviderWorkerMode } from "../config/provider-worker.js";
import type { GatewayWriteMode } from "../config/write-mode.js";
import type { AelfNodeRoutingMode } from "../config/provider-endpoints.js";
import type { StorageBackendDiagnostics } from "../db/client.js";
import type {
  ApprovalEventRepository,
  ApprovalReadinessSnapshot
} from "../db/repositories/approval-event-repository.js";
import type { TxDispatchRepository } from "../db/repositories/tx-dispatch-repository.js";
import {
  nyxIdForbiddenOperationIds,
  nyxIdRequiredOperationIds
} from "../domain/nyxid-catalog-contract.js";
import type { AuditService } from "./audit-service.js";

export type OperatorReadinessStatus = "ready" | "degraded";
export type OperatorCapabilityStatus = OperatorReadinessStatus | "disabled";

export const approvalReadinessRemediationCodes = [
  "APPROVAL_SESSION_REQUIRED",
  "APPROVAL_OWNER_MISMATCH",
  "APPROVAL_PUSH_NOT_READY",
  "APPROVAL_WORKER_STOPPED",
  "APPROVAL_POLLER_STALE",
  "APPROVAL_PROVIDER_UNAVAILABLE",
  "APPROVAL_DELIVERY_AMBIGUOUS",
  "APPROVAL_PROJECTOR_COVERAGE_INCOMPLETE"
] as const;

export type ApprovalReadinessRemediationCode =
  (typeof approvalReadinessRemediationCodes)[number];

export interface ApprovalProviderRuntimeReadiness {
  provider: "LOCAL" | "NYXID";
  status: OperatorReadinessStatus;
  readOnlyReady: true;
  writeReady: boolean;
  session: {
    status: OperatorCapabilityStatus | "unknown";
    ownerMatch: "disabled" | "unknown" | "verified" | "mismatch";
  };
  push: {
    required: boolean;
    status: OperatorCapabilityStatus | "unknown";
    deviceRegistered: boolean;
  };
  worker: { status: OperatorCapabilityStatus };
  poller: {
    status: OperatorCapabilityStatus;
    freshness: "disabled" | "unknown" | "fresh" | "stale";
  };
  queue: {
    status: OperatorReadinessStatus | "unavailable";
    queued: number;
    retry: number;
    ambiguous: number;
  };
  lastSuccessAgeSeconds?: number;
  remediationCodes: ApprovalReadinessRemediationCode[];
}

export interface OperatorPollerReadiness {
  enabled: boolean;
  status: OperatorCapabilityStatus;
  lastRunAt?: string;
  lastErrorCode?: string;
}

export interface OperatorRuntimeReadiness {
  writeMode: {
    mode: GatewayWriteMode;
    status: "ready" | "disabled";
  };
  worker: {
    mode: ProviderWorkerMode;
    enabled: boolean;
    configured: boolean;
    healthy: boolean;
    status: OperatorCapabilityStatus;
  };
  eoa: {
    enabled: boolean;
    configured: boolean;
    providerMode: "mock" | "real";
    status: OperatorCapabilityStatus;
  };
  ca: {
    enabled: boolean;
    configured: boolean;
    status: OperatorCapabilityStatus;
  };
  nodes: {
    mode: AelfNodeRoutingMode | "injected";
    status: OperatorReadinessStatus;
    chains: {
      AELF: OperatorChainReadiness;
      tDVV: OperatorChainReadiness;
    };
  };
  aelfscan: {
    enabled: true;
    configured: boolean;
    status: OperatorReadinessStatus;
    runtimeMode: "official-sdk" | "compatibility-http" | "injected";
  };
  identity: {
    mode: NyxIdIdentityMode;
    configured: boolean;
    jwksConfigured: boolean;
    status: OperatorReadinessStatus;
  };
  dispatch: {
    enabled: boolean;
    configured: boolean;
    reconcilerEnabled: boolean;
    unknownCount: number;
    status: OperatorCapabilityStatus;
    errorCode?: "DISPATCH_READINESS_UNAVAILABLE";
  };
  domainProviders?: OperatorDomainProviderReadiness;
}

export interface OperatorDomainPhaseReadiness {
  configured: boolean;
  status: OperatorCapabilityStatus;
}

export type OperatorDomainProviderReadiness = Record<
  "awaken" | "tomorrowDao" | "eforest",
  {
    enabled: boolean;
    read: OperatorDomainPhaseReadiness;
    prepare: OperatorDomainPhaseReadiness;
    send: OperatorDomainPhaseReadiness;
  }
>;

export interface OperatorChainReadiness {
  configured: boolean;
  status: OperatorReadinessStatus;
}

export interface OperatorReadinessSnapshot extends OperatorRuntimeReadiness {
  generatedAt: string;
  status: OperatorReadinessStatus;
  storage: SanitizedStorageReadiness;
  audit: AuditReadiness;
  approvals: ApprovalReadiness;
  approvalProvider: ApprovalProviderRuntimeReadiness;
  poller: OperatorPollerReadiness;
  catalog: CatalogReadiness;
}

export interface OperatorReadinessServiceOptions {
  storageDiagnostics: StorageBackendDiagnostics;
  auditService: AuditService;
  approvalEventRepository: ApprovalEventRepository;
  txDispatchRepository: TxDispatchRepository;
  readRuntimeReadiness: () => Promise<OperatorRuntimeReadiness>;
  readApprovalProviderReadiness?: () => Promise<ApprovalProviderRuntimeReadiness>;
  poller?: OperatorPollerReadiness;
  now?: () => Date;
}

interface SanitizedStorageReadiness {
  backend: StorageBackendDiagnostics["backend"];
  status: OperatorReadinessStatus;
  ready: boolean;
  migrationStatus: "current" | "failed" | "unknown";
  sqlite?: {
    readonly: boolean;
    busyTimeoutMs: number;
  };
  postgres?: {
    configured: boolean;
    connection: "connectionString" | "host";
    hostConfigured: boolean;
    databaseConfigured: boolean;
    userConfigured: boolean;
    sslMode: string;
    maxPoolSize: number;
    statementTimeoutMs: number;
  };
}

interface AuditReadiness {
  status: OperatorReadinessStatus;
  sampleSize: number;
  recentSuccess: number;
  recentFailure: number;
  recentSuccessCount: number;
  recentFailureCount: number;
  lastEventAt?: string;
  errorCode?: "AUDIT_READINESS_UNAVAILABLE";
}

interface ApprovalReadiness extends ApprovalReadinessSnapshot {
  status: OperatorReadinessStatus;
  pending: number;
  expired: number;
  errorCode?: "APPROVAL_READINESS_UNAVAILABLE";
}

interface CatalogReadiness {
  status: OperatorReadinessStatus;
  requiredOperationIds: number;
  forbiddenOperationIdsPresent: number;
  requiredOperationCount: number;
  forbiddenOperationCount: number;
  operatorOperationIds: string[];
  operatorOperationsInRequiredCatalog: string[];
}

const readinessSampleLimit = 500;
const operatorOnlyOperationIds = ["getAelfOperatorReadiness"] as const;

export class OperatorReadinessService {
  private readonly now: () => Date;

  constructor(private readonly options: OperatorReadinessServiceOptions) {
    this.now = options.now ?? (() => new Date());
  }

  async getReadiness(): Promise<OperatorReadinessSnapshot> {
    const generatedAt = this.now().toISOString();
    const [audit, approvals, approvalProvider, runtime, dispatchPersistence] = await Promise.all([
      this.readAuditReadiness(),
      this.readApprovalReadiness(),
      this.readApprovalProviderReadiness(),
      this.options.readRuntimeReadiness(),
      this.readDispatchPersistenceReadiness()
    ]);
    const runtimeWithDispatch: OperatorRuntimeReadiness = {
      ...runtime,
      dispatch: {
        ...runtime.dispatch,
        ...dispatchPersistence,
        status:
          dispatchPersistence.errorCode !== undefined || dispatchPersistence.unknownCount > 0
            ? "degraded"
            : runtime.dispatch.status
      }
    };
    const storage = sanitizeStorageDiagnostics(this.options.storageDiagnostics);
    const poller = this.options.poller ?? {
      enabled: false,
      status: "disabled"
    };
    const catalog = readCatalogReadiness();
    const status = calculateOverallStatus(
      storage,
      audit,
      approvals,
      approvalProvider,
      poller,
      catalog,
      runtimeWithDispatch
    );

    return {
      generatedAt,
      status,
      storage,
      audit,
      approvals,
      approvalProvider,
      poller,
      catalog,
      ...runtimeWithDispatch
    };
  }

  private async readAuditReadiness(): Promise<AuditReadiness> {
    try {
      const events = await this.options.auditService.list({ limit: readinessSampleLimit });
      const recentSuccessCount = events.filter((event) => event.status === "SUCCESS").length;
      const recentFailureCount = events.filter((event) => event.status === "FAILURE").length;
      const readiness: AuditReadiness = {
        status: "ready",
        sampleSize: events.length,
        recentSuccess: recentSuccessCount,
        recentFailure: recentFailureCount,
        recentSuccessCount,
        recentFailureCount
      };

      if (events[0]?.createdAt !== undefined) {
        readiness.lastEventAt = events[0].createdAt;
      }

      return readiness;
    } catch {
      return {
        status: "degraded",
        sampleSize: 0,
        recentSuccess: 0,
        recentFailure: 0,
        recentSuccessCount: 0,
        recentFailureCount: 0,
        errorCode: "AUDIT_READINESS_UNAVAILABLE"
      };
    }
  }

  private async readApprovalReadiness(): Promise<ApprovalReadiness> {
    try {
      const snapshot = await this.options.approvalEventRepository.getReadinessSnapshot(this.now());
      return {
        status: "ready",
        pending: snapshot.pendingCount,
        expired: snapshot.expiredCount,
        ...snapshot
      };
    } catch {
      return {
        status: "degraded",
        pending: 0,
        expired: 0,
        pendingCount: 0,
        expiredCount: 0,
        terminalCount: 0,
        errorCode: "APPROVAL_READINESS_UNAVAILABLE"
      };
    }
  }

  private async readDispatchPersistenceReadiness(): Promise<{
    unknownCount: number;
    errorCode?: "DISPATCH_READINESS_UNAVAILABLE";
  }> {
    try {
      return {
        unknownCount: await this.options.txDispatchRepository.countByState("UNKNOWN")
      };
    } catch {
      return {
        unknownCount: 0,
        errorCode: "DISPATCH_READINESS_UNAVAILABLE"
      };
    }
  }

  private async readApprovalProviderReadiness(): Promise<ApprovalProviderRuntimeReadiness> {
    if (this.options.readApprovalProviderReadiness === undefined) {
      return localApprovalProviderReadiness();
    }
    try {
      return sanitizeApprovalProviderReadiness(await this.options.readApprovalProviderReadiness());
    } catch {
      return unavailableNyxApprovalProviderReadiness();
    }
  }
}

function calculateOverallStatus(
  storage: SanitizedStorageReadiness,
  audit: AuditReadiness,
  approvals: ApprovalReadiness,
  approvalProvider: ApprovalProviderRuntimeReadiness,
  poller: OperatorPollerReadiness,
  catalog: CatalogReadiness,
  runtime: OperatorRuntimeReadiness
): OperatorReadinessStatus {
  const requiredStatuses = [
    storage.status,
    audit.status,
    approvals.status,
    approvalProvider.status,
    poller.status,
    catalog.status,
    runtime.nodes.status,
    runtime.aelfscan.status,
    runtime.identity.status,
    runtime.dispatch.status
  ];
  if (runtime.domainProviders !== undefined) {
    for (const provider of Object.values(runtime.domainProviders)) {
      requiredStatuses.push(provider.read.status, provider.prepare.status, provider.send.status);
    }
  }
  if (
    runtime.writeMode.status === "disabled" ||
    requiredStatuses.includes("degraded") ||
    (runtime.worker.enabled && runtime.worker.status !== "ready") ||
    (runtime.eoa.enabled && runtime.eoa.status !== "ready") ||
    (runtime.ca.enabled && runtime.ca.status !== "ready")
  ) {
    return "degraded";
  }
  return "ready";
}

function sanitizeStorageDiagnostics(diagnostics: StorageBackendDiagnostics): SanitizedStorageReadiness {
  const storage: SanitizedStorageReadiness = {
    backend: diagnostics.backend,
    status: "ready",
    ready: true,
    migrationStatus: "current"
  };

  if (diagnostics.sqlite !== undefined) {
    storage.sqlite = {
      readonly: diagnostics.sqlite.readonly,
      busyTimeoutMs: diagnostics.sqlite.busyTimeoutMs
    };
  }

  if (diagnostics.postgres !== undefined) {
    storage.postgres = {
      configured: diagnostics.postgres.configured,
      connection: diagnostics.postgres.connection,
      hostConfigured: diagnostics.postgres.host !== undefined,
      databaseConfigured: diagnostics.postgres.database !== undefined,
      userConfigured: diagnostics.postgres.user !== undefined,
      sslMode: diagnostics.postgres.sslMode,
      maxPoolSize: diagnostics.postgres.maxPoolSize,
      statementTimeoutMs: diagnostics.postgres.statementTimeoutMs
    };
  }

  if (
    diagnostics.backend === "postgres" &&
    (diagnostics.postgres === undefined || !diagnostics.postgres.configured)
  ) {
    storage.status = "degraded";
    storage.ready = false;
    storage.migrationStatus = "unknown";
  }

  return storage;
}

function readCatalogReadiness(): CatalogReadiness {
  const requiredOperationIds = new Set<string>(nyxIdRequiredOperationIds);
  const operatorOperationsInRequiredCatalog = operatorOnlyOperationIds.filter((operationId) =>
    requiredOperationIds.has(operationId)
  );
  const forbiddenOperationIdsPresent = nyxIdForbiddenOperationIds.filter((operationId) =>
    requiredOperationIds.has(operationId)
  ).length;

  return {
    status: forbiddenOperationIdsPresent === 0 ? "ready" : "degraded",
    requiredOperationIds: nyxIdRequiredOperationIds.length,
    forbiddenOperationIdsPresent,
    requiredOperationCount: nyxIdRequiredOperationIds.length,
    forbiddenOperationCount: nyxIdForbiddenOperationIds.length,
    operatorOperationIds: [...operatorOnlyOperationIds],
    operatorOperationsInRequiredCatalog
  };
}

function localApprovalProviderReadiness(): ApprovalProviderRuntimeReadiness {
  return {
    provider: "LOCAL",
    status: "ready",
    readOnlyReady: true,
    writeReady: true,
    session: { status: "disabled", ownerMatch: "disabled" },
    push: { required: false, status: "disabled", deviceRegistered: false },
    worker: { status: "disabled" },
    poller: { status: "disabled", freshness: "disabled" },
    queue: { status: "ready", queued: 0, retry: 0, ambiguous: 0 },
    remediationCodes: []
  };
}

function unavailableNyxApprovalProviderReadiness(): ApprovalProviderRuntimeReadiness {
  return {
    provider: "NYXID",
    status: "degraded",
    readOnlyReady: true,
    writeReady: false,
    session: { status: "unknown", ownerMatch: "unknown" },
    push: { required: true, status: "unknown", deviceRegistered: false },
    worker: { status: "degraded" },
    poller: { status: "degraded", freshness: "unknown" },
    queue: { status: "unavailable", queued: 0, retry: 0, ambiguous: 0 },
    remediationCodes: ["APPROVAL_PROVIDER_UNAVAILABLE"]
  };
}

function sanitizeApprovalProviderReadiness(
  value: ApprovalProviderRuntimeReadiness
): ApprovalProviderRuntimeReadiness {
  const queue = {
    ...value.queue,
    queued: boundedCount(value.queue.queued),
    retry: boundedCount(value.queue.retry),
    ambiguous: boundedCount(value.queue.ambiguous)
  };
  const remediationCodes = [...new Set(value.remediationCodes)].filter(
    (code): code is ApprovalReadinessRemediationCode =>
      approvalReadinessRemediationCodes.includes(code)
  );
  const sanitized: ApprovalProviderRuntimeReadiness = {
    provider: value.provider,
    status: value.status,
    readOnlyReady: true,
    writeReady: value.writeReady && value.status === "ready" && queue.ambiguous === 0,
    session: { ...value.session },
    push: { ...value.push },
    worker: { ...value.worker },
    poller: { ...value.poller },
    queue,
    remediationCodes
  };
  if (value.lastSuccessAgeSeconds !== undefined) {
    sanitized.lastSuccessAgeSeconds = boundedCount(value.lastSuccessAgeSeconds);
  }
  return sanitized;
}

function boundedCount(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    return 0;
  }
  return Math.min(value, 1_000_000);
}
