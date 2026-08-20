import { randomUUID } from "node:crypto";
import fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import { ContractViewAdapter, type ContractViewProvider } from "./adapters/contract-view-adapter.js";
import { ContractWriteAdapter, type ContractWriteProvider } from "./adapters/contract-write-adapter.js";
import {
  AwakenAdapter,
  type AwakenNetworkConfig,
  type AwakenReadSdk
} from "./adapters/awaken-adapter.js";
import { DomainChainReadAdapter } from "./adapters/domain-chain-read-adapter.js";
import type { FixtureGatewayBoundary } from "./adapters/fixture-gateway-client.js";
import type { FixturePlanStep, ReviewedFixturePlan } from "./domain/fixture-closure.js";
import {
  DescriptorBoundDaoCreateCodec,
  RuntimeDaoCreateDescriptorProvider,
  type DaoCreateDescriptorSource
} from "./adapters/dao-create-codec.js";
import {
  BoundedDaoFixtureReader,
  type DaoFixtureReader,
  type DaoFixtureSource
} from "./adapters/dao-fixture-reader.js";
import { FileTokenBudgetAuthorizationAdapter } from "./adapters/token-budget-authorization-adapter.js";
import { EforestAdapter, type EforestReadSdk } from "./adapters/eforest-adapter.js";
import { EforestRuntimeSdk } from "./adapters/eforest-runtime-sdk.js";
import { NftSeedReader } from "./adapters/nft-seed-reader.js";
import {
  TomorrowDaoAdapter,
  type TomorrowDaoReadSdk
} from "./adapters/tomorrowdao-adapter.js";
import {
  createHttpAelfNodeAdapterFromEnv,
  type AelfNodeAdapter,
  type AelfNodeReadiness
} from "./adapters/aelf-node-adapter.js";
import { createUnavailablePortfolioProvider, type PortfolioProvider } from "./adapters/portfolio-adapter.js";
import {
  createHttpAelfScanAdapterFromEnv,
  type AelfScanAdapter
} from "./adapters/aelfscan-adapter.js";
import { PortkeyCaAdapter, type PortkeyCaProvider } from "./adapters/portkey-ca-adapter.js";
import { PortkeyEoaAdapter, type PortkeyEoaProvider } from "./adapters/portkey-eoa-adapter.js";
import { PublicNodeBalanceProvider } from "./adapters/public-node-balance-provider.js";
import {
  PortkeyEoaRuntimeProvider,
  type PortkeyEoaRuntimeProviderOptions
} from "./adapters/portkey-eoa-runtime-provider.js";
import {
  ProviderWorkerClient,
  UnixSocketProviderWorkerTransport,
  type ProviderWorkerTransport
} from "./adapters/provider-worker-client.js";
import type { ProviderWorkerRpc } from "./adapters/provider-worker-contract.js";
import { loadEoaRuntimeConfig, type EoaRuntimeConfig } from "./config/eoa-runtime.js";
import {
  loadDomainProviderConfig,
  loadFixtureOperationFoundationConfig,
  type DomainProviderConfig
} from "./config/domain-providers.js";
import { loadRuntimeConfig, type RuntimeConfig } from "./config/env.js";
import {
  assertDisabledFixtureCandidateConfig,
  type FixtureCandidateConfig
} from "./config/fixture-closure.js";
import {
  assertNyxIdIdentityRuntimeAllowed,
  loadNyxIdIdentityConfig,
  type NyxIdIdentityConfig
} from "./config/identity.js";
import {
  loadApprovalProviderConfig,
  type ApprovalProviderConfig
} from "./config/approval-provider.js";
import { loadGatewayPolicyConfig, pinoRedactionPaths, type GatewayPolicyConfig } from "./config/policy.js";
import { defaultTxPollerConfig, loadTxPollerConfig, type TxPollerConfig } from "./config/poller.js";
import {
  loadGatewayWriteMode,
  resolveGatewayWriteDomain,
  type GatewayWriteMode
} from "./config/write-mode.js";
import { loadTokenBudgetAuthorizationConfig } from "./config/token-budget-authorization.js";
import {
  loadReadProviderEndpointConfig,
  resolveAelfNodeRpcUrl,
  type ReadProviderEndpointConfig
} from "./config/provider-endpoints.js";
import {
  createSqliteRepositoryBundle,
  type RepositoryBundle,
  type SqliteDatabase,
  type StorageBackendDiagnostics
} from "./db/client.js";
import { bootstrapRepositoryBundle } from "./db/migrate.js";
import {
  type ApprovalEventRepository
} from "./db/repositories/approval-event-repository.js";
import type { ExternalApprovalDeliveryRepository } from "./db/repositories/external-approval-delivery-repository.js";
import type { AuditEventRepository } from "./db/repositories/audit-event-repository.js";
import type { TxIntentRepository } from "./db/repositories/tx-intent-repository.js";
import type { TxDispatchRepository } from "./db/repositories/tx-dispatch-repository.js";
import type { CaAuthSessionRepository } from "./db/repositories/ca-auth-session-repository.js";
import type { WalletProvisionRepository } from "./db/repositories/wallet-provision-repository.js";
import {
  type WalletProfileRepository
} from "./db/repositories/wallet-profile-repository.js";
import type { GatewayUnitOfWork } from "./db/unit-of-work.js";
import { registerAuthPlugin } from "./plugins/auth.js";
import { registerErrorHandler } from "./plugins/error-handler.js";
import {
  createApprovalRuntimeMetrics,
  registerMetricsPlugin,
  type ApprovalRuntimeMetrics,
  type ApprovalRuntimeOutcome
} from "./plugins/metrics.js";
import { registerOpenApiPlugin } from "./plugins/openapi.js";
import { registerTracePlugin } from "./plugins/trace.js";
import { registerWriteModePlugin } from "./plugins/write-mode.js";
import { registerAdminRoutes } from "./routes/admin.js";
import { registerAwakenReadRoutes } from "./routes/awaken-read.js";
import { registerAwakenWriteRoutes } from "./routes/awaken-write.js";
import { registerApprovalRoutes } from "./routes/approvals.js";
import { registerBalanceRoutes } from "./routes/balances.js";
import { registerCaAuthRoutes } from "./routes/ca-auth.js";
import { registerCaOperationRoutes } from "./routes/ca-operations.js";
import { registerChainRoutes } from "./routes/chains.js";
import { registerContractViewRoutes } from "./routes/contract-view.js";
import { registerContractWriteRoutes } from "./routes/contract-write.js";
import { registerDaoReadRoutes } from "./routes/dao-read.js";
import { registerDaoWriteRoutes } from "./routes/dao-write.js";
import { registerExplorerRoutes } from "./routes/explorer.js";
import { registerHealthRoutes } from "./routes/health.js";
import { registerNftReadRoutes } from "./routes/nft-read.js";
import { registerNftWriteRoutes } from "./routes/nft-write.js";
import { registerPortfolioRoutes } from "./routes/portfolio.js";
import { registerTransactionRoutes } from "./routes/transactions.js";
import { registerTransferRoutes } from "./routes/transfers.js";
import { registerTokenLifecycleRoutes } from "./routes/token-lifecycle.js";
import { registerWalletRoutes } from "./routes/wallets.js";
import type { ChainId, GatewayConfig } from "./schemas/common.js";
import {
  createRepositoryAuditService,
  createInMemoryAuditService,
  recordApprovalRuntimeAudit,
  registerAuditHooks,
  registerAuditService,
  type AuditService
} from "./services/audit-service.js";
import { BalanceService, type AelfBalanceProvider } from "./services/balance-service.js";
import { AwakenReadService } from "./services/awaken-read-service.js";
import { AwakenWriteService } from "./services/awaken-write-service.js";
import { CaAuthService, type CaAuthServiceOptions } from "./services/ca-auth-service.js";
import { createChainQueryService } from "./services/chain-query-service.js";
import { ContractViewService } from "./services/contract-view-service.js";
import { DaoReadService } from "./services/dao-read-service.js";
import { DaoWriteService, type DaoFixtureCapability } from "./services/dao-write-service.js";
import { DomainIntentService } from "./services/domain-intent-service.js";
import { createExplorerService } from "./services/explorer-service.js";
import { PortfolioService } from "./services/portfolio-service.js";
import { ApprovalService, type ApprovalServiceOptions } from "./services/approval-service.js";
import {
  DispatchService,
  type DispatchServiceDependencies,
  type DispatchServiceOptions
} from "./services/dispatch-service.js";
import {
  CaOperationService,
  type CaOperationServiceOptions
} from "./services/ca-operation-service.js";
import {
  ContractWriteService,
  type AelfContractWriteSender,
  type ContractWriteServiceOptions
} from "./services/contract-write-service.js";
import { AdvancedApprovalPolicy } from "./domain/advanced-approval-policy.js";
import {
  approvalProjectors,
  createApprovalDeliveryProjection,
  governedApprovalOperations
} from "./domain/approval-projection.js";
import { ApprovalProviderError, type ApprovalProvider } from "./domain/approval-provider.js";
import type { ExternalApprovalDelivery } from "./domain/external-approval.js";
import {
  TransferService,
  type AelfTransferSigner,
  type TransferFeeEstimator,
  type TransferServiceOptions
} from "./services/transfer-service.js";
import {
  OperatorReadinessService,
  type ApprovalProviderRuntimeReadiness,
  type OperatorRuntimeReadiness
} from "./services/operator-readiness-service.js";
import { NyxIdentityService } from "./services/nyx-identity-service.js";
import { NftReadService } from "./services/nft-read-service.js";
import {
  NftWriteService,
  type NftMarketExecutionDetail,
  type NftPriceExecutionQuote,
  type NftWriteReader
} from "./services/nft-write-service.js";
import { TxPollerService } from "./services/tx-poller-service.js";
import {
  TokenLifecycleService,
  type TokenBudgetAuthorizer,
  type TokenLifecycleChainReader
} from "./services/token-lifecycle-service.js";
import { SpendHistoryService } from "./services/spend-history-service.js";
import { WalletService } from "./services/wallet-service.js";
import {
  WalletProvisionService,
  type WalletProvisionServiceOptions
} from "./services/wallet-provision-service.js";
import {
  ProductionClosurePublicCodec,
  type ProductionClosurePublicMapper
} from "./services/production-closure-types.js";
import { startTxPollerWorker } from "./workers/tx-poller.js";
import {
  DispatchReconciler,
  loadDispatchReconcilerConfig,
  startDispatchReconcilerWorker,
  type DispatchReconcilerConfig,
  type DispatchReconcilerWorker
} from "./workers/dispatch-reconciler.js";
import { ProviderWorkerSupervisor } from "./workers/provider-worker-supervisor.js";
import {
  createApprovalDeliveryWorker,
  type ApprovalDeliveryWorker,
  type CreateApprovalDeliveryWorkerOptions
} from "./workers/approval-delivery-worker.js";
import {
  createNyxApprovalSession,
  type NyxApprovalSession
} from "./adapters/nyxid-approval-session.js";
import {
  HttpNyxApprovalClient,
  type NyxApprovalClient
} from "./adapters/nyxid-approval-client.js";
import { ApprovalDeliveryService } from "./services/approval-delivery-service.js";
import type { ApprovalCoordinatorOutcome } from "./services/approval-coordinator.js";
import type { LiveCaseReadinessService } from "./services/live-case-readiness-service.js";
import type {
  FixtureExposureForecastBoundary,
  FixtureExposureForecastResult,
  FixtureReadinessBoundary,
  FixtureReadinessResult
} from "./services/fixture-readiness-service.js";
import {
  FixtureRunnerService,
  type FixtureLedgerRepository
} from "./services/fixture-runner-service.js";

export type FixtureCandidateServiceComposition =
  | { readonly status: "DISABLED"; readonly blockerCode: "FIXTURE_CANDIDATE_DISABLED" }
  | { readonly status: "DEGRADED"; readonly blockerCode: "FIXTURE_CANDIDATE_DEPENDENCY_MISSING" }
  | {
      readonly status: "READY";
      readonly createRunner: (repository: FixtureLedgerRepository) => FixtureRunnerService;
      readonly preflight: {
        readPosture(): ReturnType<FixtureGatewayBoundary["readPosture"]>;
        readStepReadiness(plan: ReviewedFixturePlan, step: FixturePlanStep): Promise<
          | { readonly status: "READY" }
          | {
              readonly status: "DEFERRED";
              readonly reason: "PREDECESSOR_UNCONFIRMED";
              readonly predecessorStepIds: readonly string[];
            }
          | { readonly status: "BLOCKED"; readonly blockerCode: string }
        >;
        readStepExposureForecast(plan: ReviewedFixturePlan, step: FixturePlanStep): Promise<
          | ({
              readonly status: "FORECAST";
              readonly stepId: string;
              readonly chainId: "AELF" | "tDVV";
              readonly checkedAt: string;
              readonly expiresAt: string;
              readonly valueRaw: string;
              readonly newAllowanceRaw: string;
              readonly feeReserveRaw: string;
            })
          | { readonly status: "BLOCKED"; readonly blockerCode: string }
        >;
      };
    };

export interface GatewayExtensionSeams {
  portkeyCaAdapter: PortkeyCaAdapter;
  contractViewAdapter: ContractViewAdapter;
  contractWriteAdapter: ContractWriteAdapter;
  providerWorkerClient: ProviderWorkerRpc | undefined;
  publicDtoCodec: ProductionClosurePublicMapper;
  liveCaseReadinessService?: Pick<LiveCaseReadinessService, "evaluate">;
  fixtureCandidate: FixtureCandidateServiceComposition;
  dispatchReconcilerWorker?: DispatchReconcilerWorker;
  approvalDeliveryWorker?: ApprovalDeliveryWorker;
}

declare module "fastify" {
  interface FastifyInstance {
    extensionSeams: GatewayExtensionSeams;
  }
}

export interface BuildAppOptions {
  runtimeConfig?: RuntimeConfig;
  config?: GatewayConfig;
  identityConfig?: NyxIdIdentityConfig;
  identityService?: NyxIdentityService;
  writeMode?: GatewayWriteMode;
  eoaRuntimeConfig?: EoaRuntimeConfig;
  policy?: GatewayPolicyConfig;
  logger?: FastifyServerOptions["logger"];
  auditService?: AuditService;
  database?: SqliteDatabase;
  repositoryBundle?: RepositoryBundle;
  walletRepository?: WalletProfileRepository;
  txIntentRepository?: TxIntentRepository;
  approvalEventRepository?: ApprovalEventRepository;
  externalApprovalDeliveryRepository?: ExternalApprovalDeliveryRepository;
  txDispatchRepository?: TxDispatchRepository;
  walletProvisionRepository?: WalletProvisionRepository;
  caAuthSessionRepository?: CaAuthSessionRepository;
  gatewayUnitOfWork?: GatewayUnitOfWork;
  auditEventRepository?: AuditEventRepository;
  balanceProvider?: AelfBalanceProvider;
  portkeyEoaProvider?: PortkeyEoaProvider;
  portkeyCaProvider?: PortkeyCaProvider;
  /** Caller-owned injected read providers are never disposed by the app. */
  contractViewProvider?: ContractViewProvider;
  contractWriteProvider?: ContractWriteProvider;
  contractWriteSender?: AelfContractWriteSender;
  domainProviderConfig?: DomainProviderConfig;
  readProviderEndpointConfig?: ReadProviderEndpointConfig;
  awakenAdapter?: AwakenAdapter;
  tomorrowDaoAdapter?: TomorrowDaoAdapter;
  eforestAdapter?: EforestAdapter;
  domainChainReadAdapter?: DomainChainReadAdapter;
  daoCreateDescriptorSource?: DaoCreateDescriptorSource;
  daoFixtureSource?: DaoFixtureSource;
  daoFixtureReader?: DaoFixtureReader;
  daoFixtureCapability?: DaoFixtureCapability;
  tokenLifecycleChainReader?: TokenLifecycleChainReader;
  tokenBudgetAuthorizer?: TokenBudgetAuthorizer;
  tokenLifecycleNow?: () => Date;
  tokenWorkflowIdFactory?: () => string;
  awakenReadSdk?: AwakenReadSdk;
  tomorrowDaoReadSdk?: TomorrowDaoReadSdk;
  eforestReadSdk?: EforestReadSdk;
  portfolioProvider?: PortfolioProvider;
  aelfscanAdapter?: AelfScanAdapter;
  aelfNodeAdapter?: AelfNodeAdapter;
  txPollerConfig?: TxPollerConfig;
  txPollerService?: TxPollerService;
  txPollerNow?: () => Date;
  portkeyEoaRuntimeProviderOptions?: PortkeyEoaRuntimeProviderOptions;
  providerWorkerTransport?: ProviderWorkerTransport;
  providerWorkerClient?: ProviderWorkerRpc;
  providerWorkerSupervisor?: ProviderWorkerSupervisor;
  dispatchServiceOptions?: DispatchServiceOptions;
  resolveCaSession?: DispatchServiceDependencies["resolveCaSession"];
  dispatchReconcilerConfig?: DispatchReconcilerConfig;
  transferSigner?: AelfTransferSigner;
  transferFeeEstimator?: TransferFeeEstimator;
  transferNow?: () => Date;
  caOperationNow?: () => Date;
  approvalBaseUrl?: string;
  advancedApprovalPolicy?: AdvancedApprovalPolicy;
  spendHistoryService?: SpendHistoryService;
  walletProvisionServiceOptions?: WalletProvisionServiceOptions;
  caAuthServiceOptions?: CaAuthServiceOptions;
  approvalProviderConfig?: ApprovalProviderConfig;
  approvalSession?: NyxApprovalSession;
  approvalDeliveryWorkerFactory?: (
    options: CreateApprovalDeliveryWorkerOptions
  ) => ApprovalDeliveryWorker;
  approvalReadinessSource?: () => Promise<ApprovalProviderRuntimeReadiness>;
  approvalNow?: () => number;
  approvalProjectorOperations?: readonly string[];
  approvalTraceIdFactory?: () => string;
  liveCaseReadinessService?: Pick<LiveCaseReadinessService, "evaluate">;
  fixtureGateway?: FixtureGatewayBoundary;
  fixtureReadiness?: FixtureReadinessBoundary;
  fixtureExposureForecast?: FixtureExposureForecastBoundary;
  fixtureRunnerTimeoutMs?: number;
  fixtureNow?: () => Date;
}

export interface FixtureCandidateRuntimeComposition {
  readonly runtimeConfig: RuntimeConfig;
  readonly state: Omit<FixtureCandidateConfig, "caps">;
}

export function composeFixtureCandidateRuntime(
  runtimeConfig: RuntimeConfig,
  candidateConfig: FixtureCandidateConfig
): FixtureCandidateRuntimeComposition {
  assertDisabledFixtureCandidateConfig(candidateConfig);
  const token = runtimeConfig.domainProviders.eforest.token;
  const candidateRuntime: RuntimeConfig = {
    ...runtimeConfig,
    writeMode: "disabled",
    approval: { ...runtimeConfig.approval, provider: "LOCAL", requirePush: false },
    fixtureOperations: {
      ...runtimeConfig.fixtureOperations,
      ...candidateConfig.fixtureOperations,
      capRawByChain: { AELF: candidateConfig.caps.AELF, tDVV: candidateConfig.caps.tDVV }
    },
    domainProviders: {
      awaken: {
        ...runtimeConfig.domainProviders.awaken,
        chains: {
          AELF: { ...runtimeConfig.domainProviders.awaken.chains.AELF, writeEnabled: false },
          tDVV: { ...runtimeConfig.domainProviders.awaken.chains.tDVV, writeEnabled: false }
        }
      },
      tomorrowDao: {
        ...runtimeConfig.domainProviders.tomorrowDao,
        chains: {
          AELF: { ...runtimeConfig.domainProviders.tomorrowDao.chains.AELF, writeEnabled: false },
          tDVV: { ...runtimeConfig.domainProviders.tomorrowDao.chains.tDVV, writeEnabled: false }
        }
      },
      eforest: {
        ...runtimeConfig.domainProviders.eforest,
        chains: {
          AELF: { ...runtimeConfig.domainProviders.eforest.chains.AELF, writeEnabled: false },
          tDVV: { ...runtimeConfig.domainProviders.eforest.chains.tDVV, writeEnabled: false }
        },
        ...(token === undefined ? {} : {
          token: {
            ...token,
            chains: {
              AELF: { ...token.chains.AELF, writeEnabled: false },
              tDVV: { ...token.chains.tDVV, writeEnabled: false }
            }
          }
        })
      }
    }
  };
  return Object.freeze({
    runtimeConfig: candidateRuntime,
    state: Object.freeze({
      mode: candidateConfig.mode,
      writeMode: candidateConfig.writeMode,
      approvalProvider: candidateConfig.approvalProvider,
      mobileDeliveryCount: candidateConfig.mobileDeliveryCount,
      enabledDomains: candidateConfig.enabledDomains,
      fixtureOperations: candidateConfig.fixtureOperations
    })
  });
}

export function composeFixtureCandidateServices(input: {
  readonly gateway?: FixtureGatewayBoundary;
  readonly readiness?: FixtureReadinessBoundary;
  readonly exposureForecast?: FixtureExposureForecastBoundary;
  readonly timeoutMs?: number;
  readonly now?: () => Date;
}): FixtureCandidateServiceComposition {
  if (
    input.gateway === undefined && input.readiness === undefined &&
    input.exposureForecast === undefined
  ) {
    return Object.freeze({ status: "DISABLED", blockerCode: "FIXTURE_CANDIDATE_DISABLED" });
  }
  if (
    input.gateway === undefined || input.readiness === undefined ||
    input.exposureForecast === undefined
  ) {
    return Object.freeze({
      status: "DEGRADED",
      blockerCode: "FIXTURE_CANDIDATE_DEPENDENCY_MISSING"
    });
  }
  const gateway = input.gateway;
  const readiness = input.readiness;
  const exposureForecast = input.exposureForecast;
  const now = input.now ?? (() => new Date());
  return Object.freeze({
    status: "READY",
    createRunner: (repository: FixtureLedgerRepository) => new FixtureRunnerService({
      gateway,
      readiness,
      exposureForecast,
      repository,
      ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs })
    }),
    preflight: Object.freeze({
      readPosture: async () => await gateway.readPosture(),
      readStepReadiness: async (plan: ReviewedFixturePlan, step: FixturePlanStep) => {
        const result: FixtureReadinessResult = await readiness.evaluate({
          plan,
          step,
          checkedAt: now().toISOString(),
          phase: "PREFLIGHT",
          predecessorProjection: []
        });
        if (result.status === "READY") return Object.freeze({ status: "READY" as const });
        if (result.status === "DEFERRED") {
          return Object.freeze({
            status: "DEFERRED" as const,
            reason: result.reason,
            predecessorStepIds: Object.freeze([...result.predecessorStepIds])
          });
        }
        return Object.freeze({ status: "BLOCKED" as const, blockerCode: result.blockerCode });
      },
      readStepExposureForecast: async (plan: ReviewedFixturePlan, step: FixturePlanStep) => {
        const result: FixtureExposureForecastResult = await exposureForecast.forecast({
          plan,
          step,
          checkedAt: now().toISOString()
        });
        return result.status === "FORECAST"
          ? Object.freeze({
              status: "FORECAST" as const,
              stepId: result.stepId,
              chainId: result.chainId,
              checkedAt: result.checkedAt,
              expiresAt: result.expiresAt,
              valueRaw: result.valueRaw,
              newAllowanceRaw: result.newAllowanceRaw,
              feeReserveRaw: result.feeReserveRaw
            })
          : Object.freeze({ status: "BLOCKED" as const, blockerCode: result.blockerCode });
      }
    })
  });
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const runtimeConfig = options.runtimeConfig ?? (options.config === undefined ? loadRuntimeConfig(process.env) : undefined);
  const config = options.config ?? requireRuntimeConfig(runtimeConfig).gateway;
  const policy = options.policy ?? runtimeConfig?.policy ?? loadGatewayPolicyConfig(process.env);
  const eoaRuntimeConfig = options.eoaRuntimeConfig ?? runtimeConfig?.eoa ?? loadEoaRuntimeConfig(process.env);
  const identityConfig =
    options.identityConfig ?? runtimeConfig?.identity ?? loadNyxIdIdentityConfig(process.env);
  assertNyxIdIdentityRuntimeAllowed(identityConfig, {
    nodeEnv: config.nodeEnv,
    host: config.host
  });
  if (config.nodeEnv === "production" && options.identityService !== undefined) {
    throw new Error("Custom identity service injection is disabled in production");
  }
  const identityService = options.identityService ?? new NyxIdentityService(identityConfig);
  const writeMode = options.writeMode ?? runtimeConfig?.writeMode ?? loadGatewayWriteMode(process.env);
  const fixtureOperationConfig = runtimeConfig?.fixtureOperations ??
    loadFixtureOperationFoundationConfig(process.env);
  const approvalProviderConfig = resolveApprovalProviderConfig(options, runtimeConfig, config);
  let repositoryBundle: { bundle: RepositoryBundle; closeWithApp: boolean } | undefined;
  let walletRepository: WalletProfileRepository;
  let txIntentRepository: TxIntentRepository;
  let approvalEventRepository: ApprovalEventRepository;
  let externalApprovalDeliveryRepository: ExternalApprovalDeliveryRepository;
  let txDispatchRepository: TxDispatchRepository;
  let walletProvisionRepository: WalletProvisionRepository;
  let caAuthSessionRepository: CaAuthSessionRepository;
  let gatewayUnitOfWork: GatewayUnitOfWork;
  let auditEventRepository: AuditEventRepository | undefined;

  const needsRepositoryBundle =
    options.walletRepository === undefined ||
    options.txIntentRepository === undefined ||
    options.approvalEventRepository === undefined ||
    options.externalApprovalDeliveryRepository === undefined ||
    options.txDispatchRepository === undefined ||
    options.walletProvisionRepository === undefined ||
    options.caAuthSessionRepository === undefined ||
    options.gatewayUnitOfWork === undefined ||
    (options.auditService === undefined && options.auditEventRepository === undefined);

  if (needsRepositoryBundle) {
    repositoryBundle = await resolveRepositoryBundle(config, options);
  }

  walletRepository = options.walletRepository ?? requireRepositoryBundle(repositoryBundle).bundle.walletRepository;
  txIntentRepository = options.txIntentRepository ?? requireRepositoryBundle(repositoryBundle).bundle.txIntentRepository;
  approvalEventRepository =
    options.approvalEventRepository ?? requireRepositoryBundle(repositoryBundle).bundle.approvalEventRepository;
  externalApprovalDeliveryRepository =
    options.externalApprovalDeliveryRepository ??
    requireRepositoryBundle(repositoryBundle).bundle.externalApprovalDeliveryRepository;
  txDispatchRepository =
    options.txDispatchRepository ?? requireRepositoryBundle(repositoryBundle).bundle.txDispatchRepository;
  walletProvisionRepository =
    options.walletProvisionRepository ??
    requireRepositoryBundle(repositoryBundle).bundle.walletProvisionRepository;
  caAuthSessionRepository =
    options.caAuthSessionRepository ??
    requireRepositoryBundle(repositoryBundle).bundle.caAuthSessionRepository;
  gatewayUnitOfWork =
    options.gatewayUnitOfWork ?? requireRepositoryBundle(repositoryBundle).bundle.unitOfWork;
  auditEventRepository =
    options.auditEventRepository ?? (repositoryBundle === undefined ? undefined : repositoryBundle.bundle.auditEventRepository);

  const providerWorkerClient = options.providerWorkerClient ?? buildProviderWorkerClient(runtimeConfig, options);
  const providerWorkerSupervisor =
    options.providerWorkerSupervisor ??
    buildProviderWorkerSupervisor(runtimeConfig, providerWorkerClient);
  const eoaProvider =
    options.portkeyEoaProvider ??
    buildConfiguredEoaProvider(
      eoaRuntimeConfig,
      options,
      providerWorkerClient,
      runtimeConfig !== undefined
    );
  const eoaAdapter = new PortkeyEoaAdapter(eoaProvider);
  const contractViewProvider =
    options.contractViewProvider ??
    (isContractViewProvider(eoaProvider) ? eoaProvider : undefined);
  const contractViewAdapter = new ContractViewAdapter(contractViewProvider);
  const domainProviderConfig =
    options.domainProviderConfig ?? runtimeConfig?.domainProviders ?? loadDomainProviderConfig(process.env);
  const readProviderEndpointConfig =
    options.readProviderEndpointConfig ?? loadReadProviderEndpointConfig(process.env);
  const aelfNodeAdapter = options.aelfNodeAdapter ?? createHttpAelfNodeAdapterFromEnv();
  const domainChainReadAdapter =
    options.domainChainReadAdapter ??
    new DomainChainReadAdapter({
      contractView: contractViewAdapter,
      config: domainProviderConfig,
      rpcUrls: collectDomainRpcUrls(readProviderEndpointConfig),
      aelfNode: aelfNodeAdapter
    });
  const awakenAdapter =
    options.awakenAdapter ??
    createAwakenAdapter(
      domainProviderConfig,
      readProviderEndpointConfig,
      domainChainReadAdapter,
      options.awakenReadSdk
    );
  const tomorrowDaoAdapter =
    options.tomorrowDaoAdapter ?? createTomorrowDaoAdapter(domainProviderConfig, options.tomorrowDaoReadSdk);
  const eforestReadSdk =
    options.eforestReadSdk ??
    new EforestRuntimeSdk({
      chainReader: domainChainReadAdapter,
      quoteTtlMs: domainProviderConfig.eforest.quoteTtlMs
    });
  const eforestAdapter =
    options.eforestAdapter ??
    createEforestAdapter(domainProviderConfig, eforestReadSdk, fixtureOperationConfig.nftSeedQuoteEnabled);
  const portfolioProvider =
    options.portfolioProvider ??
    (isPortfolioProvider(eoaProvider) ? eoaProvider : createUnavailablePortfolioProvider());
  const aelfscanAdapter = options.aelfscanAdapter ?? createHttpAelfScanAdapterFromEnv();
  const internallyOwnedReadProviders = collectInternallyOwnedReadProviders(options, {
    contractViewAdapter,
    portfolioProvider,
    aelfscanAdapter,
    aelfNodeAdapter,
    awakenAdapter,
    tomorrowDaoAdapter,
    eforestAdapter
  });
  const portkeyCaAdapter = new PortkeyCaAdapter(policy, options.portkeyCaProvider);
  const extensionSeams: GatewayExtensionSeams = {
    portkeyCaAdapter,
    contractViewAdapter,
    contractWriteAdapter: new ContractWriteAdapter(policy, options.contractWriteProvider),
    providerWorkerClient,
    publicDtoCodec: new ProductionClosurePublicCodec(),
    fixtureCandidate: composeFixtureCandidateServices({
      ...(options.fixtureGateway === undefined ? {} : { gateway: options.fixtureGateway }),
      ...(options.fixtureReadiness === undefined ? {} : { readiness: options.fixtureReadiness }),
      ...(options.fixtureExposureForecast === undefined
        ? {}
        : { exposureForecast: options.fixtureExposureForecast }),
      ...(options.fixtureRunnerTimeoutMs === undefined ? {} : { timeoutMs: options.fixtureRunnerTimeoutMs }),
      ...(options.fixtureNow === undefined ? {} : { now: options.fixtureNow })
    }),
    ...(options.liveCaseReadinessService === undefined
      ? {}
      : { liveCaseReadinessService: options.liveCaseReadinessService })
  };
  const walletService = new WalletService(walletRepository, eoaAdapter, extensionSeams.portkeyCaAdapter);
  const walletProvisionService = new WalletProvisionService(
    {
      unitOfWork: gatewayUnitOfWork,
      walletProvisionRepository,
      caAuthSessionRepository,
      walletRepository,
      ...(providerWorkerClient === undefined ? {} : { worker: providerWorkerClient }),
      eoaAdapter,
      caEnabled: policy.portkeyCaEnabled,
      preferWorkerForEoa: options.portkeyEoaProvider === undefined
    },
    options.walletProvisionServiceOptions
  );
  const caAuthService = new CaAuthService(
    {
      caAuthSessionRepository,
      walletProvisionRepository,
      txIntentRepository,
      walletRepository,
      walletProvisionService,
      ...(providerWorkerClient === undefined ? {} : { worker: providerWorkerClient }),
      caEnabled: policy.portkeyCaEnabled
    },
    options.caAuthServiceOptions
  );
  const balanceService = new BalanceService(
    walletRepository,
    options.balanceProvider ??
      (runtimeConfig !== undefined || options.domainProviderConfig !== undefined
        ? new PublicNodeBalanceProvider(domainChainReadAdapter, domainProviderConfig)
        : eoaAdapter)
  );
  const portfolioService = new PortfolioService(
    walletRepository,
    portfolioProvider
  );
  const contractViewService = new ContractViewService(policy, extensionSeams.contractViewAdapter);
  const advancedApprovalPolicy =
    options.advancedApprovalPolicy ?? new AdvancedApprovalPolicy(policy.advancedApprovalPolicy);
  const spendHistoryService = options.spendHistoryService ?? new SpendHistoryService(txIntentRepository);
  const app = fastify({
    logger: options.logger ?? false,
    ajv: {
      customOptions: {
        removeAdditional: false,
        coerceTypes: false
      }
    }
  });
  const auditService =
    options.auditService ??
    (auditEventRepository === undefined ? createInMemoryAuditService() : createRepositoryAuditService(auditEventRepository));
  const approvalNow = options.approvalNow ?? Date.now;
  const approvalMetrics = createApprovalRuntimeMetrics(() => app.metrics);
  const approvalRuntime = createConfiguredApprovalRuntime({
    config: approvalProviderConfig,
    repository: externalApprovalDeliveryRepository,
    unitOfWork: gatewayUnitOfWork,
    ...(options.approvalSession === undefined ? {} : { session: options.approvalSession }),
    ...(options.approvalDeliveryWorkerFactory === undefined
      ? {}
      : { workerFactory: options.approvalDeliveryWorkerFactory }),
    now: approvalNow,
    metrics: approvalMetrics,
    auditService,
    projectorOperations: options.approvalProjectorOperations ?? Object.keys(approvalProjectors),
    traceIdFactory: options.approvalTraceIdFactory ?? (() => `approval-runtime-${randomUUID()}`),
    onError: () => app.log.error("Nyx approval delivery run failed")
  });
  const dispatchService = new DispatchService(
    {
      unitOfWork: gatewayUnitOfWork,
      txIntentRepository,
      approvalEventRepository,
      externalApprovalDeliveryRepository,
      ...(approvalRuntime.deliveryService === undefined
        ? {}
        : { approvalDecisionRefresher: approvalRuntime.deliveryService }),
      walletRepository,
      txDispatchRepository,
      ...(providerWorkerClient === undefined ? {} : { worker: providerWorkerClient }),
      resolveCaSession:
        options.resolveCaSession ??
        ((input) => caAuthService.resolveReadySession(input))
    },
    {
      ...((options.dispatchServiceOptions?.now ?? options.transferNow ?? options.caOperationNow) === undefined
        ? {}
        : { now: options.dispatchServiceOptions?.now ?? options.transferNow ?? options.caOperationNow }),
      fixtureOperationConfig,
      ...options.dispatchServiceOptions
    }
  );
  const domainIntentService = new DomainIntentService(gatewayUnitOfWork, {
    selectApprovalProvider: () => approvalRuntime.provider
  });
  const awakenReadService = new AwakenReadService(awakenAdapter, walletRepository);
  const awakenWriteService = new AwakenWriteService({
    config: domainProviderConfig.awaken,
    walletRepository,
    txIntentRepository,
    domainIntentService,
    routeReader: awakenAdapter,
    allowanceReader: domainChainReadAdapter,
    sender: dispatchService
  });
  const daoReadService = new DaoReadService(tomorrowDaoAdapter, walletRepository);
  const daoFixtureReader =
    options.daoFixtureReader ??
    (options.daoFixtureSource === undefined
      ? undefined
      : new BoundedDaoFixtureReader(options.daoFixtureSource, {
          timeoutMs: domainProviderConfig.tomorrowDao.timeoutMs
        }));
  const daoFixtureCapability: DaoFixtureCapability =
    options.daoFixtureCapability ??
    (options.daoCreateDescriptorSource !== undefined && daoFixtureReader !== undefined
      ? {
          mode: "REQUIRED",
          createCodec: new DescriptorBoundDaoCreateCodec(
            new RuntimeDaoCreateDescriptorProvider({ source: options.daoCreateDescriptorSource })
          ),
          fixtureReader: daoFixtureReader,
          config: fixtureOperationConfig
        }
      : { mode: "DISABLED" });
  const daoWriteService = new DaoWriteService({
    config: domainProviderConfig.tomorrowDao,
    domainIntentService,
    txIntentRepository,
    walletRepository,
    contextReader: domainChainReadAdapter,
    proposalCodec: domainChainReadAdapter,
    voteSimulationReader: domainChainReadAdapter,
    sender: dispatchService,
    fixtureCapability: daoFixtureCapability
  });
  const nftReadService = new NftReadService(eforestAdapter);
  const nftWriteService = new NftWriteService({
    config: domainProviderConfig.eforest,
    fixtureOperationConfig,
    walletRepository,
    txIntentRepository,
    domainIntentService,
    reader: createNftWriteReader(eforestAdapter),
    seedReader: new NftSeedReader(eforestAdapter, domainChainReadAdapter, {
      quoteTtlMs: domainProviderConfig.eforest.token?.quoteTtlMs ??
        domainProviderConfig.eforest.quoteTtlMs,
      ...(options.fixtureNow === undefined ? {} : { now: options.fixtureNow })
    }),
    allowanceReader: domainChainReadAdapter,
    sender: dispatchService
  }, options.fixtureNow === undefined ? {} : { now: options.fixtureNow });
  const tokenLifecycleService = new TokenLifecycleService(
    {
      config: domainProviderConfig.eforest,
      walletRepository,
      txIntentRepository,
      txDispatchRepository,
      approvalEventRepository,
      domainIntentService,
      quoteReader: eforestAdapter,
      chainReader: options.tokenLifecycleChainReader ?? domainChainReadAdapter,
      budgetAuthorizer:
        options.tokenBudgetAuthorizer ??
        new FileTokenBudgetAuthorizationAdapter(
          runtimeConfig?.tokenBudgetAuthorization ??
            loadTokenBudgetAuthorizationConfig(process.env)
        ),
      isGlobalWriteEnabled: () => writeMode === "enabled",
      sender: dispatchService,
      maxIssueAmount: domainProviderConfig.eforest.maxSupply
    },
    {
      ...(options.tokenLifecycleNow === undefined ? {} : { now: options.tokenLifecycleNow }),
      ...(options.tokenWorkflowIdFactory === undefined
        ? {}
        : { workflowIdFactory: options.tokenWorkflowIdFactory }),
      ...(options.approvalBaseUrl === undefined ? {} : { approvalBaseUrl: options.approvalBaseUrl })
    }
  );
  const transferOptions = buildTransferOptions(
    options,
    eoaProvider,
    advancedApprovalPolicy,
    spendHistoryService,
    gatewayUnitOfWork,
    dispatchService,
    domainIntentService
  );
  const transferService = new TransferService(
    walletRepository,
    txIntentRepository,
    eoaAdapter,
    transferOptions
  );
  const contractWriteService = new ContractWriteService(
    policy,
    walletRepository,
    txIntentRepository,
    extensionSeams.contractWriteAdapter,
    buildContractWriteOptions(
      options,
      advancedApprovalPolicy,
      spendHistoryService,
      gatewayUnitOfWork,
      dispatchService,
      domainIntentService
    )
  );
  const caOperationService = new CaOperationService(
    policy,
    walletRepository,
    txIntentRepository,
    buildCaOperationOptions(options, gatewayUnitOfWork, dispatchService, domainIntentService)
  );
  const approvalService = new ApprovalService(
    txIntentRepository,
    approvalEventRepository,
    buildApprovalOptions(options, gatewayUnitOfWork, externalApprovalDeliveryRepository)
  );
  const txPollerConfig = resolveTxPollerConfig(options);
  const txPollerServiceOptions = options.txPollerNow === undefined ? {} : { now: options.txPollerNow };
  const txPollerService =
    options.txPollerService ??
    new TxPollerService(txIntentRepository, aelfNodeAdapter, txPollerServiceOptions);
  const dispatchReconciler = new DispatchReconciler(txDispatchRepository, dispatchService);
  const dispatchReconcilerConfig =
    options.dispatchReconcilerConfig ??
    loadDispatchReconcilerConfig(process.env, providerWorkerClient !== undefined);
  const dispatchReconcilerWorker = startDispatchReconcilerWorker(
    dispatchReconciler,
    dispatchReconcilerConfig,
    {
      onError: () => app.log.error("Durable dispatch reconciliation run failed")
    }
  );
  extensionSeams.dispatchReconcilerWorker = dispatchReconcilerWorker;
  if (approvalRuntime.worker !== undefined) {
    extensionSeams.approvalDeliveryWorker = approvalRuntime.worker;
  }
  const operatorReadinessService = new OperatorReadinessService({
    storageDiagnostics: readStorageDiagnostics(policy, repositoryBundle),
    auditService,
    approvalEventRepository,
    txDispatchRepository,
    readApprovalProviderReadiness:
      options.approvalReadinessSource ?? approvalRuntime.readReadiness,
    poller: {
      enabled: txPollerConfig.enabled,
      status: txPollerConfig.enabled ? "ready" : "disabled"
    },
    readRuntimeReadiness: async () =>
      await readOperatorRuntimeReadiness({
        writeMode,
        workerMode:
          providerWorkerSupervisor?.snapshot().mode ??
          runtimeConfig?.providerWorker.mode ??
          (providerWorkerClient === undefined ? "disabled" : "external"),
        providerWorkerClient,
        providerWorkerSupervisor,
        eoaRuntimeConfig,
        eoaProvider,
        eoaRequiresWorker: options.portkeyEoaProvider === undefined && eoaProvider !== undefined,
        caEnabled: policy.portkeyCaEnabled,
        aelfNodeAdapter,
        aelfscanAdapter,
        identityService,
        dispatchReconcilerWorker,
        domainProviderConfig,
        eforestAdapter
      })
  });
  app.addHook("onReady", async () => {
    await providerWorkerSupervisor?.start();
    await approvalRuntime.worker?.runOnce();
    if (dispatchReconcilerWorker.enabled) {
      await dispatchReconcilerWorker.runOnce();
    }
  });
  const txPollerWorker = startTxPollerWorker(txPollerService, txPollerConfig, {
    traceIdFactory: () => `tx-poller-${Date.now().toString(36)}`
  });
  app.addHook("onClose", async () => {
    txPollerWorker.stop();
    const closeErrors: unknown[] = [];
    if (approvalRuntime.worker !== undefined) {
      try {
        await approvalRuntime.worker.stop();
      } catch (error) {
        closeErrors.push(error);
      }
    }
    try {
      await dispatchReconcilerWorker.stop();
    } catch (error) {
      closeErrors.push(error);
    }
    if (providerWorkerSupervisor !== undefined) {
      try {
        await providerWorkerSupervisor.stop();
      } catch (error) {
        closeErrors.push(error);
      }
    }
    for (const provider of [...internallyOwnedReadProviders].reverse()) {
      try {
        provider.dispose();
      } catch (error) {
        closeErrors.push(error);
      }
    }
    if (repositoryBundle?.closeWithApp === true) {
      try {
        await repositoryBundle.bundle.close();
      } catch (error) {
        closeErrors.push(error);
      }
    }
    if (closeErrors.length === 1) {
      throw closeErrors[0];
    }
    if (closeErrors.length > 1) {
      throw new AggregateError(closeErrors, "App resource shutdown failed");
    }
  });

  await registerTracePlugin(app);
  registerErrorHandler(app);
  await registerOpenApiPlugin(app);
  await registerMetricsPlugin(app);
  await registerAuthPlugin(app, config, identityService);
  await registerWriteModePlugin(
    app,
    writeMode,
    runtimeConfig !== undefined || config.nodeEnv === "production" || !hasProviderWriteEnabled(domainProviderConfig)
      ? resolveGatewayWriteDomain(writeMode, domainProviderConfig)
      : undefined
  );
  app.decorate("extensionSeams", extensionSeams);
  registerAuditService(app, auditService);
  registerAuditHooks(app);
  await registerHealthRoutes(app, config);
  await registerChainRoutes(app);
  await registerWalletRoutes(app, walletService, walletProvisionService);
  await registerCaAuthRoutes(app, caAuthService);
  await registerBalanceRoutes(app, balanceService);
  await registerPortfolioRoutes(app, portfolioService);
  await registerAwakenReadRoutes(app, awakenReadService);
  await registerAwakenWriteRoutes(app, awakenWriteService);
  await registerDaoReadRoutes(app, daoReadService);
  await registerDaoWriteRoutes(app, daoWriteService);
  await registerNftReadRoutes(app, nftReadService);
  await registerNftWriteRoutes(app, nftWriteService);
  await registerTokenLifecycleRoutes(app, tokenLifecycleService);
  await registerContractViewRoutes(app, contractViewService);
  await registerTransferRoutes(app, transferService);
  await registerContractWriteRoutes(app, contractWriteService);
  await registerCaOperationRoutes(app, caOperationService);
  await registerApprovalRoutes(app, approvalService);
  await registerAdminRoutes(app, operatorReadinessService);
  await registerExplorerRoutes(app, createExplorerService(aelfscanAdapter));
  await registerTransactionRoutes(app, createChainQueryService(aelfNodeAdapter));

  return app;
}

function hasProviderWriteEnabled(config: DomainProviderConfig): boolean {
  return [
    ...Object.values(config.awaken.chains),
    ...Object.values(config.tomorrowDao.chains),
    ...Object.values(config.eforest.chains),
    ...Object.values(config.eforest.token?.chains ?? {})
  ].some(({ writeEnabled }) => writeEnabled);
}

interface DisposableReadProvider {
  dispose(): void;
}

function collectInternallyOwnedReadProviders(
  options: BuildAppOptions,
  providers: {
    contractViewAdapter: ContractViewAdapter;
    portfolioProvider: PortfolioProvider;
    aelfscanAdapter: AelfScanAdapter;
    aelfNodeAdapter: AelfNodeAdapter;
    awakenAdapter: AwakenAdapter;
    tomorrowDaoAdapter: TomorrowDaoAdapter;
    eforestAdapter: EforestAdapter;
  }
): DisposableReadProvider[] {
  const ownedCandidates: unknown[] = [];
  if (options.contractViewProvider === undefined) {
    ownedCandidates.push(providers.contractViewAdapter);
  }
  if (options.portfolioProvider === undefined) {
    ownedCandidates.push(providers.portfolioProvider);
  }
  if (options.aelfscanAdapter === undefined) {
    ownedCandidates.push(providers.aelfscanAdapter);
  }
  if (options.aelfNodeAdapter === undefined) {
    ownedCandidates.push(providers.aelfNodeAdapter);
  }
  if (options.awakenAdapter === undefined) {
    ownedCandidates.push(providers.awakenAdapter);
  }
  if (options.tomorrowDaoAdapter === undefined) {
    ownedCandidates.push(providers.tomorrowDaoAdapter);
  }
  if (options.eforestAdapter === undefined) {
    ownedCandidates.push(providers.eforestAdapter);
  }
  return ownedCandidates.filter(isDisposableReadProvider);
}

function isDisposableReadProvider(value: unknown): value is DisposableReadProvider {
  return typeof (value as { dispose?: unknown } | undefined)?.dispose === "function";
}

function collectDomainRpcUrls(
  endpoints: ReadProviderEndpointConfig
): Partial<Record<ChainId, string>> {
  const rpcUrls: Partial<Record<ChainId, string>> = {};
  for (const chainId of ["AELF", "tDVV"] as const) {
    const rpcUrl = resolveAelfNodeRpcUrl(endpoints.node, chainId);
    if (rpcUrl !== undefined) rpcUrls[chainId] = rpcUrl;
  }
  return rpcUrls;
}

function createAwakenAdapter(
  config: DomainProviderConfig,
  endpoints: ReadProviderEndpointConfig,
  chainReader: DomainChainReadAdapter,
  sdk?: AwakenReadSdk
): AwakenAdapter {
  const disabledEndpoint = "http://provider-disabled.invalid/";
  const apiBaseUrl = (config.awaken.apiBaseUrl ?? disabledEndpoint).replace(/\/+$/u, "");
  const networks = Object.fromEntries(
    (["AELF", "tDVV"] as const).map((chainId) => {
      const contracts = config.awaken.chains[chainId].contracts;
      const network: AwakenNetworkConfig = {
        chainId,
        rpcUrl: resolveAelfNodeRpcUrl(endpoints.node, chainId) ?? disabledEndpoint,
        apiBaseUrl,
        tokenContract: contracts?.token ?? "UNCONFIGURED_TOKEN_CONTRACT",
        swapHookContract: contracts?.swapHook ?? "UNCONFIGURED_SWAP_HOOK_CONTRACT",
        router: {},
        factory: {}
      };
      return [chainId, network] as const;
    })
  ) as Record<"AELF" | "tDVV", AwakenNetworkConfig>;
  return new AwakenAdapter({
    networks,
    ...(sdk === undefined ? {} : { sdk }),
    viewInvoker: chainReader.createAwakenViewInvoker(),
    timeoutMs: config.awaken.timeoutMs,
    circuitFailureThreshold: config.awaken.circuitFailureThreshold,
    circuitOpenMs: config.awaken.circuitOpenMs
  });
}

function createTomorrowDaoAdapter(
  config: DomainProviderConfig,
  sdk?: TomorrowDaoReadSdk
): TomorrowDaoAdapter {
  return new TomorrowDaoAdapter({
    apiBaseUrl: config.tomorrowDao.apiBaseUrl ?? "http://provider-disabled.invalid/",
    ...(sdk === undefined ? {} : { sdk }),
    timeoutMs: config.tomorrowDao.timeoutMs,
    circuitFailureThreshold: config.tomorrowDao.circuitFailureThreshold,
    circuitOpenMs: config.tomorrowDao.circuitOpenMs
  });
}

function createEforestAdapter(
  config: DomainProviderConfig,
  sdk: EforestReadSdk,
  nftSeedQuoteEnabled: boolean
): EforestAdapter {
  return new EforestAdapter({
    apiBaseUrl: config.eforest.apiBaseUrl ?? "http://provider-disabled.invalid/",
    sdk,
    nftSeedQuoteEnabled,
    ...(config.eforest.token === undefined
      ? {}
      : { tokenLifecycle: config.eforest.token }),
    timeoutMs: config.eforest.timeoutMs,
    circuitFailureThreshold: config.eforest.circuitFailureThreshold,
    circuitOpenMs: config.eforest.circuitOpenMs
  });
}

function createNftWriteReader(adapter: EforestAdapter): NftWriteReader {
  return {
    getItem: async (input) => await adapter.getItem(input),
    getMarketDetail: async (input) => requireNftMarketExecutionDetail(await adapter.getMarketDetail(input)),
    getPriceQuote: async (input) => requireNftPriceExecutionQuote(await adapter.getPriceQuote(input)),
    getActiveListingAllowance: async (input) => await adapter.getActiveListingAllowance(input),
    getTotalOfferAmount: async (input) => await adapter.getTotalOfferAmount(input)
  };
}

function requireNftMarketExecutionDetail(
  value: Awaited<ReturnType<EforestAdapter["getMarketDetail"]>>
): NftMarketExecutionDetail {
  if (
    value.startTime === undefined ||
    value.nftDecimals === undefined ||
    value.paymentDecimals === undefined ||
    value.price === undefined ||
    value.status === undefined ||
    value.expiresAt === undefined
  ) {
    throw new Error("eForest listing is missing execution-bound price, status, decimals, or window");
  }
  return {
    ...value,
    startTime: value.startTime,
    nftDecimals: value.nftDecimals,
    paymentDecimals: value.paymentDecimals,
    price: value.price,
    status: value.status,
    expiresAt: value.expiresAt
  };
}

function requireNftPriceExecutionQuote(
  value: Awaited<ReturnType<EforestAdapter["getPriceQuote"]>>
): NftPriceExecutionQuote {
  if (
    value.startTime === undefined ||
    value.nftDecimals === undefined ||
    value.paymentDecimals === undefined
  ) {
    throw new Error("eForest quote is missing execution-bound decimals or start time");
  }
  return {
    ...value,
    startTime: value.startTime,
    nftDecimals: value.nftDecimals,
    paymentDecimals: value.paymentDecimals
  };
}

interface OperatorRuntimeReadinessInput {
  writeMode: GatewayWriteMode;
  workerMode: OperatorRuntimeReadiness["worker"]["mode"];
  providerWorkerClient: ProviderWorkerRpc | undefined;
  providerWorkerSupervisor: ProviderWorkerSupervisor | undefined;
  eoaRuntimeConfig: EoaRuntimeConfig;
  eoaProvider: PortkeyEoaProvider | undefined;
  eoaRequiresWorker: boolean;
  caEnabled: boolean;
  aelfNodeAdapter: AelfNodeAdapter;
  aelfscanAdapter: AelfScanAdapter;
  identityService: NyxIdentityService;
  dispatchReconcilerWorker: DispatchReconcilerWorker;
  domainProviderConfig: DomainProviderConfig;
  eforestAdapter: EforestAdapter;
}

async function readOperatorRuntimeReadiness(
  input: OperatorRuntimeReadinessInput
): Promise<OperatorRuntimeReadiness> {
  const workerEnabled = input.workerMode !== "disabled";
  const workerConfigured = input.providerWorkerClient !== undefined;
  const workerHealthy =
    workerConfigured &&
    input.providerWorkerSupervisor?.snapshot().healthy === true;
  const workerStatus = workerEnabled
    ? workerHealthy
      ? "ready"
      : "degraded"
    : "disabled";
  const eoaEnabled = input.eoaRuntimeConfig.providerMode === "real";
  const eoaConfigured = input.eoaProvider !== undefined;
  const eoaReady =
    eoaConfigured && (!input.eoaRequiresWorker || workerHealthy);
  const caConfigured = workerConfigured;
  const dispatchEnabled = input.writeMode === "enabled";
  const dispatchConfigured =
    workerConfigured && input.dispatchReconcilerWorker.enabled;
  const [nodes, aelfscan] = await Promise.all([
    readNodeReadiness(input.aelfNodeAdapter),
    readAelfScanReadiness(input.aelfscanAdapter)
  ]);

  return {
    writeMode: {
      mode: input.writeMode,
      status: input.writeMode === "enabled" ? "ready" : "disabled"
    },
    worker: {
      mode: input.workerMode,
      enabled: workerEnabled,
      configured: workerConfigured,
      healthy: workerHealthy,
      status: workerStatus
    },
    eoa: {
      enabled: eoaEnabled,
      configured: eoaConfigured,
      providerMode: input.eoaRuntimeConfig.providerMode,
      status: eoaEnabled ? (eoaReady ? "ready" : "degraded") : "disabled"
    },
    ca: {
      enabled: input.caEnabled,
      configured: caConfigured,
      status: input.caEnabled
        ? caConfigured && workerHealthy
          ? "ready"
          : "degraded"
        : "disabled"
    },
    nodes,
    aelfscan,
    identity: input.identityService.getReadiness(),
    dispatch: {
      enabled: dispatchEnabled,
      configured: dispatchConfigured,
      reconcilerEnabled: input.dispatchReconcilerWorker.enabled,
      unknownCount: 0,
      status: dispatchEnabled
        ? dispatchConfigured && workerHealthy
          ? "ready"
          : "degraded"
        : "disabled"
    },
    token: input.eforestAdapter.getTokenReadinessAttestation(),
    domainProviders: readDomainProviderReadiness(
      input.domainProviderConfig,
      input.writeMode,
      workerHealthy
    )
  };
}

function readDomainProviderReadiness(
  config: DomainProviderConfig,
  writeMode: GatewayWriteMode,
  workerHealthy: boolean
): NonNullable<OperatorRuntimeReadiness["domainProviders"]> {
  return {
    awaken: domainProviderReadiness(
      config.awaken.enabled,
      config.awaken.apiBaseUrl !== undefined,
      Object.values(config.awaken.chains).some(
        (chain) => chain.writeEnabled && chain.contracts !== undefined
      ),
      writeMode,
      workerHealthy
    ),
    tomorrowDao: domainProviderReadiness(
      config.tomorrowDao.enabled,
      config.tomorrowDao.apiBaseUrl !== undefined,
      config.tomorrowDao.authBaseUrl !== undefined &&
        Object.values(config.tomorrowDao.chains).some(
          (chain) => chain.writeEnabled && chain.contracts !== undefined
        ),
      writeMode,
      workerHealthy
    ),
    eforest: domainProviderReadiness(
      config.eforest.enabled,
      config.eforest.apiBaseUrl !== undefined,
      config.eforest.cmsBaseUrl !== undefined &&
        Object.values(config.eforest.chains).some(
          (chain) => chain.writeEnabled && chain.contracts !== undefined
        ),
      writeMode,
      workerHealthy
    )
  };
}

function domainProviderReadiness(
  enabled: boolean,
  readConfigured: boolean,
  prepareConfigured: boolean,
  writeMode: GatewayWriteMode,
  workerHealthy: boolean
): NonNullable<OperatorRuntimeReadiness["domainProviders"]>["awaken"] {
  const prepareEnabled = enabled && prepareConfigured;
  const sendEnabled = prepareEnabled && writeMode === "enabled";
  return {
    enabled,
    read: {
      configured: readConfigured,
      status: enabled ? (readConfigured ? "ready" : "degraded") : "disabled"
    },
    prepare: {
      configured: prepareConfigured,
      status: prepareEnabled ? "ready" : "disabled"
    },
    send: {
      configured: sendEnabled && workerHealthy,
      status: sendEnabled ? (workerHealthy ? "ready" : "degraded") : "disabled"
    }
  };
}

async function readNodeReadiness(
  adapter: AelfNodeAdapter
): Promise<OperatorRuntimeReadiness["nodes"]> {
  if (adapter.checkReadiness === undefined) {
    return injectedNodeReadiness("ready");
  }

  try {
    return toOperatorNodeReadiness(await adapter.checkReadiness());
  } catch {
    return injectedNodeReadiness("degraded");
  }
}

function toOperatorNodeReadiness(
  readiness: AelfNodeReadiness
): OperatorRuntimeReadiness["nodes"] {
  return {
    mode: readiness.mode,
    status:
      readiness.chains.AELF.status === "ready" && readiness.chains.tDVV.status === "ready"
        ? "ready"
        : "degraded",
    chains: {
      AELF: { ...readiness.chains.AELF },
      tDVV: { ...readiness.chains.tDVV }
    }
  };
}

function injectedNodeReadiness(
  status: "ready" | "degraded"
): OperatorRuntimeReadiness["nodes"] {
  return {
    mode: "injected",
    status,
    chains: {
      AELF: { configured: true, status },
      tDVV: { configured: true, status }
    }
  };
}

interface ReadinessCapableAelfScanAdapter {
  getReadiness(): {
    configured: boolean;
    status: "ready" | "degraded";
    runtime: {
      mode: OperatorRuntimeReadiness["aelfscan"]["runtimeMode"];
    };
  };
}

async function readAelfScanReadiness(
  adapter: AelfScanAdapter
): Promise<OperatorRuntimeReadiness["aelfscan"]> {
  if (!isReadinessCapableAelfScanAdapter(adapter)) {
    return {
      enabled: true,
      configured: true,
      status: "ready",
      runtimeMode: "injected"
    };
  }

  try {
    const readiness = adapter.getReadiness();
    return {
      enabled: true,
      configured: readiness.configured,
      status: readiness.status,
      runtimeMode: readiness.runtime.mode
    };
  } catch {
    return {
      enabled: true,
      configured: true,
      status: "degraded",
      runtimeMode: "injected"
    };
  }
}

function isReadinessCapableAelfScanAdapter(
  value: AelfScanAdapter
): value is AelfScanAdapter & ReadinessCapableAelfScanAdapter {
  return typeof (value as { getReadiness?: unknown }).getReadiness === "function";
}

export function buildLoggerOptions(config: GatewayConfig): FastifyServerOptions["logger"] {
  if (config.nodeEnv === "test") {
    return false;
  }

  return {
    level: config.logLevel,
    redact: {
      censor: "[REDACTED]",
      paths: [...pinoRedactionPaths]
    }
  };
}

function requireRuntimeConfig(runtimeConfig: { gateway: GatewayConfig; policy: GatewayPolicyConfig } | undefined): {
  gateway: GatewayConfig;
  policy: GatewayPolicyConfig;
} {
  if (runtimeConfig === undefined) {
    throw new Error("Runtime configuration is required");
  }

  return runtimeConfig;
}

async function resolveRepositoryBundle(
  config: GatewayConfig,
  options: BuildAppOptions
): Promise<{ bundle: RepositoryBundle; closeWithApp: boolean }> {
  if (options.repositoryBundle !== undefined) {
    return { bundle: options.repositoryBundle, closeWithApp: false };
  }

  if (options.database !== undefined) {
    return { bundle: createSqliteRepositoryBundle(options.database), closeWithApp: false };
  }

  const bundle =
    config.nodeEnv === "test"
      ? await bootstrapRepositoryBundle({ sqlite: { filename: ":memory:" } })
      : await bootstrapRepositoryBundle();
  return { bundle, closeWithApp: true };
}

function requireRepositoryBundle(repositoryBundle: { bundle: RepositoryBundle; closeWithApp: boolean } | undefined): {
  bundle: RepositoryBundle;
  closeWithApp: boolean;
} {
  if (repositoryBundle === undefined) {
    throw new Error("Repository bundle is required when repository options are not fully provided");
  }

  return repositoryBundle;
}

function readStorageDiagnostics(
  policy: GatewayPolicyConfig,
  repositoryBundle: { bundle: RepositoryBundle; closeWithApp: boolean } | undefined
): StorageBackendDiagnostics {
  if (repositoryBundle !== undefined) {
    return repositoryBundle.bundle.diagnostics;
  }

  if (policy.storageBackend === "postgres") {
    return {
      backend: "postgres",
      postgres: {
        configured: false,
        connection: "host",
        sslMode: "disable",
        maxPoolSize: 1,
        statementTimeoutMs: 1
      }
    };
  }

  return {
    backend: "sqlite",
    sqlite: {
      readonly: false,
      busyTimeoutMs: 0
    }
  };
}

function resolveTxPollerConfig(options: BuildAppOptions): TxPollerConfig {
  if (options.txPollerConfig !== undefined) {
    return options.txPollerConfig;
  }

  if (options.runtimeConfig !== undefined || options.config === undefined) {
    return loadTxPollerConfig(process.env);
  }

  return defaultTxPollerConfig;
}

function buildConfiguredEoaProvider(
  eoaRuntimeConfig: EoaRuntimeConfig,
  options: BuildAppOptions,
  providerWorkerClient: ProviderWorkerRpc | undefined,
  runtimeComposition: boolean
): PortkeyEoaProvider | undefined {
  if (eoaRuntimeConfig.providerMode !== "real") {
    return undefined;
  }

  const worker = providerWorkerClient ?? options.portkeyEoaRuntimeProviderOptions?.worker;
  if (runtimeComposition && worker === undefined) {
    return undefined;
  }
  return new PortkeyEoaRuntimeProvider(eoaRuntimeConfig, {
    ...options.portkeyEoaRuntimeProviderOptions,
    ...(worker === undefined ? {} : { worker })
  });
}

function buildProviderWorkerClient(
  runtimeConfig: RuntimeConfig | undefined,
  options: BuildAppOptions
): ProviderWorkerClient | undefined {
  const workerConfig = runtimeConfig?.providerWorker;
  if (workerConfig === undefined || workerConfig.mode === "disabled") {
    return undefined;
  }

  const transport =
    options.providerWorkerTransport ??
    new UnixSocketProviderWorkerTransport({
      socketPath: workerConfig.socketPath,
      requestTimeoutMs: workerConfig.requestTimeoutMs
    });
  return new ProviderWorkerClient(transport);
}

function buildProviderWorkerSupervisor(
  runtimeConfig: RuntimeConfig | undefined,
  providerWorkerClient: ProviderWorkerRpc | undefined
): ProviderWorkerSupervisor | undefined {
  const workerConfig = runtimeConfig?.providerWorker;
  if (
    workerConfig === undefined ||
    workerConfig.mode === "disabled" ||
    providerWorkerClient === undefined
  ) {
    return undefined;
  }
  return new ProviderWorkerSupervisor(workerConfig, providerWorkerClient);
}

function buildTransferOptions(
  options: BuildAppOptions,
  eoaProvider: PortkeyEoaProvider | undefined,
  advancedApprovalPolicy: AdvancedApprovalPolicy,
  spendHistoryService: SpendHistoryService,
  unitOfWork: GatewayUnitOfWork,
  dispatchService: DispatchService,
  domainIntentService: DomainIntentService
): TransferServiceOptions {
  const transferOptions: TransferServiceOptions = {
    advancedApprovalPolicy,
    spendHistoryService,
    unitOfWork,
    dispatchService,
    domainIntentService
  };
  const feeEstimator =
    options.transferFeeEstimator ?? (isTransferFeeEstimator(eoaProvider) ? eoaProvider : undefined);

  if (feeEstimator !== undefined) {
    transferOptions.feeEstimator = feeEstimator;
  }
  if (options.transferNow !== undefined) {
    transferOptions.now = options.transferNow;
  }
  if (options.approvalBaseUrl !== undefined) {
    transferOptions.approvalBaseUrl = options.approvalBaseUrl;
  }

  return transferOptions;
}

function buildContractWriteOptions(
  options: BuildAppOptions,
  advancedApprovalPolicy: AdvancedApprovalPolicy,
  spendHistoryService: SpendHistoryService,
  unitOfWork: GatewayUnitOfWork,
  dispatchService: DispatchService,
  domainIntentService: DomainIntentService
): ContractWriteServiceOptions {
  const contractWriteOptions: ContractWriteServiceOptions = {
    advancedApprovalPolicy,
    spendHistoryService,
    unitOfWork,
    dispatchService,
    domainIntentService
  };

  if (options.transferNow !== undefined) {
    contractWriteOptions.now = options.transferNow;
  }
  if (options.approvalBaseUrl !== undefined) {
    contractWriteOptions.approvalBaseUrl = options.approvalBaseUrl;
  }

  return contractWriteOptions;
}

function buildCaOperationOptions(
  options: BuildAppOptions,
  unitOfWork: GatewayUnitOfWork,
  dispatchService: DispatchService,
  domainIntentService: DomainIntentService
): CaOperationServiceOptions {
  const caOperationOptions: CaOperationServiceOptions = {
    unitOfWork,
    dispatchService,
    domainIntentService
  };

  if (options.caOperationNow !== undefined) {
    caOperationOptions.now = options.caOperationNow;
  }
  if (options.approvalBaseUrl !== undefined) {
    caOperationOptions.approvalBaseUrl = options.approvalBaseUrl;
  }

  return caOperationOptions;
}

function isTransferFeeEstimator(value: unknown): value is TransferFeeEstimator {
  return isRecord(value) && typeof value.estimateTransferFee === "function";
}

function isPortfolioProvider(value: unknown): value is PortfolioProvider {
  return isRecord(value) && typeof value.getPortfolio === "function";
}

function isContractViewProvider(value: unknown): value is ContractViewProvider {
  return isRecord(value) && typeof value.viewContract === "function";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function buildApprovalOptions(
  options: BuildAppOptions,
  unitOfWork: GatewayUnitOfWork,
  externalApprovalDeliveryRepository: ExternalApprovalDeliveryRepository
): ApprovalServiceOptions {
  const approvalOptions: ApprovalServiceOptions = {
    unitOfWork,
    externalApprovalDeliveryRepository
  };

  if (options.transferNow !== undefined) {
    approvalOptions.now = options.transferNow;
  }
  if (options.approvalBaseUrl !== undefined) {
    approvalOptions.approvalBaseUrl = options.approvalBaseUrl;
  }

  return approvalOptions;
}

interface ConfiguredApprovalRuntime {
  provider: ApprovalProvider;
  deliveryService?: ApprovalDeliveryService;
  worker?: ApprovalDeliveryWorker;
  readReadiness: () => Promise<ApprovalProviderRuntimeReadiness>;
}

interface CreateConfiguredApprovalRuntimeInput {
  config: ApprovalProviderConfig;
  repository: ExternalApprovalDeliveryRepository;
  unitOfWork: GatewayUnitOfWork;
  session?: NyxApprovalSession;
  workerFactory?: (options: CreateApprovalDeliveryWorkerOptions) => ApprovalDeliveryWorker;
  now: () => number;
  metrics: ApprovalRuntimeMetrics;
  auditService: AuditService;
  projectorOperations: readonly string[];
  traceIdFactory: () => string;
  onError?: () => void;
}

function createConfiguredApprovalRuntime(
  input: CreateConfiguredApprovalRuntimeInput
): ConfiguredApprovalRuntime {
  if (input.config.provider === "LOCAL") {
    return {
      provider: localRuntimeApprovalProvider,
      readReadiness: async () => localApprovalRuntimeReadiness
    };
  }

  const session = input.session ?? createNyxApprovalSession({
    profileDir: input.config.profileDir,
    requirePush: input.config.requirePush,
    ...(input.config.baseUrl === undefined ? {} : { baseUrlOverride: input.config.baseUrl }),
    clientFactory: (baseUrl) => instrumentNyxApprovalClient(
      new HttpNyxApprovalClient({
        baseUrl,
        timeoutMs: input.config.timeoutMs
      }),
      input.metrics
    )
  });
  const health: ApprovalRuntimeHealthState = {
    sessionStatus: "unknown",
    ownerMatch: "unknown",
    pushStatus: "unknown",
    deviceRegistered: false,
    workerStatus: "degraded",
    pollerStatus: "degraded"
  };
  const trackedSession = trackNyxApprovalSession(
    session,
    health,
    input.config.requirePush,
    input.metrics
  );
  const leaseOwner = `gateway-approval-${randomUUID()}`;
  const coreDeliveryService = new ApprovalDeliveryService({
    repository: input.repository,
    unitOfWork: input.unitOfWork,
    session: trackedSession,
    leaseOwner,
    config: {
      baseRetryDelayMs: input.config.pollIntervalMs,
      maxRetryDelayMs: Math.max(input.config.pollIntervalMs, input.config.circuitOpenMs),
      recoveryPages: Math.min(input.config.recoveryPageLimit, 10),
      recoveryPageSize: input.config.pollBatchSize,
      providerTimeoutMs: input.config.timeoutMs,
      circuitFailureThreshold: input.config.circuitFailureThreshold,
      circuitOpenDurationMs: input.config.circuitOpenMs,
      sendRefreshLeaseMs: input.config.timeoutMs + 1_000,
      expiryGraceMs: input.config.expiryGraceMs ?? 120_000
    }
  });
  const deliveryService = observeApprovalDeliveryService(coreDeliveryService, input);
  const workerFactory = input.workerFactory ?? createApprovalDeliveryWorker;
  const rawWorker = workerFactory({
    repository: input.repository,
    service: deliveryService,
    leaseOwner,
    config: {
      enabled: false,
      intervalMs: input.config.pollIntervalMs,
      batchSize: input.config.pollBatchSize,
      concurrency: Math.min(4, input.config.pollBatchSize),
      leaseDurationMs: Math.max(1_000, input.config.timeoutMs * 2)
    },
    onError: () => markApprovalWorkerFailure(health, input.onError)
  });
  const worker = createManagedApprovalWorker(
    rawWorker,
    health,
    input.config.pollIntervalMs,
    input.now,
    input.metrics,
    input.workerFactory !== undefined,
    input.onError
  );
  const provider = createNyxRuntimeApprovalProvider(trackedSession, health, input.config.requirePush);
  return {
    provider,
    deliveryService,
    worker,
    readReadiness: async () => await readNyxRuntimeReadiness(input, health)
  };
}

interface ApprovalRuntimeHealthState {
  sessionStatus: "ready" | "degraded" | "unknown";
  ownerMatch: "verified" | "mismatch" | "unknown";
  pushStatus: "ready" | "degraded" | "unknown";
  deviceRegistered: boolean;
  workerStatus: "ready" | "degraded";
  pollerStatus: "ready" | "degraded";
  lastSuccessAt?: number;
}

function trackNyxApprovalSession(
  session: NyxApprovalSession,
  health: ApprovalRuntimeHealthState,
  requirePush: boolean,
  metrics: ApprovalRuntimeMetrics
): NyxApprovalSession {
  const trackOwner = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      const result = await operation();
      health.sessionStatus = "ready";
      health.ownerMatch = "verified";
      return result;
    } catch (error) {
      markApprovalSessionFailure(health, error, requirePush);
      metrics.recordProviderError(error);
      throw error;
    }
  };
  return {
    load: async (owner) => await trackOwner(async () => await session.load(owner)),
    refresh: async (owner) => await trackOwner(async () => await session.refresh(owner)),
    proveOwner: async (owner) => await trackOwner(async () => await session.proveOwner(owner)),
    async readReadiness(owner) {
      const result = await trackOwner(async () => await session.readReadiness(owner));
      health.pushStatus = result.status;
      health.deviceRegistered = result.push.registered;
      return result;
    },
    async createApproval(owner, createInput) {
      const result = await trackOwner(async () => await session.createApproval(owner, createInput));
      if (requirePush) {
        health.pushStatus = "ready";
        health.deviceRegistered = true;
      }
      return result;
    },
    listApprovalRequests: async (owner, listInput) =>
      await trackOwner(async () => await session.listApprovalRequests(owner, listInput)),
    getApprovalStatus: async (owner, requestId) =>
      await trackOwner(async () => await session.getApprovalStatus(owner, requestId))
  };
}

function instrumentNyxApprovalClient(
  client: NyxApprovalClient,
  metrics: ApprovalRuntimeMetrics
): NyxApprovalClient {
  return {
    getCurrentUser: async (accessToken) => await client.getCurrentUser(accessToken),
    async refreshTokens(refreshToken) {
      try {
        const result = await client.refreshTokens(refreshToken);
        metrics.recordSessionRefresh("success");
        return result;
      } catch (error) {
        metrics.recordSessionRefresh("failure");
        throw error;
      }
    },
    getNotificationSettings: async (accessToken) => await client.getNotificationSettings(accessToken),
    createApproval: async (accessToken, createInput) => await client.createApproval(accessToken, createInput),
    listApprovalRequests: async (accessToken, listInput) =>
      await client.listApprovalRequests(accessToken, listInput),
    getApprovalStatus: async (accessToken, requestId) =>
      await client.getApprovalStatus(accessToken, requestId)
  };
}

function createNyxRuntimeApprovalProvider(
  session: NyxApprovalSession,
  health: ApprovalRuntimeHealthState,
  requirePush: boolean
): ApprovalProvider {
  return {
    kind: "NYXID",
    async prepareDelivery(context) {
      const readiness = await session.readReadiness(context.ownerNyxUserId);
      if (readiness.status !== "ready") {
        throw new ApprovalProviderError(requirePush ? "APPROVAL_PUSH_NOT_READY" : "APPROVAL_PROVIDER_UNAVAILABLE");
      }
      return createApprovalDeliveryProjection(context);
    },
    async refreshDecision() {
      return { status: "PENDING", channel: "unknown" };
    },
    async readReadiness() {
      const reasons = health.sessionStatus === "ready" && health.pushStatus === "ready"
        ? []
        : ["APPROVAL_SESSION_REQUIRED" as const];
      return {
        kind: "NYXID",
        status: reasons.length === 0 ? "ready" : "degraded",
        reasons
      };
    }
  };
}

function createManagedApprovalWorker(
  rawWorker: ApprovalDeliveryWorker,
  health: ApprovalRuntimeHealthState,
  intervalMs: number,
  now: () => number,
  metrics: ApprovalRuntimeMetrics,
  recordInjectedWorkerOutcomes: boolean,
  onError: (() => void) | undefined
): ApprovalDeliveryWorker {
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  let started = false;
  const execute = async () => {
    try {
      const outcomes = await rawWorker.runOnce();
      health.workerStatus = "ready";
      health.pollerStatus = "ready";
      health.lastSuccessAt = now();
      for (const outcome of outcomes) {
        if (recordInjectedWorkerOutcomes || outcome.outcome === "CONTENDED" || outcome.outcome === "SKIPPED") {
          recordApprovalRuntimeOutcome(metrics, outcome.outcome, 0);
        }
      }
      return outcomes;
    } catch (error) {
      markApprovalWorkerFailure(health, onError);
      throw error;
    }
  };
  return {
    enabled: true,
    async runOnce() {
      if (stopped) return [];
      if (!started) {
        started = true;
        timer = setInterval(() => {
          void execute().catch(() => undefined);
        }, intervalMs);
        timer.unref();
      }
      return await execute();
    },
    async stop() {
      if (stopped) return;
      stopped = true;
      if (timer !== undefined) clearInterval(timer);
      health.workerStatus = "degraded";
      health.pollerStatus = "degraded";
      await rawWorker.stop();
    }
  };
}

function observeApprovalDeliveryService(
  service: ApprovalDeliveryService,
  input: CreateConfiguredApprovalRuntimeInput
): ApprovalDeliveryService {
  const observe = async (
    kind: "delivery" | "decision",
    delivery: ExternalApprovalDelivery,
    operation: () => Promise<ApprovalCoordinatorOutcome>
  ): Promise<ApprovalCoordinatorOutcome> => {
    const outcome = await operation();
    try {
      const persisted = await readPersistedApprovalDelivery(input.repository, delivery);
      const propagationMs = Math.max(0, input.now() - Date.parse(persisted.updatedAt));
      if (kind === "delivery") {
        input.metrics.recordDeliveryOutcome(outcome.outcome);
      } else {
        input.metrics.recordDecisionOutcome(outcome.outcome, propagationMs);
      }
      if (outcome.errorCode !== undefined) {
        input.metrics.recordProviderError({ code: outcome.errorCode });
      }
      await recordApprovalRuntimeAudit(input.auditService, {
        traceId: input.traceIdFactory(),
        provider: "NYXID",
        localCorrelation: persisted.id,
        externalCorrelation: persisted.nyxRequestId,
        correlationClass: "TX_INTENT",
        decisionChannel: toApprovalAuditChannel(persisted.externalDecisionChannel),
        decisionStatus: toApprovalAuditStatus(persisted.externalDecision, outcome.outcome),
        eventTime: persisted.externalDecidedAt ?? persisted.lastCheckedAt ?? persisted.updatedAt
      });
    } catch (error) {
      input.onError?.();
      throw error;
    }
    return outcome;
  };
  return {
    processClaimedDelivery: async (delivery) =>
      await observe("delivery", delivery, async () => await service.processClaimedDelivery(delivery)),
    processClaimedDecision: async (delivery) =>
      await observe("decision", delivery, async () => await service.processClaimedDecision(delivery)),
    refreshDecisionForSend: async (delivery) =>
      await observe("decision", delivery, async () => await service.refreshDecisionForSend(delivery)),
    dispose: () => service.dispose()
  } as ApprovalDeliveryService;
}

async function readPersistedApprovalDelivery(
  repository: ExternalApprovalDeliveryRepository,
  delivery: ExternalApprovalDelivery
): Promise<ExternalApprovalDelivery> {
  const byDelivery = await repository.getByOwner(delivery.ownerNyxUserId, delivery.id);
  if (byDelivery !== undefined) return byDelivery;
  const byApproval = await repository.getByApproval(delivery.ownerNyxUserId, delivery.approvalId);
  if (byApproval !== undefined) return byApproval;
  throw new Error("Persisted approval delivery evidence is unavailable");
}

function recordApprovalRuntimeOutcome(
  metrics: ApprovalRuntimeMetrics,
  outcome: ApprovalRuntimeOutcome,
  propagationMs: number
): void {
  if (["PENDING", "APPROVED", "REJECTED", "EXPIRED"].includes(outcome)) {
    metrics.recordDecisionOutcome(outcome, propagationMs);
    return;
  }
  metrics.recordDeliveryOutcome(outcome);
}

function toApprovalAuditStatus(
  persistedDecision: ExternalApprovalDelivery["externalDecision"],
  outcome: ApprovalRuntimeOutcome
): ExternalApprovalDelivery["externalDecision"] | "FAILED" {
  if (persistedDecision !== "PENDING") return persistedDecision;
  return ["DELIVERED", "RECOVERED", "PENDING", "CONTENDED", "SKIPPED"].includes(outcome)
    ? "PENDING"
    : "FAILED";
}

function toApprovalAuditChannel(channel: string): "mobile_push" | "web_console" | "unknown" {
  if (channel === "mobile") return "mobile_push";
  if (channel === "web") return "web_console";
  return "unknown";
}

function hasExactProjectorCoverage(projectorOperations: readonly string[]): boolean {
  const governed = [...governedApprovalOperations].sort();
  const actual = [...new Set(projectorOperations)].sort();
  return actual.length === projectorOperations.length &&
    actual.length === governed.length &&
    actual.every((operation, index) => operation === governed[index]);
}

async function readNyxRuntimeReadiness(
  input: CreateConfiguredApprovalRuntimeInput,
  health: ApprovalRuntimeHealthState
): Promise<ApprovalProviderRuntimeReadiness> {
  let queued = 0;
  let retry = 0;
  let ambiguous = 0;
  let queueStatus: "ready" | "unavailable" = "ready";
  try {
    const snapshot = await input.repository.getReadinessSnapshot();
    queued = snapshot.queued;
    retry = snapshot.retry;
    ambiguous = snapshot.ambiguous;
  } catch {
    queueStatus = "unavailable";
  }
  const lastSuccessAgeMs = health.lastSuccessAt === undefined
    ? undefined
    : Math.max(0, input.now() - health.lastSuccessAt);
  const pollerFreshness = lastSuccessAgeMs === undefined
    ? "unknown"
    : lastSuccessAgeMs <= input.config.pollIntervalMs ? "fresh" : "stale";
  const pollerStatus = health.pollerStatus === "ready" && pollerFreshness !== "stale"
    ? "ready"
    : "degraded";
  const projectorCoverageComplete = hasExactProjectorCoverage(input.projectorOperations);
  const remediationCodes: ApprovalProviderRuntimeReadiness["remediationCodes"] = [];
  if (health.sessionStatus !== "ready") remediationCodes.push("APPROVAL_SESSION_REQUIRED");
  if (health.ownerMatch === "mismatch") remediationCodes.push("APPROVAL_OWNER_MISMATCH");
  if (input.config.requirePush && health.pushStatus !== "ready") remediationCodes.push("APPROVAL_PUSH_NOT_READY");
  if (health.workerStatus !== "ready") remediationCodes.push("APPROVAL_WORKER_STOPPED");
  if (pollerStatus !== "ready" || pollerFreshness !== "fresh") remediationCodes.push("APPROVAL_POLLER_STALE");
  if (queueStatus === "unavailable") remediationCodes.push("APPROVAL_PROVIDER_UNAVAILABLE");
  if (ambiguous > 0) remediationCodes.push("APPROVAL_DELIVERY_AMBIGUOUS");
  if (!projectorCoverageComplete) remediationCodes.push("APPROVAL_PROJECTOR_COVERAGE_INCOMPLETE");
  const writeReady = remediationCodes.length === 0;
  const readiness: ApprovalProviderRuntimeReadiness = {
    provider: "NYXID",
    status: writeReady ? "ready" : "degraded",
    readOnlyReady: true,
    writeReady,
    session: { status: health.sessionStatus, ownerMatch: health.ownerMatch },
    push: {
      required: input.config.requirePush,
      status: input.config.requirePush ? health.pushStatus : "disabled",
      deviceRegistered: health.deviceRegistered
    },
    worker: { status: health.workerStatus },
    poller: { status: pollerStatus, freshness: pollerFreshness },
    queue: {
      status: queueStatus,
      queued,
      retry,
      ambiguous
    },
    remediationCodes
  };
  if (health.lastSuccessAt !== undefined) {
    readiness.lastSuccessAgeSeconds = Math.floor((lastSuccessAgeMs ?? 0) / 1_000);
  }
  return readiness;
}

function markApprovalSessionFailure(
  health: ApprovalRuntimeHealthState,
  error: unknown,
  requirePush: boolean
): void {
  health.sessionStatus = "degraded";
  if (error instanceof ApprovalProviderError && error.code === "APPROVAL_OWNER_MISMATCH") {
    health.ownerMatch = "mismatch";
  }
  if (requirePush && error instanceof ApprovalProviderError && error.code === "APPROVAL_PUSH_NOT_READY") {
    health.pushStatus = "degraded";
    health.deviceRegistered = false;
  }
}

function markApprovalWorkerFailure(
  health: ApprovalRuntimeHealthState,
  onError: (() => void) | undefined
): void {
  health.workerStatus = "degraded";
  health.pollerStatus = "degraded";
  onError?.();
}

const localApprovalRuntimeReadiness: ApprovalProviderRuntimeReadiness = {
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

const localRuntimeApprovalProvider: ApprovalProvider = {
  kind: "LOCAL",
  async prepareDelivery() {
    throw new Error("LOCAL approval does not create external delivery");
  },
  async refreshDecision() {
    return { status: "PENDING", channel: "unknown" };
  },
  async readReadiness() {
    return { kind: "LOCAL", status: "ready", reasons: [] };
  }
};

function resolveApprovalProviderConfig(
  options: BuildAppOptions,
  runtimeConfig: RuntimeConfig | undefined,
  gatewayConfig: GatewayConfig
): ApprovalProviderConfig {
  if (options.approvalProviderConfig !== undefined) {
    return options.approvalProviderConfig;
  }
  if (gatewayConfig.nodeEnv === "test" && process.env.GATEWAY_APPROVAL_PROVIDER === undefined) {
    return loadApprovalProviderConfig({ ...process.env, GATEWAY_APPROVAL_PROVIDER: "local" });
  }
  if (runtimeConfig !== undefined) {
    return runtimeConfig.approval;
  }
  return loadApprovalProviderConfig(process.env);
}
