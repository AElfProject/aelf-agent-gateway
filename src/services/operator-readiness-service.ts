import type { NyxIdIdentityMode } from "../config/identity.js";
import type { ProviderWorkerMode } from "../config/provider-worker.js";
import type { GatewayWriteMode } from "../config/write-mode.js";
import type { AelfNodeRoutingMode } from "../config/provider-endpoints.js";
import type { EforestTokenReadinessAttestation } from "../adapters/eforest-adapter.js";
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
  token: EforestTokenReadinessAttestation;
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

interface RuntimeReadinessResult {
  readiness: OperatorRuntimeReadiness;
  valid: boolean;
}

const readinessSampleLimit = 500;
const mission12RequiredOperationCount = 72;
const operatorOnlyOperationIds = ["getAelfOperatorReadiness"] as const;

export class OperatorReadinessService {
  private readonly now: () => Date;

  constructor(private readonly options: OperatorReadinessServiceOptions) {
    this.now = options.now ?? (() => new Date());
  }

  async getReadiness(): Promise<OperatorReadinessSnapshot> {
    const generatedAt = this.now().toISOString();
    const [audit, approvals, approvalProvider, runtimeResult, dispatchPersistence] = await Promise.all([
      this.readAuditReadiness(),
      this.readApprovalReadiness(),
      this.readApprovalProviderReadiness(),
      this.readRuntimeReadiness(),
      this.readDispatchPersistenceReadiness()
    ]);
    const runtime = runtimeResult.readiness;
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
      runtimeWithDispatch,
      runtimeResult.valid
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
      const valid = [snapshot.pendingCount, snapshot.expiredCount, snapshot.terminalCount]
        .every(isBoundedCount);
      return {
        status: valid ? "ready" : "degraded",
        pending: boundedCount(snapshot.pendingCount),
        expired: boundedCount(snapshot.expiredCount),
        pendingCount: boundedCount(snapshot.pendingCount),
        expiredCount: boundedCount(snapshot.expiredCount),
        terminalCount: boundedCount(snapshot.terminalCount),
        ...(valid ? {} : { errorCode: "APPROVAL_READINESS_UNAVAILABLE" as const })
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
      const unknownCount = await this.options.txDispatchRepository.countByState("UNKNOWN");
      if (!isBoundedCount(unknownCount)) {
        return {
          unknownCount: 0,
          errorCode: "DISPATCH_READINESS_UNAVAILABLE"
        };
      }
      return {
        unknownCount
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

  private async readRuntimeReadiness(): Promise<RuntimeReadinessResult> {
    try {
      return sanitizeRuntimeReadiness(await this.options.readRuntimeReadiness());
    } catch {
      return {
        readiness: unavailableRuntimeReadiness(),
        valid: false
      };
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
  runtime: OperatorRuntimeReadiness,
  runtimeValid: boolean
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
    runtime.dispatch.status,
    runtime.token.status
  ];
  if (runtime.domainProviders !== undefined) {
    for (const provider of Object.values(runtime.domainProviders)) {
      requiredStatuses.push(provider.read.status, provider.prepare.status, provider.send.status);
    }
  }
  if (
    !runtimeValid ||
    runtime.writeMode.status === "disabled" ||
    requiredStatuses.includes("degraded") ||
    runtime.domainProviders === undefined ||
    countActiveWriteFamilies(runtime.domainProviders) > 1 ||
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

  const exactCatalog =
    nyxIdRequiredOperationIds.length === mission12RequiredOperationCount &&
    requiredOperationIds.size === mission12RequiredOperationCount &&
    forbiddenOperationIdsPresent === 0 &&
    operatorOperationsInRequiredCatalog.length === operatorOnlyOperationIds.length;

  return {
    status: exactCatalog ? "ready" : "degraded",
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
  if (!isApprovalProviderRuntimeReadiness(value)) {
    return unavailableNyxApprovalProviderReadiness();
  }
  const queue = {
    status: value.queue.status,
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
    writeReady: value.writeReady && approvalProviderCanWrite(value, queue.ambiguous),
    session: {
      status: value.session.status,
      ownerMatch: value.session.ownerMatch
    },
    push: {
      required: value.push.required,
      status: value.push.status,
      deviceRegistered: value.push.deviceRegistered
    },
    worker: { status: value.worker.status },
    poller: {
      status: value.poller.status,
      freshness: value.poller.freshness
    },
    queue,
    remediationCodes
  };
  if (value.lastSuccessAgeSeconds !== undefined) {
    sanitized.lastSuccessAgeSeconds = boundedCount(value.lastSuccessAgeSeconds);
  }
  return sanitized;
}

function boundedCount(value: number): number {
  if (!isBoundedCount(value)) {
    return 0;
  }
  return Math.min(value, 1_000_000);
}

function isBoundedCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function countActiveWriteFamilies(domainProviders: OperatorDomainProviderReadiness): number {
  return Object.values(domainProviders).filter(
    (provider) =>
      provider.enabled &&
      (provider.prepare.status === "ready" || provider.send.status === "ready")
  ).length;
}

function sanitizeRuntimeReadiness(value: unknown): RuntimeReadinessResult {
  if (!isRecord(value)) {
    return { readiness: unavailableRuntimeReadiness(), valid: false };
  }

  let valid = true;
  const invalid = () => {
    valid = false;
  };
  const writeMode = sanitizeWriteMode(value.writeMode, invalid);
  const worker = sanitizeWorker(value.worker, invalid);
  const eoa = sanitizeEoa(value.eoa, invalid);
  const ca = sanitizeCa(value.ca, invalid);
  const nodes = sanitizeNodes(value.nodes, invalid);
  const aelfscan = sanitizeAelfscan(value.aelfscan, invalid);
  const identity = sanitizeIdentity(value.identity, invalid);
  const dispatch = sanitizeDispatch(value.dispatch, invalid);
  const token = sanitizeTokenReadiness(value.token, invalid);
  const domainProviders = sanitizeDomainProviders(value.domainProviders, invalid);

  return {
    readiness: {
      writeMode,
      worker,
      eoa,
      ca,
      nodes,
      aelfscan,
      identity,
      dispatch,
      token,
      ...(domainProviders === undefined ? {} : { domainProviders })
    },
    valid
  };
}

function sanitizeWriteMode(value: unknown, invalid: () => void): OperatorRuntimeReadiness["writeMode"] {
  const source = readRecord(value);
  if (
    source === undefined ||
    !isOneOf(source.mode, ["enabled", "disabled"] as const) ||
    !isOneOf(source.status, ["ready", "disabled"] as const) ||
    (source.mode === "enabled") !== (source.status === "ready")
  ) {
    invalid();
    return { mode: "disabled", status: "disabled" };
  }
  return { mode: source.mode, status: source.status };
}

function sanitizeWorker(value: unknown, invalid: () => void): OperatorRuntimeReadiness["worker"] {
  const source = readRecord(value);
  if (
    source === undefined ||
    !isOneOf(source.mode, ["disabled", "managed", "external"] as const) ||
    typeof source.enabled !== "boolean" ||
    typeof source.configured !== "boolean" ||
    typeof source.healthy !== "boolean" ||
    !isCapabilityStatus(source.status)
  ) {
    invalid();
    return {
      mode: "disabled",
      enabled: false,
      configured: false,
      healthy: false,
      status: "degraded"
    };
  }
  return {
    mode: source.mode,
    enabled: source.enabled,
    configured: source.configured,
    healthy: source.healthy,
    status: source.status
  };
}

function sanitizeEoa(value: unknown, invalid: () => void): OperatorRuntimeReadiness["eoa"] {
  const source = readRecord(value);
  if (
    source === undefined ||
    typeof source.enabled !== "boolean" ||
    typeof source.configured !== "boolean" ||
    !isOneOf(source.providerMode, ["mock", "real"] as const) ||
    !isCapabilityStatus(source.status)
  ) {
    invalid();
    return { enabled: false, configured: false, providerMode: "mock", status: "degraded" };
  }
  return {
    enabled: source.enabled,
    configured: source.configured,
    providerMode: source.providerMode,
    status: source.status
  };
}

function sanitizeCa(value: unknown, invalid: () => void): OperatorRuntimeReadiness["ca"] {
  const source = readRecord(value);
  if (
    source === undefined ||
    typeof source.enabled !== "boolean" ||
    typeof source.configured !== "boolean" ||
    !isCapabilityStatus(source.status)
  ) {
    invalid();
    return { enabled: false, configured: false, status: "degraded" };
  }
  return { enabled: source.enabled, configured: source.configured, status: source.status };
}

function sanitizeNodes(value: unknown, invalid: () => void): OperatorRuntimeReadiness["nodes"] {
  const source = readRecord(value);
  const chains = readRecord(source?.chains);
  const aelf = sanitizeChainReadiness(chains?.AELF, invalid);
  const tdvv = sanitizeChainReadiness(chains?.tDVV, invalid);
  if (
    source === undefined ||
    !isOneOf(source.mode, ["strict", "legacy-multi-chain-proxy", "injected"] as const) ||
    !isReadinessStatus(source.status)
  ) {
    invalid();
    return {
      mode: "injected",
      status: "degraded",
      chains: { AELF: aelf, tDVV: tdvv }
    };
  }
  return { mode: source.mode, status: source.status, chains: { AELF: aelf, tDVV: tdvv } };
}

function sanitizeChainReadiness(value: unknown, invalid: () => void): OperatorChainReadiness {
  const source = readRecord(value);
  if (
    source === undefined ||
    typeof source.configured !== "boolean" ||
    !isReadinessStatus(source.status)
  ) {
    invalid();
    return { configured: false, status: "degraded" };
  }
  return { configured: source.configured, status: source.status };
}

function sanitizeAelfscan(value: unknown, invalid: () => void): OperatorRuntimeReadiness["aelfscan"] {
  const source = readRecord(value);
  if (
    source === undefined ||
    source.enabled !== true ||
    typeof source.configured !== "boolean" ||
    !isReadinessStatus(source.status) ||
    !isOneOf(source.runtimeMode, ["official-sdk", "compatibility-http", "injected"] as const)
  ) {
    invalid();
    return {
      enabled: true,
      configured: false,
      status: "degraded",
      runtimeMode: "injected"
    };
  }
  return {
    enabled: true,
    configured: source.configured,
    status: source.status,
    runtimeMode: source.runtimeMode
  };
}

function sanitizeIdentity(value: unknown, invalid: () => void): OperatorRuntimeReadiness["identity"] {
  const source = readRecord(value);
  if (
    source === undefined ||
    !isOneOf(source.mode, ["jwt", "trusted_headers"] as const) ||
    typeof source.configured !== "boolean" ||
    typeof source.jwksConfigured !== "boolean" ||
    !isReadinessStatus(source.status)
  ) {
    invalid();
    return { mode: "trusted_headers", configured: false, jwksConfigured: false, status: "degraded" };
  }
  return {
    mode: source.mode,
    configured: source.configured,
    jwksConfigured: source.jwksConfigured,
    status: source.status
  };
}

function sanitizeDispatch(value: unknown, invalid: () => void): OperatorRuntimeReadiness["dispatch"] {
  const source = readRecord(value);
  const countValid = isBoundedCount(source?.unknownCount);
  if (
    source === undefined ||
    typeof source.enabled !== "boolean" ||
    typeof source.configured !== "boolean" ||
    typeof source.reconcilerEnabled !== "boolean" ||
    !countValid ||
    !isCapabilityStatus(source.status) ||
    (source.errorCode !== undefined && source.errorCode !== "DISPATCH_READINESS_UNAVAILABLE")
  ) {
    invalid();
    return {
      enabled: false,
      configured: false,
      reconcilerEnabled: false,
      unknownCount: 0,
      status: "degraded",
      errorCode: "DISPATCH_READINESS_UNAVAILABLE"
    };
  }
  return {
    enabled: source.enabled,
    configured: source.configured,
    reconcilerEnabled: source.reconcilerEnabled,
    unknownCount: boundedCount(source.unknownCount as number),
    status: source.status,
    ...(source.errorCode === undefined ? {} : { errorCode: source.errorCode })
  };
}

function sanitizeTokenReadiness(
  value: unknown,
  invalid: () => void
): EforestTokenReadinessAttestation {
  const source = readRecord(value);
  const quote = readRecord(source?.quote);
  const contracts = readRecord(source?.contracts);
  if (
    source === undefined ||
    !isOneOf(source.status, ["ready", "degraded", "disabled"] as const) ||
    quote === undefined ||
    !isOneOf(quote.status, ["missing", "fresh", "stale", "expired", "unknown"] as const) ||
    contracts === undefined ||
    !isOneOf(contracts.status, ["ready", "incomplete"] as const) ||
    (source.status === "ready" &&
      (quote.status !== "fresh" || contracts.status !== "ready"))
  ) {
    invalid();
    return degradedTokenReadiness();
  }
  return {
    status: source.status,
    quote: { status: quote.status },
    contracts: { status: contracts.status }
  };
}

function degradedTokenReadiness(): EforestTokenReadinessAttestation {
  return {
    status: "degraded",
    quote: { status: "unknown" },
    contracts: { status: "incomplete" }
  };
}

function sanitizeDomainProviders(
  value: unknown,
  invalid: () => void
): OperatorDomainProviderReadiness | undefined {
  const source = readRecord(value);
  if (source === undefined) {
    invalid();
    return undefined;
  }
  return {
    awaken: sanitizeDomainProvider(source.awaken, invalid),
    tomorrowDao: sanitizeDomainProvider(source.tomorrowDao, invalid),
    eforest: sanitizeDomainProvider(source.eforest, invalid)
  };
}

function sanitizeDomainProvider(
  value: unknown,
  invalid: () => void
): OperatorDomainProviderReadiness["awaken"] {
  const source = readRecord(value);
  if (source === undefined || typeof source.enabled !== "boolean") {
    invalid();
    return degradedDomainProviderReadiness();
  }
  return {
    enabled: source.enabled,
    read: sanitizeDomainPhase(source.read, invalid),
    prepare: sanitizeDomainPhase(source.prepare, invalid),
    send: sanitizeDomainPhase(source.send, invalid)
  };
}

function sanitizeDomainPhase(value: unknown, invalid: () => void): OperatorDomainPhaseReadiness {
  const source = readRecord(value);
  if (
    source === undefined ||
    typeof source.configured !== "boolean" ||
    !isCapabilityStatus(source.status)
  ) {
    invalid();
    return { configured: false, status: "degraded" };
  }
  return { configured: source.configured, status: source.status };
}

function degradedDomainProviderReadiness(): OperatorDomainProviderReadiness["awaken"] {
  return {
    enabled: false,
    read: { configured: false, status: "degraded" },
    prepare: { configured: false, status: "degraded" },
    send: { configured: false, status: "degraded" }
  };
}

function unavailableRuntimeReadiness(): OperatorRuntimeReadiness {
  return {
    writeMode: { mode: "disabled", status: "disabled" },
    worker: {
      mode: "disabled",
      enabled: false,
      configured: false,
      healthy: false,
      status: "degraded"
    },
    eoa: { enabled: false, configured: false, providerMode: "mock", status: "degraded" },
    ca: { enabled: false, configured: false, status: "degraded" },
    nodes: {
      mode: "injected",
      status: "degraded",
      chains: {
        AELF: { configured: false, status: "degraded" },
        tDVV: { configured: false, status: "degraded" }
      }
    },
    aelfscan: {
      enabled: true,
      configured: false,
      status: "degraded",
      runtimeMode: "injected"
    },
    identity: { mode: "trusted_headers", configured: false, jwksConfigured: false, status: "degraded" },
    dispatch: {
      enabled: false,
      configured: false,
      reconcilerEnabled: false,
      unknownCount: 0,
      status: "degraded",
      errorCode: "DISPATCH_READINESS_UNAVAILABLE"
    },
    token: degradedTokenReadiness(),
    domainProviders: {
      awaken: degradedDomainProviderReadiness(),
      tomorrowDao: degradedDomainProviderReadiness(),
      eforest: degradedDomainProviderReadiness()
    }
  };
}

function isApprovalProviderRuntimeReadiness(value: unknown): value is ApprovalProviderRuntimeReadiness {
  if (!isRecord(value)) return false;
  const session = readRecord(value.session);
  const push = readRecord(value.push);
  const worker = readRecord(value.worker);
  const poller = readRecord(value.poller);
  const queue = readRecord(value.queue);
  return (
    isOneOf(value.provider, ["LOCAL", "NYXID"] as const) &&
    isReadinessStatus(value.status) &&
    value.readOnlyReady === true &&
    typeof value.writeReady === "boolean" &&
    session !== undefined &&
    isOneOf(session.status, ["ready", "degraded", "disabled", "unknown"] as const) &&
    isOneOf(session.ownerMatch, ["disabled", "unknown", "verified", "mismatch"] as const) &&
    push !== undefined &&
    typeof push.required === "boolean" &&
    isOneOf(push.status, ["ready", "degraded", "disabled", "unknown"] as const) &&
    typeof push.deviceRegistered === "boolean" &&
    worker !== undefined &&
    isCapabilityStatus(worker.status) &&
    poller !== undefined &&
    isCapabilityStatus(poller.status) &&
    isOneOf(poller.freshness, ["disabled", "unknown", "fresh", "stale"] as const) &&
    queue !== undefined &&
    isOneOf(queue.status, ["ready", "degraded", "unavailable"] as const) &&
    isBoundedCount(queue.queued) &&
    isBoundedCount(queue.retry) &&
    isBoundedCount(queue.ambiguous) &&
    Array.isArray(value.remediationCodes)
  );
}

function approvalProviderCanWrite(value: ApprovalProviderRuntimeReadiness, ambiguous: number): boolean {
  if (value.status !== "ready" || ambiguous !== 0 || value.queue.status !== "ready") return false;
  if (value.provider === "LOCAL") {
    const persistedOwnerBoundary =
      (value.session.status === "disabled" && value.session.ownerMatch === "disabled") ||
      (value.session.status === "ready" && value.session.ownerMatch === "verified");
    return (
      persistedOwnerBoundary &&
      !value.push.required &&
      value.push.status === "disabled" &&
      value.worker.status === "disabled" &&
      value.poller.status === "disabled"
    );
  }
  return (
    value.session.status === "ready" &&
    value.session.ownerMatch === "verified" &&
    (!value.push.required || (value.push.status === "ready" && value.push.deviceRegistered)) &&
    value.worker.status === "ready" &&
    value.poller.status === "ready" &&
    value.poller.freshness === "fresh"
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readRecord(value: unknown): Record<string, unknown> | undefined {
  return isRecord(value) ? value : undefined;
}

function isReadinessStatus(value: unknown): value is OperatorReadinessStatus {
  return value === "ready" || value === "degraded";
}

function isCapabilityStatus(value: unknown): value is OperatorCapabilityStatus {
  return isReadinessStatus(value) || value === "disabled";
}

function isOneOf<const T extends readonly string[]>(value: unknown, values: T): value is T[number] {
  return typeof value === "string" && values.includes(value);
}
