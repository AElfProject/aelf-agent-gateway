import fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import { ContractViewAdapter, type ContractViewProvider } from "./adapters/contract-view-adapter.js";
import { ContractWriteAdapter, type ContractWriteProvider } from "./adapters/contract-write-adapter.js";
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
import { loadRuntimeConfig, type RuntimeConfig } from "./config/env.js";
import {
  assertNyxIdIdentityRuntimeAllowed,
  loadNyxIdIdentityConfig,
  type NyxIdIdentityConfig
} from "./config/identity.js";
import { loadGatewayPolicyConfig, pinoRedactionPaths, type GatewayPolicyConfig } from "./config/policy.js";
import { defaultTxPollerConfig, loadTxPollerConfig, type TxPollerConfig } from "./config/poller.js";
import { loadGatewayWriteMode, type GatewayWriteMode } from "./config/write-mode.js";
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
import { registerMetricsPlugin } from "./plugins/metrics.js";
import { registerOpenApiPlugin } from "./plugins/openapi.js";
import { registerTracePlugin } from "./plugins/trace.js";
import { registerWriteModePlugin } from "./plugins/write-mode.js";
import { registerAdminRoutes } from "./routes/admin.js";
import { registerApprovalRoutes } from "./routes/approvals.js";
import { registerBalanceRoutes } from "./routes/balances.js";
import { registerCaAuthRoutes } from "./routes/ca-auth.js";
import { registerCaOperationRoutes } from "./routes/ca-operations.js";
import { registerChainRoutes } from "./routes/chains.js";
import { registerContractViewRoutes } from "./routes/contract-view.js";
import { registerContractWriteRoutes } from "./routes/contract-write.js";
import { registerExplorerRoutes } from "./routes/explorer.js";
import { registerHealthRoutes } from "./routes/health.js";
import { registerPortfolioRoutes } from "./routes/portfolio.js";
import { registerTransactionRoutes } from "./routes/transactions.js";
import { registerTransferRoutes } from "./routes/transfers.js";
import { registerWalletRoutes } from "./routes/wallets.js";
import type { GatewayConfig } from "./schemas/common.js";
import {
  createRepositoryAuditService,
  createInMemoryAuditService,
  registerAuditHooks,
  registerAuditService,
  type AuditService
} from "./services/audit-service.js";
import { BalanceService } from "./services/balance-service.js";
import { CaAuthService, type CaAuthServiceOptions } from "./services/ca-auth-service.js";
import { createChainQueryService } from "./services/chain-query-service.js";
import { ContractViewService } from "./services/contract-view-service.js";
import { createExplorerService } from "./services/explorer-service.js";
import { PortfolioService } from "./services/portfolio-service.js";
import { ApprovalService } from "./services/approval-service.js";
import {
  DispatchService,
  type DispatchServiceDependencies,
  type DispatchServiceOptions
} from "./services/dispatch-service.js";
import { CaOperationService } from "./services/ca-operation-service.js";
import { ContractWriteService, type AelfContractWriteSender } from "./services/contract-write-service.js";
import { AdvancedApprovalPolicy } from "./domain/advanced-approval-policy.js";
import {
  TransferService,
  type AelfTransferSigner,
  type TransferFeeEstimator,
  type TransferServiceOptions
} from "./services/transfer-service.js";
import {
  OperatorReadinessService,
  type OperatorRuntimeReadiness
} from "./services/operator-readiness-service.js";
import { NyxIdentityService } from "./services/nyx-identity-service.js";
import { TxPollerService } from "./services/tx-poller-service.js";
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

export interface GatewayExtensionSeams {
  portkeyCaAdapter: PortkeyCaAdapter;
  contractViewAdapter: ContractViewAdapter;
  contractWriteAdapter: ContractWriteAdapter;
  providerWorkerClient: ProviderWorkerRpc | undefined;
  publicDtoCodec: ProductionClosurePublicMapper;
  dispatchReconcilerWorker?: DispatchReconcilerWorker;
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
  txDispatchRepository?: TxDispatchRepository;
  walletProvisionRepository?: WalletProvisionRepository;
  caAuthSessionRepository?: CaAuthSessionRepository;
  gatewayUnitOfWork?: GatewayUnitOfWork;
  auditEventRepository?: AuditEventRepository;
  portkeyEoaProvider?: PortkeyEoaProvider;
  portkeyCaProvider?: PortkeyCaProvider;
  /** Caller-owned injected read providers are never disposed by the app. */
  contractViewProvider?: ContractViewProvider;
  contractWriteProvider?: ContractWriteProvider;
  contractWriteSender?: AelfContractWriteSender;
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
  let repositoryBundle: { bundle: RepositoryBundle; closeWithApp: boolean } | undefined;
  let walletRepository: WalletProfileRepository;
  let txIntentRepository: TxIntentRepository;
  let approvalEventRepository: ApprovalEventRepository;
  let txDispatchRepository: TxDispatchRepository;
  let walletProvisionRepository: WalletProvisionRepository;
  let caAuthSessionRepository: CaAuthSessionRepository;
  let gatewayUnitOfWork: GatewayUnitOfWork;
  let auditEventRepository: AuditEventRepository | undefined;

  const needsRepositoryBundle =
    options.walletRepository === undefined ||
    options.txIntentRepository === undefined ||
    options.approvalEventRepository === undefined ||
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
  const portfolioProvider =
    options.portfolioProvider ??
    (isPortfolioProvider(eoaProvider) ? eoaProvider : createUnavailablePortfolioProvider());
  const aelfscanAdapter = options.aelfscanAdapter ?? createHttpAelfScanAdapterFromEnv();
  const aelfNodeAdapter = options.aelfNodeAdapter ?? createHttpAelfNodeAdapterFromEnv();
  const internallyOwnedReadProviders = collectInternallyOwnedReadProviders(options, {
    contractViewAdapter,
    portfolioProvider,
    aelfscanAdapter,
    aelfNodeAdapter
  });
  const portkeyCaAdapter = new PortkeyCaAdapter(policy, options.portkeyCaProvider);
  const extensionSeams: GatewayExtensionSeams = {
    portkeyCaAdapter,
    contractViewAdapter,
    contractWriteAdapter: new ContractWriteAdapter(policy, options.contractWriteProvider),
    providerWorkerClient,
    publicDtoCodec: new ProductionClosurePublicCodec()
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
  const balanceService = new BalanceService(walletRepository, eoaAdapter);
  const portfolioService = new PortfolioService(
    walletRepository,
    portfolioProvider
  );
  const contractViewService = new ContractViewService(policy, extensionSeams.contractViewAdapter);
  const advancedApprovalPolicy =
    options.advancedApprovalPolicy ?? new AdvancedApprovalPolicy(policy.advancedApprovalPolicy);
  const spendHistoryService = options.spendHistoryService ?? new SpendHistoryService(txIntentRepository);
  const dispatchService = new DispatchService(
    {
      unitOfWork: gatewayUnitOfWork,
      txIntentRepository,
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
      ...options.dispatchServiceOptions
    }
  );
  const transferOptions = buildTransferOptions(
    options,
    eoaProvider,
    advancedApprovalPolicy,
    spendHistoryService,
    gatewayUnitOfWork,
    dispatchService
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
    buildContractWriteOptions(options, advancedApprovalPolicy, spendHistoryService, gatewayUnitOfWork, dispatchService)
  );
  const caOperationService = new CaOperationService(
    policy,
    walletRepository,
    txIntentRepository,
    buildCaOperationOptions(options, gatewayUnitOfWork, dispatchService)
  );
  const approvalService = new ApprovalService(
    txIntentRepository,
    approvalEventRepository,
    buildApprovalOptions(options, gatewayUnitOfWork)
  );
  const auditService =
    options.auditService ??
    (auditEventRepository === undefined ? createInMemoryAuditService() : createRepositoryAuditService(auditEventRepository));
  const txPollerConfig = resolveTxPollerConfig(options);
  const txPollerServiceOptions = options.txPollerNow === undefined ? {} : { now: options.txPollerNow };
  const txPollerService =
    options.txPollerService ??
    new TxPollerService(txIntentRepository, aelfNodeAdapter, txPollerServiceOptions);
  const app = fastify({
    logger: options.logger ?? false,
    ajv: {
      customOptions: {
        removeAdditional: false,
        coerceTypes: false
      }
    }
  });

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
  const operatorReadinessService = new OperatorReadinessService({
    storageDiagnostics: readStorageDiagnostics(policy, repositoryBundle),
    auditService,
    approvalEventRepository,
    txDispatchRepository,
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
        dispatchReconcilerWorker
      })
  });
  app.addHook("onReady", async () => {
    await providerWorkerSupervisor?.start();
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
  await registerWriteModePlugin(app, writeMode);
  app.decorate("extensionSeams", extensionSeams);
  registerAuditService(app, auditService);
  registerAuditHooks(app);
  await registerHealthRoutes(app, config);
  await registerChainRoutes(app);
  await registerWalletRoutes(app, walletService, walletProvisionService);
  await registerCaAuthRoutes(app, caAuthService);
  await registerBalanceRoutes(app, balanceService);
  await registerPortfolioRoutes(app, portfolioService);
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
  return ownedCandidates.filter(isDisposableReadProvider);
}

function isDisposableReadProvider(value: unknown): value is DisposableReadProvider {
  return typeof (value as { dispose?: unknown } | undefined)?.dispose === "function";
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
}

async function readOperatorRuntimeReadiness(
  input: OperatorRuntimeReadinessInput
): Promise<OperatorRuntimeReadiness> {
  const workerEnabled = input.workerMode !== "disabled";
  const workerConfigured = input.providerWorkerClient !== undefined;
  const workerHealthy =
    workerConfigured &&
    (input.providerWorkerSupervisor?.snapshot().healthy ?? true);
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
  dispatchService: DispatchService
): TransferServiceOptions {
  const transferOptions: TransferServiceOptions = {
    advancedApprovalPolicy,
    spendHistoryService,
    unitOfWork,
    dispatchService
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
  dispatchService: DispatchService
): {
  now?: () => Date;
  approvalBaseUrl?: string;
  advancedApprovalPolicy?: AdvancedApprovalPolicy;
  spendHistoryService?: SpendHistoryService;
  unitOfWork: GatewayUnitOfWork;
  dispatchService: DispatchService;
} {
  const contractWriteOptions: {
    now?: () => Date;
    approvalBaseUrl?: string;
    advancedApprovalPolicy?: AdvancedApprovalPolicy;
    spendHistoryService?: SpendHistoryService;
    unitOfWork: GatewayUnitOfWork;
    dispatchService: DispatchService;
  } = {
    advancedApprovalPolicy,
    spendHistoryService,
    unitOfWork,
    dispatchService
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
  dispatchService: DispatchService
): {
  now?: () => Date;
  approvalBaseUrl?: string;
  unitOfWork: GatewayUnitOfWork;
  dispatchService: DispatchService;
} {
  const caOperationOptions: {
    now?: () => Date;
    approvalBaseUrl?: string;
    unitOfWork: GatewayUnitOfWork;
    dispatchService: DispatchService;
  } = { unitOfWork, dispatchService };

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
  unitOfWork: GatewayUnitOfWork
): { now?: () => Date; approvalBaseUrl?: string; unitOfWork: GatewayUnitOfWork } {
  const approvalOptions: { now?: () => Date; approvalBaseUrl?: string; unitOfWork: GatewayUnitOfWork } = {
    unitOfWork
  };

  if (options.transferNow !== undefined) {
    approvalOptions.now = options.transferNow;
  }
  if (options.approvalBaseUrl !== undefined) {
    approvalOptions.approvalBaseUrl = options.approvalBaseUrl;
  }

  return approvalOptions;
}
