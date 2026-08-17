import type { FastifyInstance } from "fastify";
import type { BuildAppOptions } from "../app.js";
import { buildApp } from "../app.js";
import type { RuntimeConfig } from "../config/env.js";
import type { RepositoryBundle } from "../db/client.js";
import type { TxIntent } from "../db/repositories/tx-intent-repository.js";
import {
  FIXTURE_STEP_CATALOG,
  fixtureDigest,
  type FixtureDomain,
  type FixturePlanStep,
  type ReviewedFixturePlan
} from "../domain/fixture-closure.js";
import {
  FixtureExposureForecastService,
  FixtureReadinessService,
  type FixtureExposureForecastBoundary,
  type FixtureExposureForecastReader,
  type FixtureReadinessBoundary,
  type FixtureReadinessReader
} from "../services/fixture-readiness-service.js";
import { projectTokenIntentPublicPreview } from "../services/token-lifecycle-service.js";
import type {
  FixtureLedgerRepository,
  FixtureRunnerService
} from "../services/fixture-runner-service.js";
import type {
  FixtureGatewayBoundary,
  FixtureIntentRecovery,
  FixturePrepareRequest,
  FixtureReconciliation
} from "./fixture-gateway-client.js";
import {
  projectFixtureObservationFields,
  type FixtureConfirmedPublicReadbackReader
} from "./fixture-observation-projector.js";

export interface FixtureExecutionCounters {
  readonly prepare: number;
  readonly sign: number;
  readonly send: number;
  readonly broadcast: number;
}

export interface ProductionFixtureRuntimeSession {
  readonly runner: FixtureRunnerService;
  counters(): FixtureExecutionCounters;
  close(): Promise<void>;
}

export const FIXTURE_PRODUCTION_READER_CAPABILITIES = [
  "readiness",
  "exposureForecast",
  "confirmedPublicReadback"
] as const;
export type FixtureProductionReaderCapability =
  (typeof FIXTURE_PRODUCTION_READER_CAPABILITIES)[number];

export class FixtureProductionReaderDependencyError extends Error {
  readonly blockerCode = "ENDPOINT" as const;

  constructor(readonly missingCapabilities: readonly FixtureProductionReaderCapability[]) {
    super("Fixture production reader dependencies are incomplete");
    this.name = "FixtureProductionReaderDependencyError";
  }
}

export interface ProductionFixtureRuntimeOptions {
  readonly plan: ReviewedFixturePlan;
  readonly baseRuntimeConfig: RuntimeConfig;
  readonly repositoryBundle: RepositoryBundle;
  readonly ledgerRepository: FixtureLedgerRepository;
  readonly readiness?: FixtureReadinessBoundary;
  readonly readinessReader?: FixtureReadinessReader;
  readonly exposureForecast?: FixtureExposureForecastBoundary;
  readonly exposureForecastReader?: FixtureExposureForecastReader;
  readonly confirmedPublicReadbackReader?: FixtureConfirmedPublicReadbackReader;
  readonly appOptions?: Omit<
    BuildAppOptions,
    | "runtimeConfig"
    | "repositoryBundle"
    | "fixtureGateway"
    | "fixtureReadiness"
    | "fixtureExposureForecast"
  >;
  readonly buildGatewayApp?: typeof buildApp;
  readonly dispose?: () => void | Promise<void>;
  readonly identityTokens?: {
    readonly identityToken: string;
    readonly delegationToken: string;
  };
}

interface MutableCounters {
  prepare: number;
  sign: number;
  send: number;
  broadcast: number;
}

interface GatewayResponse {
  readonly statusCode: number;
  readonly body: Record<string, unknown>;
}

export async function createProductionFixtureRuntimeSession(
  options: ProductionFixtureRuntimeOptions
): Promise<ProductionFixtureRuntimeSession> {
  assertProductionReaderCapabilities(options);
  const buildGatewayApp = options.buildGatewayApp ?? buildApp;
  const baseRuntimeConfig = projectFixtureDomainRuntimeConfig(
    options.baseRuntimeConfig,
    null,
    undefined
  );
  const owner = options.plan.wallets.seller.ownerNyxUserId;
  if (options.plan.wallets.buyer.ownerNyxUserId !== owner) {
    throw new Error("Fixture production composition requires one reviewed owner");
  }
  const headers = compositionHeaders(baseRuntimeConfig, owner, options.identityTokens);
  const counters: MutableCounters = { prepare: 0, sign: 0, send: 0, broadcast: 0 };
  const readiness = options.readiness ?? new FixtureReadinessService(
    options.readinessReader!
  );
  const exposureForecast = options.exposureForecast ?? new FixtureExposureForecastService(
    options.exposureForecastReader!
  );
  const confirmedPublicReadbackReader = options.confirmedPublicReadbackReader!;
  let app: FastifyInstance | undefined;
  let currentRuntimeConfig = baseRuntimeConfig;
  let activeDomain: FixtureDomain | null = null;
  let pendingStep: FixturePlanStep | undefined;
  let transitionInFlight = false;
  let closed = false;
  let repositoryClosed = false;

  const inject = async (
    method: "GET" | "POST",
    url: string,
    payload?: Readonly<Record<string, unknown>>,
    signal?: AbortSignal
  ): Promise<GatewayResponse> => {
    if (closed || app === undefined) throw new Error("Fixture Gateway session is closed");
    throwIfAborted(signal);
    const response = await app.inject({
      method,
      url,
      headers,
      ...(payload === undefined ? {} : { payload })
    });
    throwIfAborted(signal);
    let body: unknown;
    try {
      body = response.json() as unknown;
    } catch {
      throw new Error("Fixture Gateway returned a non-JSON response");
    }
    return { statusCode: response.statusCode, body: requireRecord(body, "Gateway response") };
  };

  const injectSuccess = async (
    method: "GET" | "POST",
    url: string,
    payload?: Readonly<Record<string, unknown>>,
    signal?: AbortSignal
  ): Promise<Record<string, unknown>> => {
    const response = await inject(method, url, payload, signal);
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw new Error(`Fixture Gateway rejected ${method} ${url} with status ${response.statusCode}`);
    }
    return response.body;
  };

  const rebuild = async (domain: FixtureDomain | null): Promise<void> => {
    if (closed) throw new Error("Fixture Gateway session is closed");
    if (transitionInFlight) throw new Error("Concurrent fixture domain transition is forbidden");
    if (domain !== null && (pendingStep === undefined || pendingStep.domain !== domain)) {
      throw new Error("Fixture domain transition is not bound to the current reviewed step");
    }
    transitionInFlight = true;
    try {
      await app?.close();
      app = undefined;
      const runtimeConfig = projectFixtureDomainRuntimeConfig(baseRuntimeConfig, domain, pendingStep);
      app = await buildGatewayApp({
        ...options.appOptions,
        runtimeConfig,
        repositoryBundle: options.repositoryBundle,
        fixtureGateway: gateway,
        fixtureReadiness: readiness,
        fixtureExposureForecast: exposureForecast
      });
      await app.ready();
      currentRuntimeConfig = runtimeConfig;
      activeDomain = domain;
      if (domain === null) pendingStep = undefined;
    } finally {
      transitionInFlight = false;
    }
  };

  const gateway: FixtureGatewayBoundary = {
    async readPosture(context) {
      throwIfAborted(context?.signal);
      const readiness = await inject("GET", "/admin/operator-readiness", undefined, context?.signal)
        .catch(() => undefined);
      return readiness === undefined
        ? unsafePosture()
        : projectVerifiedPosture(readiness, currentRuntimeConfig, activeDomain);
    },
    async setActiveDomain(domain, context) {
      throwIfAborted(context?.signal);
      await rebuild(domain);
      throwIfAborted(context?.signal);
    },
    async findIntent(input, context) {
      throwIfAborted(context?.signal);
      pendingStep = requireReviewedStep(options.plan, input.operation, input.preparePath);
      const intent = await options.repositoryBundle.txIntentRepository.findByIdempotencyKey(
        owner,
        input.idempotencyKey
      );
      if (intent === undefined) return Object.freeze({ status: "NOT_FOUND" as const });
      return await recoverIntent({
        intent,
        input,
        step: pendingStep,
        owner,
        repositoryBundle: options.repositoryBundle,
        inject,
        ...(context?.signal === undefined ? {} : { signal: context.signal })
      });
    },
    async prepare(input, context) {
      assertActiveStep(input, activeDomain, pendingStep);
      counters.prepare += 1;
      const response = await injectSuccess("POST", input.preparePath, input.body, context?.signal);
      const prepareId = requireText(response.prepareId, "prepareId");
      const preview = requireRecord(response.preview, "prepare preview");
      const intent = await options.repositoryBundle.txIntentRepository.getByOwner(owner, prepareId);
      if (
        intent === undefined || intent.operation !== input.operation ||
        intent.idempotencyKey !== input.idempotencyKey ||
        preview.payloadHash !== intent.payloadHash
      ) {
        throw new Error("Fixture prepare response does not match its durable intent");
      }
      assertWorkflowBinding(intent.workflowId, input.logicalWorkflowId, input.expectedWorkflowId);
      return Object.freeze({
        prepareId,
        previewDigest: fixtureDigest(preview),
        operation: intent.operation,
        preparePath: input.preparePath,
        persistedIntentPayloadHash: intent.payloadHash,
        workflowId: requireText(intent.workflowId, "workflowId"),
        idempotencyKey: requireText(intent.idempotencyKey, "idempotencyKey")
      });
    },
    async approveLocal(input, context) {
      if (input.decisionOwner !== owner) {
        return Object.freeze({
          status: "REJECTED" as const,
          provider: "LOCAL" as const,
          durable: false,
          decisionOwner: owner,
          mobileDeliveryCount: 0
        });
      }
      const intent = await options.repositoryBundle.txIntentRepository.getByOwner(owner, input.prepareId);
      if (intent?.approvalId === null || intent?.approvalId === undefined) {
        throw new Error("Fixture durable LOCAL approval is unavailable");
      }
      if (fixtureDigest(projectPersistedPreview(intent)) !== input.previewDigest) {
        throw new Error("Fixture LOCAL approval preview digest drifted");
      }
      const approvalUrl = `/approvals/${encodeURIComponent(intent.approvalId)}`;
      const decided = await injectSuccess("POST", approvalUrl, { decision: "APPROVE" }, context?.signal);
      const persisted = await injectSuccess("GET", approvalUrl, undefined, context?.signal);
      if (
        decided.prepareId !== input.prepareId || persisted.prepareId !== input.prepareId ||
        decided.status !== "APPROVED" || persisted.status !== "APPROVED" ||
        decided.provider !== "LOCAL" || persisted.provider !== "LOCAL"
      ) {
        throw new Error("Fixture LOCAL approval response is invalid");
      }
      const approval = await options.repositoryBundle.approvalEventRepository.getById(intent.approvalId);
      if (
        approval === undefined || approval.status !== "APPROVED" ||
        approval.provider !== "LOCAL" || approval.approverNyxUserId !== owner ||
        await options.repositoryBundle.externalApprovalDeliveryRepository.existsForApproval(approval.id)
      ) {
        throw new Error("Fixture LOCAL approval is not durably isolated from Mobile delivery");
      }
      return Object.freeze({
        status: "APPROVED" as const,
        provider: "LOCAL" as const,
        durable: true,
        decisionOwner: owner,
        mobileDeliveryCount: 0,
        approvalDigest: approvalDigest(approval)
      });
    },
    async send(input, context) {
      const intent = await options.repositoryBundle.txIntentRepository.getByOwner(owner, input.prepareId);
      if (intent === undefined) throw new Error("Fixture send intent is unavailable");
      const paths = routesForIntent(intent);
      counters.send += 1;
      const response = await injectSuccess(
        "POST",
        paths.sendPath,
        { prepareId: input.prepareId },
        context?.signal
      );
      if (response.prepareId !== input.prepareId || typeof response.status !== "string") {
        throw new Error("Fixture send response is invalid");
      }
      const dispatch = await options.repositoryBundle.txDispatchRepository.getByOwner(owner, input.prepareId);
      counters.sign += dispatchSignedCount(dispatch);
      counters.broadcast += dispatchBroadcastCount(dispatch);
      return Object.freeze({
        prepareId: input.prepareId,
        status: mapSendStatus(response.status)
      });
    },
    async reconcile(input, context) {
      throwIfAborted(context?.signal);
      const step = options.plan.steps.find(({ stepId }) => stepId === input.stepId);
      if (step === undefined) throw new Error("Fixture reconciliation step is unknown");
      return await reconcileIntent({
        prepareId: input.prepareId,
        step,
        owner,
        repositoryBundle: options.repositoryBundle,
        inject,
        ...(context?.signal === undefined ? {} : { signal: context.signal })
      });
    },
    async observeConfirmedEffect(input, context) {
      throwIfAborted(context?.signal);
      const step = options.plan.steps.find(({ stepId }) => stepId === input.stepId);
      if (step === undefined) throw new Error("Fixture confirmed observation step is unknown");
      return await observeConfirmedIntent({
        ...input,
        step,
        walletAddress: options.plan.wallets[step.walletRole].address,
        reader: confirmedPublicReadbackReader,
        inject,
        ...(context?.signal === undefined ? {} : { signal: context.signal })
      });
    }
  };
  Object.freeze(gateway);

  try {
    await rebuild(null);
  } catch (error) {
    closed = true;
    await Promise.allSettled([
      app?.close() ?? Promise.resolve(),
      options.repositoryBundle.close(),
      Promise.resolve().then(() => options.dispose?.())
    ]);
    throw error;
  }
  if (app === undefined) throw new Error("Fixture Gateway app failed to initialize");
  const seam = app.extensionSeams.fixtureCandidate;
  if (seam.status !== "READY") throw new Error(seam.blockerCode);

  return Object.freeze({
    runner: seam.createRunner(options.ledgerRepository),
    counters: () => Object.freeze({ ...counters }),
    async close() {
      if (closed) return;
      closed = true;
      const activeApp = app;
      app = undefined;
      const results = await Promise.allSettled([
        activeApp?.close() ?? Promise.resolve(),
        closeRepositoryOnce(),
        Promise.resolve().then(() => options.dispose?.())
      ]);
      const failures = results.filter((result): result is PromiseRejectedResult => result.status === "rejected");
      if (failures.length === 1) throw failures[0]!.reason;
      if (failures.length > 1) {
        throw new AggregateError(failures.map(({ reason }) => reason), "Fixture runtime shutdown failed");
      }
    }
  });

  async function closeRepositoryOnce(): Promise<void> {
    if (repositoryClosed) return;
    repositoryClosed = true;
    await options.repositoryBundle.close();
  }
}

function assertProductionReaderCapabilities(options: ProductionFixtureRuntimeOptions): void {
  const missingCapabilities: FixtureProductionReaderCapability[] = [];
  if (options.readiness === undefined && options.readinessReader === undefined) {
    missingCapabilities.push("readiness");
  }
  if (options.exposureForecast === undefined && options.exposureForecastReader === undefined) {
    missingCapabilities.push("exposureForecast");
  }
  if (options.confirmedPublicReadbackReader === undefined) {
    missingCapabilities.push("confirmedPublicReadback");
  }
  if (missingCapabilities.length > 0) {
    throw new FixtureProductionReaderDependencyError(Object.freeze(missingCapabilities));
  }
}

export function projectFixtureDomainRuntimeConfig(
  base: RuntimeConfig,
  domain: FixtureDomain | null,
  step: FixturePlanStep | undefined
): RuntimeConfig {
  const next = structuredClone(base);
  next.writeMode = domain === null ? "disabled" : "enabled";
  next.approval = { ...next.approval, provider: "LOCAL", requirePush: false };
  next.fixtureOperations = {
    ...next.fixtureOperations,
    daoCreateWriteEnabled: domain === "DAO",
    nftSeedQuoteEnabled: domain === "NFT",
    nftSeedWriteEnabled: domain === "NFT"
  };
  for (const provider of [next.domainProviders.awaken, next.domainProviders.tomorrowDao, next.domainProviders.eforest]) {
    provider.chains.AELF.writeEnabled = false;
    provider.chains.tDVV.writeEnabled = false;
  }
  if (next.domainProviders.eforest.token !== undefined) {
    next.domainProviders.eforest.token.chains.AELF.writeEnabled = false;
    next.domainProviders.eforest.token.chains.tDVV.writeEnabled = false;
  }
  if (domain === "TOKEN" && next.domainProviders.eforest.token !== undefined) {
    next.domainProviders.eforest.token.chains.AELF.writeEnabled = true;
    next.domainProviders.eforest.token.chains.tDVV.writeEnabled = true;
  } else if (domain === "DAO" && step !== undefined) {
    next.domainProviders.tomorrowDao.chains[step.chainId].writeEnabled = true;
  } else if (domain === "NFT" && step !== undefined) {
    next.domainProviders.eforest.chains[step.chainId].writeEnabled = true;
  }
  return next;
}

function compositionHeaders(
  config: RuntimeConfig,
  owner: string,
  identityTokens: ProductionFixtureRuntimeOptions["identityTokens"]
): Record<string, string> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${config.gateway.gatewayBearerToken}`,
    accept: "application/json"
  };
  if (config.identity.mode === "trusted_headers") {
    headers["x-nyxid-user-id"] = owner;
    headers["x-nyxid-scopes"] = "gateway:admin";
    headers["x-nyxid-user-roles"] = "admin";
    return headers;
  }
  if (identityTokens === undefined) {
    throw new Error("Fixture production composition requires verified identity credentials");
  }
  headers["x-nyxid-identity-token"] = identityTokens.identityToken;
  headers["x-nyxid-delegation-token"] = identityTokens.delegationToken;
  return headers;
}

function requireReviewedStep(
  plan: ReviewedFixturePlan,
  operation: string,
  preparePath: string
): FixturePlanStep {
  const step = plan.steps.find((candidate) =>
    candidate.operation === operation && candidate.preparePath === preparePath
  );
  if (step === undefined) throw new Error("Fixture intent is outside the reviewed operation/path catalog");
  return step;
}

function assertActiveStep(
  input: FixturePrepareRequest,
  activeDomain: FixtureDomain | null,
  pendingStep: FixturePlanStep | undefined
): void {
  if (
    activeDomain !== input.domain || pendingStep === undefined ||
    pendingStep.stepId !== input.stepId || pendingStep.operation !== input.operation ||
    pendingStep.preparePath !== input.preparePath || pendingStep.chainId !== input.chainId ||
    pendingStep.walletRole !== input.walletRole
  ) {
    throw new Error("Fixture prepare is outside the active reviewed domain window");
  }
}

async function recoverIntent(input: {
  readonly intent: Awaited<ReturnType<RepositoryBundle["txIntentRepository"]["findByIdempotencyKey"]>> & {};
  readonly input: Parameters<FixtureGatewayBoundary["findIntent"]>[0];
  readonly step: FixturePlanStep;
  readonly owner: string;
  readonly repositoryBundle: RepositoryBundle;
  readonly inject: (
    method: "GET" | "POST",
    url: string,
    payload?: Readonly<Record<string, unknown>>,
    signal?: AbortSignal
  ) => Promise<GatewayResponse>;
  readonly signal?: AbortSignal;
}): Promise<FixtureIntentRecovery> {
  const { intent } = input;
  const routes = routesForIntent(intent);
  if (
    intent.ownerNyxUserId !== input.owner || intent.operation !== input.input.operation ||
    routes.preparePath !== input.input.preparePath || intent.idempotencyKey !== input.input.idempotencyKey
  ) {
    throw new Error("Fixture durable intent identity drifted");
  }
  assertWorkflowBinding(intent.workflowId, input.input.logicalWorkflowId, input.input.expectedWorkflowId);
  const approval = intent.approvalId === null || intent.approvalId === undefined
    ? undefined
    : await input.repositoryBundle.approvalEventRepository.getById(intent.approvalId);
  const dispatch = await input.repositoryBundle.txDispatchRepository.getByOwner(input.owner, intent.id);
  const base = {
    operation: intent.operation,
    preparePath: routes.preparePath,
    prepareId: intent.id,
    previewDigest: fixtureDigest(projectPersistedPreview(intent)),
    persistedIntentPayloadHash: intent.payloadHash,
    workflowId: requireText(intent.workflowId, "workflowId"),
    idempotencyKey: requireText(intent.idempotencyKey, "idempotencyKey"),
    ...(approval?.status === "APPROVED" ? { approvalDigest: approvalDigest(approval) } : {}),
    signedCount: dispatchSignedCount(dispatch),
    broadcastCount: dispatchBroadcastCount(dispatch),
    effectCount: 0
  };
  if (intent.status === "FAILED" || dispatch?.state === "FAILED") {
    return Object.freeze({ ...base, status: "FAILED" as const });
  }
  if (intent.status === "DENIED" || intent.status === "EXPIRED") {
    return Object.freeze({ ...base, status: "QUARANTINED" as const });
  }
  if (dispatch?.state === "UNKNOWN") return Object.freeze({ ...base, status: "UNKNOWN" as const });
  if (dispatch?.state === "CLAIMED") return Object.freeze({ ...base, status: "UNKNOWN" as const });
  if (
    intent.status === "CONFIRMED" || intent.status === "SENT" ||
    intent.status === "TX_PENDING" || dispatch !== undefined
  ) {
    const reconciled = await reconcileIntent({
      prepareId: intent.id,
      step: input.step,
      owner: input.owner,
      repositoryBundle: input.repositoryBundle,
      inject: input.inject,
      ...(input.signal === undefined ? {} : { signal: input.signal })
    });
    if (reconciled.status === "CONFIRMED") {
      return Object.freeze({
        ...base,
        status: "CONFIRMED" as const,
        transactionId: reconciled.transactionId,
        signedCount: reconciled.signedCount,
        broadcastCount: reconciled.broadcastCount,
        effectCount: 1 as const
      });
    }
    return Object.freeze({
      ...base,
      status: reconciled.status === "FAILED"
        ? "FAILED" as const
        : reconciled.status === "QUARANTINED"
          ? "QUARANTINED" as const
          : reconciled.status === "UNKNOWN"
            ? "UNKNOWN" as const
            : "PENDING" as const,
      signedCount: reconciled.signedCount,
      broadcastCount: reconciled.broadcastCount,
      effectCount: reconciled.effectCount
    });
  }
  return Object.freeze({
    ...base,
    status: intent.status === "APPROVED" && approval?.status === "APPROVED"
      ? "APPROVED" as const
      : "PREPARED" as const
  });
}

function projectPersistedPreview(intent: Pick<
  TxIntent,
  | "operation"
  | "workflowStage"
  | "chainId"
  | "summaryJson"
  | "providerSnapshotJson"
  | "payloadHash"
  | "riskLevel"
  | "expiresAt"
>): Record<string, unknown> {
  if (intent.operation.startsWith("TOKEN_")) {
    return projectTokenIntentPublicPreview(intent);
  }
  const summary = parseStoredRecord(intent.summaryJson, "intent summary");
  const preview: Record<string, unknown> = {
    operation: intent.operation,
    stage: intent.workflowStage,
    chainId: intent.chainId,
    summary,
    payloadHash: intent.payloadHash,
    riskLevel: intent.riskLevel,
    expiresAt: intent.expiresAt
  };
  if (intent.operation.startsWith("DAO_")) {
    const snapshot = parseStoredRecord(intent.providerSnapshotJson, "provider snapshot");
    preview.providerDigest = requireText(snapshot.digest, "provider digest");
  }
  return preview;
}

function routesForIntent(intent: {
  readonly operation: string;
  readonly summaryJson?: string | null;
}): { readonly preparePath: string; readonly sendPath: string } {
  if (intent.operation === "TOKEN_SEED_PURCHASE") {
    const summary = parseStoredRecord(intent.summaryJson, "intent summary");
    const routeRoot = summary.assetType === "NFT_COLLECTION"
      ? "/nfts/collections/seeds/purchase"
      : "/tokens/seeds/purchase";
    return { preparePath: `${routeRoot}/prepare`, sendPath: `${routeRoot}/send` };
  }
  const descriptor = FIXTURE_STEP_CATALOG.find(({ operation }) => operation === intent.operation);
  if (descriptor === undefined) throw new Error("Fixture durable intent operation is outside the closed catalog");
  return { preparePath: descriptor.preparePath, sendPath: descriptor.sendPath };
}

async function reconcileIntent(input: {
  readonly prepareId: string;
  readonly step: FixturePlanStep;
  readonly owner: string;
  readonly repositoryBundle: RepositoryBundle;
  readonly inject: (
    method: "GET" | "POST",
    url: string,
    payload?: Readonly<Record<string, unknown>>,
    signal?: AbortSignal
  ) => Promise<GatewayResponse>;
  readonly signal?: AbortSignal;
}): Promise<FixtureReconciliation> {
  const [intent, dispatch] = await Promise.all([
    input.repositoryBundle.txIntentRepository.getByOwner(input.owner, input.prepareId),
    input.repositoryBundle.txDispatchRepository.getByOwner(input.owner, input.prepareId)
  ]);
  const counters = {
    signedCount: dispatchSignedCount(dispatch),
    broadcastCount: dispatchBroadcastCount(dispatch),
    effectCount: 0
  };
  if (intent === undefined || intent.operation !== input.step.operation) {
    return Object.freeze({ ...counters, status: "UNKNOWN" as const });
  }
  if (intent.status === "FAILED" || dispatch?.state === "FAILED") {
    return Object.freeze({ ...counters, status: "FAILED" as const });
  }
  if (dispatch?.state === "UNKNOWN") return Object.freeze({ ...counters, status: "UNKNOWN" as const });
  const txId = intent.txId ?? dispatch?.txId;
  if (txId === null || txId === undefined || dispatch?.state !== "SUBMITTED") {
    return Object.freeze({ ...counters, status: "PENDING" as const });
  }
  if (dispatch.txId !== txId) return Object.freeze({ ...counters, status: "UNKNOWN" as const });
  const transaction = await input.inject(
    "GET",
    `/transactions/${encodeURIComponent(txId)}?chainId=${encodeURIComponent(input.step.chainId)}`,
    undefined,
    input.signal
  );
  if (transaction.statusCode < 200 || transaction.statusCode >= 300) {
    return Object.freeze({ ...counters, status: "UNKNOWN" as const });
  }
  if (transaction.body.txId !== txId || transaction.body.chainId !== input.step.chainId) {
    return Object.freeze({ ...counters, status: "UNKNOWN" as const });
  }
  if (transaction.body.status === "FAILED") return Object.freeze({ ...counters, status: "FAILED" as const });
  if (transaction.body.status !== "CONFIRMED") return Object.freeze({ ...counters, status: "PENDING" as const });
  return Object.freeze({
    status: "CONFIRMED" as const,
    prepareId: input.prepareId,
    transactionId: txId,
    signedCount: counters.signedCount,
    broadcastCount: counters.broadcastCount,
    effectCount: 1 as const
  });
}

async function observeConfirmedIntent(input: {
  readonly prepareId: string;
  readonly stepId: string;
  readonly transactionId: string;
  readonly step: FixturePlanStep;
  readonly walletAddress: string;
  readonly reader: FixtureConfirmedPublicReadbackReader;
  readonly inject: (
    method: "GET" | "POST",
    url: string,
    payload?: Readonly<Record<string, unknown>>,
    signal?: AbortSignal
  ) => Promise<GatewayResponse>;
  readonly signal?: AbortSignal;
}): Promise<Awaited<ReturnType<FixtureGatewayBoundary["observeConfirmedEffect"]>>> {
  const transaction = await input.inject(
    "GET",
    `/transactions/${encodeURIComponent(input.transactionId)}?chainId=${encodeURIComponent(input.step.chainId)}`,
    undefined,
    input.signal
  );
  if (
    transaction.statusCode < 200 || transaction.statusCode >= 300 ||
    transaction.body.txId !== input.transactionId || transaction.body.chainId !== input.step.chainId ||
    transaction.body.status !== "CONFIRMED"
  ) {
    throw new Error("Fixture confirmed transaction identity is invalid");
  }
  const transactionDetails = requireRecord(transaction.body.rawDetails, "transaction details");
  const readback = await input.reader.read({
    transaction: {
      chainId: input.step.chainId,
      transactionId: input.transactionId,
      details: transactionDetails
    },
    coordinates: {
      stepId: input.step.stepId,
      walletAddress: input.walletAddress
    },
    checkedAt: new Date().toISOString(),
    signal: input.signal ?? new AbortController().signal
  });
  if (
    readback.stepId !== input.step.stepId || readback.chainId !== input.step.chainId ||
    readback.transactionId !== input.transactionId || readback.publicNodeConfirmed !== true
  ) {
    throw new Error("Fixture confirmed public readback identity is invalid");
  }
  const observedStateDigest = requireDigest(readback.observedStateDigest, "observed state digest");
  const confirmedExposure = Object.freeze({
    valueRaw: requireRaw(readback.confirmedExposure.valueRaw, "confirmed value"),
    newAllowanceRaw: requireRaw(readback.confirmedExposure.newAllowanceRaw, "confirmed allowance"),
    feeReserveRaw: requireRaw(readback.confirmedExposure.feeReserveRaw, "confirmed fee reserve")
  });
  const publicFields = projectFixtureObservationFields({
    stepId: input.step.stepId,
    publicReadback: readback,
    transactionDetails
  });
  const effectDigest = fixtureDigest({
    transactionId: input.transactionId,
    effectKind: input.step.expectedEffectKind,
    observedStateDigest,
    ...publicFields
  });
  return Object.freeze({
    prepareId: input.prepareId,
    stepId: input.stepId,
    transactionId: input.transactionId,
    observedStateDigest,
    publicNodeConfirmed: true as const,
    confirmedExposure,
    observation: {
      transactionId: input.transactionId,
      aelfScanUrl: `https://testnet.aelfscan.io/${input.step.chainId}/tx/${input.transactionId}`,
      effectKind: input.step.expectedEffectKind,
      effectDigest,
      observedStateDigest,
      ...publicFields
    }
  });
}

function assertWorkflowBinding(
  actual: string | null | undefined,
  logical: string,
  expected: string | undefined
): void {
  if (actual === null || actual === undefined || actual.length === 0) {
    throw new Error("Fixture durable workflow identity is unavailable");
  }
  if (expected !== undefined && actual !== expected) {
    throw new Error("Fixture durable workflow identity drifted");
  }
  if (expected === undefined && logical.length === 0) {
    throw new Error("Fixture logical workflow identity is unavailable");
  }
}

function projectVerifiedPosture(
  readiness: GatewayResponse,
  runtimeConfig: RuntimeConfig,
  activeDomain: FixtureDomain | null
): Awaited<ReturnType<FixtureGatewayBoundary["readPosture"]>> {
  if (readiness.statusCode < 200 || readiness.statusCode >= 300) return unsafePosture();
  const writeMode = requireOptionalRecord(readiness.body.writeMode);
  const approvalProvider = requireOptionalRecord(readiness.body.approvalProvider);
  const projectedDomains = enabledFixtureDomains(runtimeConfig);
  const expectedWriteMode = activeDomain === null ? "disabled" : "enabled";
  if (
    writeMode?.mode !== expectedWriteMode || runtimeConfig.writeMode !== expectedWriteMode ||
    approvalProvider?.provider !== "LOCAL" || runtimeConfig.approval.provider !== "LOCAL" ||
    runtimeConfig.approval.requirePush !== false ||
    projectedDomains.length !== (activeDomain === null ? 0 : 1) ||
    (activeDomain !== null && projectedDomains[0] !== activeDomain)
  ) {
    return unsafePosture();
  }
  return Object.freeze({
    writeMode: expectedWriteMode,
    enabledDomains: Object.freeze([...projectedDomains]),
    approvalProvider: "LOCAL" as const,
    mobileDeliveryCount: 0
  });
}

function enabledFixtureDomains(config: RuntimeConfig): FixtureDomain[] {
  if (config.writeMode !== "enabled") return [];
  const domains: FixtureDomain[] = [];
  const token = config.domainProviders.eforest.token;
  if (token !== undefined && Object.values(token.chains).some(({ writeEnabled }) => writeEnabled)) {
    domains.push("TOKEN");
  }
  if (Object.values(config.domainProviders.tomorrowDao.chains).some(({ writeEnabled }) => writeEnabled)) {
    domains.push("DAO");
  }
  if (Object.values(config.domainProviders.eforest.chains).some(({ writeEnabled }) => writeEnabled)) {
    domains.push("NFT");
  }
  return domains;
}

function unsafePosture(): Awaited<ReturnType<FixtureGatewayBoundary["readPosture"]>> {
  return Object.freeze({
    writeMode: "enabled" as const,
    enabledDomains: Object.freeze(["TOKEN", "DAO", "NFT"] as const),
    approvalProvider: "NYXID" as const,
    mobileDeliveryCount: 1
  });
}

function approvalDigest(approval: {
  readonly id: string;
  readonly txIntentId: string;
  readonly approverNyxUserId: string;
  readonly provider: string;
  readonly channel: string;
  readonly status: string;
  readonly approvedAt: string | null;
  readonly deniedAt: string | null;
  readonly expiresAt: string;
  readonly createdAt: string;
}): string {
  return fixtureDigest({
    id: approval.id,
    txIntentId: approval.txIntentId,
    approverNyxUserId: approval.approverNyxUserId,
    provider: approval.provider,
    channel: approval.channel,
    status: approval.status,
    approvedAt: approval.approvedAt,
    deniedAt: approval.deniedAt,
    expiresAt: approval.expiresAt,
    createdAt: approval.createdAt
  });
}

function dispatchSignedCount(dispatch: { readonly state: string; readonly signedDigest: string | null } | undefined): number {
  return dispatch !== undefined && (dispatch.signedDigest !== null || ["SIGNED", "SUBMITTED"].includes(dispatch.state))
    ? 1
    : 0;
}

function dispatchBroadcastCount(dispatch: { readonly state: string; readonly txId: string | null } | undefined): number {
  return dispatch?.state === "SUBMITTED" && dispatch.txId !== null ? 1 : 0;
}

function mapSendStatus(status: string): "SENT" | "PENDING" | "UNKNOWN" | "CONFIRMED" {
  if (status === "CONFIRMED") return "CONFIRMED";
  if (status === "UNKNOWN") return "UNKNOWN";
  if (status === "SENT") return "SENT";
  return "PENDING";
}

function parseStoredRecord(value: string | null | undefined, label: string): Record<string, unknown> {
  if (value === null || value === undefined) throw new Error(`Fixture ${label} is unavailable`);
  try {
    return requireRecord(JSON.parse(value) as unknown, label);
  } catch {
    throw new Error(`Fixture ${label} is invalid`);
  }
}

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Fixture ${label} is invalid`);
  }
  return value as Record<string, unknown>;
}

function requireOptionalRecord(value: unknown): Record<string, unknown> | undefined {
  return value === null || typeof value !== "object" || Array.isArray(value)
    ? undefined
    : value as Record<string, unknown>;
}

function requireText(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) throw new Error(`Fixture ${label} is invalid`);
  return value;
}

function requireDigest(value: unknown, label: string): string {
  const digest = requireText(value, label);
  if (!/^[0-9a-f]{64}$/u.test(digest)) throw new Error(`Fixture ${label} is invalid`);
  return digest;
}

function requireRaw(value: unknown, label: string): string {
  const raw = requireText(value, label);
  if (!/^(0|[1-9][0-9]*)$/u.test(raw)) throw new Error(`Fixture ${label} is invalid`);
  return raw;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) throw signal.reason ?? new Error("Fixture Gateway operation aborted");
}
