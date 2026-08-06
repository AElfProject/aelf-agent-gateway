import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type {
  AuditEvent,
  AuditEventAdminListOptions,
  AuditEventAdminRecord,
  AuditEventRepository
} from "../db/repositories/audit-event-repository.js";
import type { ChainId, RiskLevel } from "../db/schema.js";
import {
  containsSecretMaterial,
  hashRedactedPayload,
  redactSecrets
} from "../domain/secret-redaction.js";

export type AuditStatus = "SUCCESS" | "FAILURE";

export interface AuditEventInput {
  traceId: string;
  operationId: string;
  nyxUserId?: string;
  agentId?: string;
  requestHash?: string;
  responseHash?: string;
  walletId?: string;
  chainId?: string;
  approvalId?: string;
  txId?: string;
  riskLevel?: string;
  status: AuditStatus;
  errorCode?: string;
}

export interface AuditEventStored extends AuditEventInput {
  id: string;
  createdAt: string;
}

export interface AuditEventPublic {
  id: string;
  traceId: string;
  operationId: string;
  walletId?: string;
  chainId?: string;
  txId?: string;
  riskLevel?: string;
  status: AuditStatus;
  errorCode?: string;
  createdAt: string;
}

export interface AuditDashboardEvent {
  id: string;
  traceId: string;
  operationId: string;
  nyxUserId?: string;
  agentId?: string;
  walletId?: string;
  chainId?: string;
  amount?: string;
  riskLevel?: string;
  approvalId?: string;
  txId?: string;
  status: AuditStatus;
  createdAt: string;
}

export interface AuditMetadata {
  walletId?: string;
  chainId?: string;
  approvalId?: string;
  txId?: string;
  riskLevel?: string;
}

export interface AuditEventListOptions {
  limit?: number;
  offset?: number;
  status?: AuditStatus;
  operationId?: string;
  walletId?: string;
}

export type AuditEventExportFormat = "jsonl" | "csv";

export interface AuditEventExportOptions extends AuditEventListOptions {
  format: AuditEventExportFormat;
}

export interface RepositoryAuditServiceOptions {
  idFactory?: () => string;
  now?: () => Date;
}

interface NormalizedAuditEventListOptions {
  limit: number;
  offset: number;
  status?: AuditStatus;
  operationId?: string;
  walletId?: string;
}

export interface AuditService {
  record(input: AuditEventInput): AuditEventStored | Promise<AuditEventStored>;
  list(options?: number | AuditEventListOptions): AuditEventPublic[] | Promise<AuditEventPublic[]>;
  listForDashboard?(options?: AuditEventListOptions): AuditDashboardEvent[] | Promise<AuditDashboardEvent[]>;
}

export interface AuditPersistenceController {
  flush(): Promise<void>;
}

export interface ApprovalRuntimeAuditInput {
  traceId: string;
  provider: "NYXID" | "LOCAL";
  localCorrelation: string;
  externalCorrelation?: string | null;
  correlationClass: "TX_INTENT" | "WORKFLOW";
  decisionChannel: "mobile_push" | "web_console" | "unknown";
  decisionStatus: "PENDING" | "APPROVED" | "REJECTED" | "EXPIRED" | "FAILED";
  eventTime: string;
}

declare module "fastify" {
  interface FastifyInstance {
    auditService: AuditService;
    auditPersistence: AuditPersistenceController;
  }

  interface FastifyRequest {
    auditRequestHash?: string;
    auditResponseHash?: string;
    auditErrorCode?: string;
    auditMetadata?: AuditMetadata;
  }
}

export function createInMemoryAuditService(): AuditService {
  const events: AuditEventStored[] = [];

  return {
    record(input) {
      const safeInput = sanitizeAuditInput(input);
      const event: AuditEventStored = {
        ...safeInput,
        id: `aud_${cryptoSafeId(events.length + 1)}`,
        createdAt: new Date().toISOString()
      };
      events.push(event);
      return event;
    },
    list(options) {
      const normalized = normalizeAuditEventListOptions(options);
      return events
        .slice()
        .reverse()
        .filter((event) => auditEventMatchesListOptions(event, normalized))
        .slice(normalized.offset, normalized.offset + normalized.limit)
        .map(toPublicAuditEvent);
    },
    listForDashboard(options) {
      const normalized = normalizeAuditEventListOptions(options);
      return events
        .slice()
        .reverse()
        .filter((event) => auditEventMatchesListOptions(event, normalized))
        .slice(normalized.offset, normalized.offset + normalized.limit)
        .map(toDashboardAuditEvent);
    }
  };
}

export function createRepositoryAuditService(
  repository: AuditEventRepository,
  options: RepositoryAuditServiceOptions = {}
): AuditService {
  let sequence = 0;

  return {
    async record(input) {
      const safeInput = sanitizeAuditInput(input);
      const event = await repository.create({
        id: options.idFactory?.() ?? createSortableAuditId(sequence++),
        traceId: safeInput.traceId,
        operationId: safeInput.operationId,
        status: safeInput.status,
        createdAt: options.now?.() ?? new Date(),
        nyxUserId: safeInput.nyxUserId ?? null,
        agentId: safeInput.agentId ?? null,
        requestHash: safeInput.requestHash ?? null,
        responseHash: safeInput.responseHash ?? null,
        walletId: safeInput.walletId ?? null,
        chainId: toChainId(safeInput.chainId),
        approvalId: safeInput.approvalId ?? null,
        txId: safeInput.txId ?? null,
        riskLevel: toRiskLevel(safeInput.riskLevel),
        errorCode: safeInput.errorCode ?? null
      });

      return toStoredAuditEvent(event);
    },
    async list(options) {
      const normalized = normalizeAuditEventListOptions(options);
      const records = await repository.listForAdmin(toRepositoryListOptions(normalized));
      return records.map(toPublicAuditEvent);
    },
    async listForDashboard(options) {
      const normalized = normalizeAuditEventListOptions(options);
      const records = await repository.listForAdmin(toRepositoryListOptions(normalized));
      return records.map(toDashboardAuditEvent);
    }
  };
}

export async function recordApprovalRuntimeAudit(
  service: AuditService,
  input: ApprovalRuntimeAuditInput
): Promise<AuditEventStored> {
  const eventTime = normalizeApprovalEventTime(input.eventTime);
  const channel = input.decisionChannel.toUpperCase();
  const status = input.decisionStatus;
  const event: AuditEventInput = {
    traceId: input.traceId,
    operationId: "syncNyxApprovalDecision",
    requestHash: hashRedactedPayload({
      provider: input.provider,
      correlationClass: input.correlationClass,
      localCorrelation: input.localCorrelation
    }),
    responseHash: hashRedactedPayload({
      provider: input.provider,
      correlationClass: input.correlationClass,
      externalCorrelation: input.externalCorrelation ?? "none",
      decisionChannel: channel,
      decisionStatus: status,
      eventTime
    }),
    status: status === "FAILED" ? "FAILURE" : "SUCCESS",
    errorCode: `${input.provider}:${channel}:${status}`
  };
  assertFinalAuditRedaction(event);
  return await service.record(event);
}

function normalizeApprovalEventTime(value: string): string {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) {
    throw new Error("Approval runtime audit event time is invalid");
  }
  return new Date(timestamp).toISOString();
}

function assertFinalAuditRedaction(input: AuditEventInput): void {
  const {
    requestHash: _requestHash,
    responseHash: _responseHash,
    txId: _txId,
    ...inspectable
  } = input;
  const redacted = redactSecrets(inspectable);
  if (containsSecretMaterial(redacted)) {
    throw new Error("Audit event failed the final redaction guard");
  }
}

export async function listAuditDashboardEvents(
  service: AuditService,
  options: AuditEventListOptions
): Promise<AuditDashboardEvent[]> {
  if (service.listForDashboard !== undefined) {
    return await service.listForDashboard(options);
  }

  const publicEvents = await service.list(options);
  return publicEvents.map(toDashboardAuditEvent);
}

export async function exportAuditEvents(
  service: AuditService,
  options: AuditEventExportOptions
): Promise<string> {
  const { format, ...listOptions } = options;
  const events = await service.list(listOptions);
  return format === "csv" ? serializeAuditEventsCsv(events) : serializeAuditEventsJsonl(events);
}

function toPublicAuditEvent(event: AuditEventStored | AuditEventAdminRecord): AuditEventPublic {
  const publicEvent: AuditEventPublic = {
    id: event.id,
    traceId: event.traceId,
    operationId: event.operationId,
    status: toAuditStatus(event.status),
    createdAt: event.createdAt
  };

  assignPublicIfPresent(publicEvent, "walletId", event.walletId);
  assignPublicIfPresent(publicEvent, "chainId", event.chainId);
  assignPublicIfPresent(publicEvent, "txId", event.txId);
  assignPublicIfPresent(publicEvent, "riskLevel", event.riskLevel);
  assignPublicIfPresent(publicEvent, "errorCode", event.errorCode);

  return publicEvent;
}

const auditEventExportFields = [
  "id",
  "traceId",
  "operationId",
  "walletId",
  "chainId",
  "txId",
  "riskLevel",
  "status",
  "errorCode",
  "createdAt"
] as const satisfies readonly (keyof AuditEventPublic)[];

function serializeAuditEventsJsonl(events: readonly AuditEventPublic[]): string {
  return events.map((event) => JSON.stringify(toAuditEventExportRecord(event))).join("\n");
}

function serializeAuditEventsCsv(events: readonly AuditEventPublic[]): string {
  const rows = [
    auditEventExportFields.join(","),
    ...events.map((event) =>
      auditEventExportFields.map((field) => escapeCsvValue(toAuditEventExportRecord(event)[field])).join(",")
    )
  ];

  return rows.join("\n");
}

function toAuditEventExportRecord(event: AuditEventPublic): AuditEventPublic {
  const redacted = redactSecrets(event) as AuditEventPublic;
  const exportEvent: AuditEventPublic = {
    id: redacted.id,
    traceId: redacted.traceId,
    operationId: redacted.operationId,
    status: redacted.status,
    createdAt: redacted.createdAt
  };

  assignPublicIfPresent(exportEvent, "walletId", redacted.walletId);
  assignPublicIfPresent(exportEvent, "chainId", redacted.chainId);
  assignPublicIfPresent(exportEvent, "txId", redacted.txId);
  assignPublicIfPresent(exportEvent, "riskLevel", redacted.riskLevel);
  assignPublicIfPresent(exportEvent, "errorCode", normalizeExportErrorCode(redacted.errorCode));

  return exportEvent;
}

function normalizeExportErrorCode(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }

  return /^[A-Z0-9_:.-]{1,120}$/u.test(value) ? value : "[REDACTED]";
}

function escapeCsvValue(value: unknown): string {
  const stringValue = value === undefined ? "" : String(value);
  return /[",\n\r]/u.test(stringValue) ? `"${stringValue.replace(/"/gu, '""')}"` : stringValue;
}

function toDashboardAuditEvent(
  event: AuditEventStored | AuditEventAdminRecord | AuditEventPublic
): AuditDashboardEvent {
  const dashboardEvent: AuditDashboardEvent = {
    id: event.id,
    traceId: event.traceId,
    operationId: event.operationId,
    status: toAuditStatus(event.status),
    createdAt: event.createdAt
  };

  if ("nyxUserId" in event) {
    assignDashboardIfPresent(dashboardEvent, "nyxUserId", event.nyxUserId);
  }
  if ("agentId" in event) {
    assignDashboardIfPresent(dashboardEvent, "agentId", event.agentId);
  }
  assignDashboardIfPresent(dashboardEvent, "walletId", event.walletId);
  assignDashboardIfPresent(dashboardEvent, "chainId", event.chainId);
  if ("approvalId" in event) {
    assignDashboardIfPresent(dashboardEvent, "approvalId", event.approvalId);
  }
  assignDashboardIfPresent(dashboardEvent, "txId", event.txId);
  assignDashboardIfPresent(dashboardEvent, "riskLevel", event.riskLevel);

  return dashboardEvent;
}

function toStoredAuditEvent(event: AuditEvent): AuditEventStored {
  const stored: AuditEventStored = {
    id: event.id,
    traceId: event.traceId,
    operationId: event.operationId,
    status: toAuditStatus(event.status),
    createdAt: event.createdAt
  };

  assignStoredIfPresent(stored, "nyxUserId", event.nyxUserId);
  assignStoredIfPresent(stored, "agentId", event.agentId);
  assignStoredIfPresent(stored, "requestHash", event.requestHash);
  assignStoredIfPresent(stored, "responseHash", event.responseHash);
  assignStoredIfPresent(stored, "walletId", event.walletId);
  assignStoredIfPresent(stored, "chainId", event.chainId);
  assignStoredIfPresent(stored, "approvalId", event.approvalId);
  assignStoredIfPresent(stored, "txId", event.txId);
  assignStoredIfPresent(stored, "riskLevel", event.riskLevel);
  assignStoredIfPresent(stored, "errorCode", event.errorCode);

  return stored;
}

export function registerAuditService(app: FastifyInstance, service: AuditService): void {
  app.decorate("auditService", service);
}

function sanitizeAuditInput(input: AuditEventInput): AuditEventInput {
  const redacted = redactSecrets({
    traceId: input.traceId,
    operationId: input.operationId,
    status: input.status,
    nyxUserId: input.nyxUserId,
    agentId: input.agentId,
    requestHash: input.requestHash,
    responseHash: input.responseHash,
    walletId: input.walletId,
    chainId: input.chainId,
    approvalId: input.approvalId,
    txId: input.txId,
    riskLevel: input.riskLevel,
    errorCode: input.errorCode
  }) as AuditEventInput;
  const safe: AuditEventInput = {
    traceId: boundedAuditText(redacted.traceId, 256),
    operationId: boundedAuditText(redacted.operationId, 120),
    status: redacted.status === "SUCCESS" ? "SUCCESS" : "FAILURE"
  };
  assignIfPresent(safe, "nyxUserId", optionalAuditText(redacted.nyxUserId, 256));
  assignIfPresent(safe, "agentId", optionalAuditText(redacted.agentId, 256));
  assignIfPresent(safe, "requestHash", optionalAuditHash(redacted.requestHash));
  assignIfPresent(safe, "responseHash", optionalAuditHash(redacted.responseHash));
  assignIfPresent(safe, "walletId", optionalAuditText(redacted.walletId, 128));
  assignIfPresent(safe, "chainId", optionalAuditText(redacted.chainId, 16));
  assignIfPresent(safe, "approvalId", optionalAuditText(redacted.approvalId, 256));
  assignIfPresent(safe, "txId", optionalAuditText(redacted.txId, 256));
  assignIfPresent(safe, "riskLevel", optionalAuditText(redacted.riskLevel, 32));
  assignIfPresent(safe, "errorCode", optionalAuditErrorCode(redacted.errorCode));
  assertFinalAuditRedaction(safe);
  return safe;
}

function boundedAuditText(value: string, maxLength: number): string {
  if (typeof value !== "string" || value.length === 0 || value.length > maxLength) {
    return "[REDACTED]";
  }
  return value;
}

function optionalAuditText(value: string | undefined, maxLength: number): string | undefined {
  return value === undefined ? undefined : boundedAuditText(value, maxLength);
}

function optionalAuditHash(value: string | undefined): string | undefined {
  return value !== undefined && /^[a-f0-9]{64}$/iu.test(value) ? value : undefined;
}

function optionalAuditErrorCode(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  return /^[A-Z0-9_:.-]{1,120}$/u.test(value) ? value : "[REDACTED]";
}

export function registerAuditHooks(app: FastifyInstance): void {
  const pendingAuditWrites = new Set<Promise<void>>();

  app.decorate("auditPersistence", {
    async flush() {
      await Promise.all([...pendingAuditWrites]);
    }
  });
  app.decorateRequest("auditMetadata");

  app.addHook("preHandler", async (request) => {
    request.auditRequestHash = hashRedactedPayload({
      method: request.method,
      url: request.url,
      query: request.query,
      body: request.body,
      headers: redactSecrets(request.headers)
    });
  });

  app.addHook("onSend", async (request, _reply, payload) => {
    const parsed = parsePayload(payload);
    request.auditResponseHash = hashRedactedPayload(parsed);
    const errorCode = extractErrorCode(parsed);
    if (errorCode !== undefined) {
      request.auditErrorCode = errorCode;
    }
    return payload;
  });

  app.addHook("onResponse", (request, reply, done) => {
    const write = recordAuditEvent(app, request, reply.statusCode);
    pendingAuditWrites.add(write);
    void write.finally(() => {
      pendingAuditWrites.delete(write);
    });
    done();
  });
}

export function setAuditMetadata(request: FastifyRequest, metadata: AuditMetadata): void {
  const next: AuditMetadata = { ...request.auditMetadata };

  assignAuditMetadata(next, "walletId", metadata.walletId);
  assignAuditMetadata(next, "chainId", metadata.chainId);
  assignAuditMetadata(next, "approvalId", metadata.approvalId);
  assignAuditMetadata(next, "txId", metadata.txId);
  assignAuditMetadata(next, "riskLevel", metadata.riskLevel);

  request.auditMetadata = next;
}

function assignIfPresent<Key extends keyof AuditEventInput>(
  input: AuditEventInput,
  key: Key,
  value: AuditEventInput[Key] | undefined
): void {
  if (value !== undefined) {
    input[key] = value;
  }
}

function assignStoredIfPresent<Key extends keyof AuditEventStored>(
  event: AuditEventStored,
  key: Key,
  value: AuditEventStored[Key] | null | undefined
): void {
  if (value !== undefined && value !== null) {
    event[key] = value;
  }
}

function assignPublicIfPresent<Key extends keyof AuditEventPublic>(
  event: AuditEventPublic,
  key: Key,
  value: AuditEventPublic[Key] | null | undefined
): void {
  if (value !== undefined && value !== null) {
    event[key] = value;
  }
}

function assignDashboardIfPresent<Key extends keyof AuditDashboardEvent>(
  event: AuditDashboardEvent,
  key: Key,
  value: AuditDashboardEvent[Key] | null | undefined
): void {
  if (value !== undefined && value !== null) {
    event[key] = value;
  }
}

function assignAuditMetadata<Key extends keyof AuditMetadata>(
  metadata: AuditMetadata,
  key: Key,
  value: AuditMetadata[Key] | undefined
): void {
  if (value !== undefined) {
    metadata[key] = value;
  }
}

function readOperationId(request: { routeOptions?: { schema?: unknown }; method: string; url: string }): string {
  const schema = request.routeOptions?.schema;

  if (schema !== null && typeof schema === "object" && "operationId" in schema) {
    const operationId = (schema as { operationId?: unknown }).operationId;
    if (typeof operationId === "string") {
      return operationId;
    }
  }

  return `${request.method}:${request.url.split("?", 1)[0]}`;
}

async function recordAuditEvent(app: FastifyInstance, request: FastifyRequest, statusCode: number): Promise<void> {
  const input: AuditEventInput = {
    traceId: request.traceId,
    operationId: readOperationId(request),
    status: statusCode >= 400 ? "FAILURE" : "SUCCESS"
  };

  assignIfPresent(input, "nyxUserId", request.identity?.userId);
  assignIfPresent(input, "agentId", request.identity?.agentId);
  assignIfPresent(input, "requestHash", request.auditRequestHash);
  assignIfPresent(input, "responseHash", request.auditResponseHash);
  assignIfPresent(input, "errorCode", request.auditErrorCode);
  assignIfPresent(input, "walletId", request.auditMetadata?.walletId);
  assignIfPresent(input, "chainId", request.auditMetadata?.chainId);
  assignIfPresent(input, "approvalId", request.auditMetadata?.approvalId);
  assignIfPresent(input, "txId", request.auditMetadata?.txId);
  assignIfPresent(input, "riskLevel", request.auditMetadata?.riskLevel);

  try {
    await app.auditService.record(input);
  } catch (error) {
    request.log.error({ err: error, traceId: request.traceId }, "Audit event persistence failed");
  }
}

function parsePayload(payload: unknown): unknown {
  if (Buffer.isBuffer(payload)) {
    return parsePayload(payload.toString("utf8"));
  }

  if (typeof payload !== "string") {
    return payload;
  }

  try {
    return JSON.parse(payload);
  } catch {
    return payload;
  }
}

function extractErrorCode(payload: unknown): string | undefined {
  if (payload !== null && typeof payload === "object") {
    const error = (payload as { error?: unknown }).error;
    if (error !== null && typeof error === "object") {
      const code = (error as { code?: unknown }).code;
      return typeof code === "string" ? code : undefined;
    }
  }

  return undefined;
}

function normalizeAuditEventListOptions(options: number | AuditEventListOptions | undefined): NormalizedAuditEventListOptions {
  if (typeof options === "number") {
    return {
      limit: normalizeLimit(options),
      offset: 0
    };
  }

  const normalized: NormalizedAuditEventListOptions = {
    limit: normalizeLimit(options?.limit),
    offset: normalizeOffset(options?.offset)
  };

  if (options?.status !== undefined) {
    normalized.status = options.status;
  }
  const operationId = normalizeOptionalFilter(options?.operationId);
  if (operationId !== undefined) {
    normalized.operationId = operationId;
  }
  const walletId = normalizeOptionalFilter(options?.walletId);
  if (walletId !== undefined) {
    normalized.walletId = walletId;
  }

  return normalized;
}

function toRepositoryListOptions(options: NormalizedAuditEventListOptions): AuditEventAdminListOptions {
  const repositoryOptions: AuditEventAdminListOptions = {
    limit: options.limit,
    offset: options.offset
  };

  if (options.status !== undefined) {
    repositoryOptions.status = options.status;
  }
  if (options.operationId !== undefined) {
    repositoryOptions.operationId = options.operationId;
  }
  if (options.walletId !== undefined) {
    repositoryOptions.walletId = options.walletId;
  }

  return repositoryOptions;
}

function auditEventMatchesListOptions(
  event: AuditEventStored,
  options: NormalizedAuditEventListOptions
): boolean {
  if (options.status !== undefined && event.status !== options.status) {
    return false;
  }
  if (options.operationId !== undefined && event.operationId !== options.operationId) {
    return false;
  }
  if (options.walletId !== undefined && event.walletId !== options.walletId) {
    return false;
  }

  return true;
}

function normalizeLimit(value: number | undefined): number {
  if (value === undefined) {
    return 100;
  }
  if (!Number.isInteger(value) || value < 1 || value > 500) {
    throw new Error("Audit event list limit must be an integer between 1 and 500");
  }

  return value;
}

function normalizeOffset(value: number | undefined): number {
  if (value === undefined) {
    return 0;
  }
  if (!Number.isInteger(value) || value < 0) {
    throw new Error("Audit event list offset must be a non-negative integer");
  }

  return value;
}

function normalizeOptionalFilter(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }

  const normalized = value.trim();
  return normalized.length === 0 ? undefined : normalized;
}

function toAuditStatus(value: string): AuditStatus {
  if (value === "SUCCESS" || value === "FAILURE") {
    return value;
  }

  throw new Error(`Unsupported audit event status: ${value}`);
}

function toChainId(value: string | undefined): ChainId | null {
  if (value === undefined || value === "AELF" || value === "tDVV") {
    return value ?? null;
  }

  return null;
}

function toRiskLevel(value: string | undefined): RiskLevel | null {
  if (
    value === undefined ||
    value === "LOW" ||
    value === "MEDIUM" ||
    value === "HIGH" ||
    value === "CRITICAL" ||
    value === "FORBIDDEN"
  ) {
    return value ?? null;
  }

  return null;
}

function cryptoSafeId(sequence: number): string {
  return sequence.toString(36).padStart(6, "0");
}

function createSortableAuditId(sequence: number): string {
  return `aud_${Date.now().toString(36)}_${cryptoSafeId(sequence)}_${randomUUID()}`;
}
