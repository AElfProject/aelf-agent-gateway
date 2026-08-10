import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AelfNodeAdapter } from "../../src/adapters/aelf-node-adapter.js";
import type { PortkeyEoaProvider } from "../../src/adapters/portkey-eoa-adapter.js";
import {
  providerWorkerProtocolVersion,
  workerMethodValues,
  type PreparedDispatchResult,
  type ProviderWorkerRpc,
  type WorkerMethod
} from "../../src/adapters/provider-worker-contract.js";
import { loadDomainProviderConfig } from "../../src/config/domain-providers.js";
import type { RuntimeConfig } from "../../src/config/env.js";
import { resolveGatewayWriteDomain } from "../../src/config/write-mode.js";
import type { RepositoryBundle } from "../../src/db/client.js";
import { bootstrapRepositoryBundle } from "../../src/db/migrate.js";
import { computeTransferPayloadHash } from "../../src/domain/approval-state.js";
import { LiveCaseReadinessService } from "../../src/services/live-case-readiness-service.js";
import {
  LIVE_DOMAINS,
  createInitialLiveLedger,
  reserveNormalBudget,
  type RollbackSnapshot
} from "../../src/domain/live-acceptance.js";
import {
  createDefaultLiveCliComposition,
  createPrivateLedgerRepository,
  projectActiveDomainRuntimeConfig,
  runLiveAcceptance,
  type GatewayLiveCompositionDependencies,
  type LiveExecutionCase,
  type ReviewedLiveCasePlan
} from "../../scripts/live-acceptance.js";

const roots: string[] = [];
const owner = "operator-owner";
const walletId = "wallet-live-production";
const baseAddress = "LIVEPRODUCTIONBASE12345";
const fromAddress = `ELF_${baseAddress}_tDVV`;
const destination = "ELF_LIVEDESTINATION12345_tDVV";
const txId = "c".repeat(64);
const now = new Date("2030-01-01T00:00:00.000Z");

interface RestartDurableSnapshot {
  readonly intentCount: number;
  readonly dispatchCount: number;
  readonly transactionCount: number;
  readonly effectCount: number;
  readonly typedEffect: {
    readonly confirmationId: string;
    readonly valueRaw: string;
    readonly allowanceRaw: string;
    readonly feeRaw: string;
    readonly effectCount: number;
  };
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map(async (root) => rm(root, { recursive: true, force: true })));
});

describe("production live acceptance composition", () => {
  it("clears eForest token writes before opening the CORE domain", () => {
    const config = runtimeConfig();
    config.domainProviders.eforest.token!.chains.tDVV.writeEnabled = true;

    const projected = projectActiveDomainRuntimeConfig(config, "CORE", reviewedPlan());

    expect(Object.values(projected.domainProviders.eforest.token!.chains)
      .every(({ writeEnabled }) => !writeEnabled)).toBe(true);
    expect(resolveGatewayWriteDomain(projected.writeMode, projected.domainProviders)).toBe("CORE");
  });

  it("calls the closed readiness service through the production case-gate boundary", async () => {
    const root = await temporaryRoot();
    const bundle = await bootstrapRepositoryBundle({ sqlite: { filename: join(root, "readiness.sqlite") } });
    await seedWallet(bundle);
    let transferReads = 0;
    const unsupportedRead = async (): Promise<never> => {
      throw new Error("Unexpected readiness reader");
    };
    const liveCaseReadinessService = new LiveCaseReadinessService({
      core: {
        async readTransfer(context) {
          transferReads += 1;
          return alreadyConfirmedCoreFacts(context.evaluatedAt);
        },
        readHarmlessContract: unsupportedRead
      },
      awaken: { readSwap: unsupportedRead },
      dao: { readProposalCreate: unsupportedRead, readVote: unsupportedRead },
      nft: {
        readCollectionCreate: unsupportedRead,
        readItemCreate: unsupportedRead,
        readListing: unsupportedRead,
        readPurchase: unsupportedRead,
        readTransfer: unsupportedRead
      },
      token: {
        readQuote: unsupportedRead,
        readSeedPurchase: unsupportedRead,
        readCreate: unsupportedRead,
        readIssue: unsupportedRead
      }
    });
    const session = await createDefaultLiveCliComposition({
      ...productionDependencies(bundle, createDispatchWorker()),
      liveCaseReadinessService
    }).composeRuntime(reviewedPlan());

    try {
      await session.runtime.setDomain("CORE", true);
      await expect(session.runtime.readCaseGate("CORE-01")).resolves.toEqual({
        status: "BLOCKED_EXTERNAL",
        prerequisiteCode: "ALREADY_CONFIRMED"
      });
      expect(transferReads).toBe(1);
    } finally {
      await session.close();
    }
  });

  it("uses the imported buildApp with persistent repositories and proves typed duplicate effects", async () => {
    const root = await temporaryRoot();
    const databasePath = join(root, "gateway.sqlite");
    const ledgerPath = join(root, "private-ledger.json");
    const restartLedgerPath = join(root, "restart-ledger.json");
    const planPath = join(root, "reviewed-plan.json");
    const bundle = await bootstrapRepositoryBundle({ sqlite: { filename: databasePath } });
    await seedWallet(bundle);
    const worker = createDispatchWorker();
    const plan = reviewedPlan();
    await writeFile(planPath, JSON.stringify(plan), { mode: 0o600 });
    const dependencies = productionDependencies(bundle, worker);
    expect("buildGatewayApp" in dependencies).toBe(false);
    const composition = createDefaultLiveCliComposition(dependencies);
    const session = await composition.composeRuntime(plan);
    const ledgerRepository = createPrivateLedgerRepository({
      ledgerPath,
      repositoryRoot: process.cwd()
    });

    const approval = approvePreparedTransfer(bundle);
    let result;
    try {
      result = await runLiveAcceptance({
        request: executionRequest(plan.cases),
        runtime: session.runtime,
        repository: ledgerRepository
      });
      await approval;
    } finally {
      await session.close();
    }

    expect(result).toEqual({ mode: "COMPLETE", exitCode: 0, rollbackVerified: true });
    expect(worker.calls.filter((method) => method === "prepareDispatch")).toHaveLength(1);
    expect(worker.calls.filter((method) => method === "submitDispatch")).toHaveLength(1);
    const completed = await ledgerRepository.load();
    const completedCase = completed.cases.find(({ caseId }) => caseId === "CORE-01");
    expect(completedCase).toMatchObject({
      status: "PASS",
      dispatchState: "CONFIRMED",
      transactionReference: txId,
      confirmedEffects: {
        valueRaw: "800000",
        allowanceRaw: "0",
        feeRaw: "50000",
        effectCount: 1,
        duplicateOutcome: {
          outcome: "ZERO_ADDITIONAL_EFFECT",
          observedSendCount: 2,
          additionalTransactionCount: 0,
          additionalEffectCount: 0
        }
      }
    });

    const pending = createInitialLiveLedger({
      runId: plan.runId,
      revision: plan.revision,
      timestamp: now.toISOString(),
      normalCapRaw: plan.normalCapRaw,
      rollbackSnapshot: safeSnapshot()
    });
    const restartLedger = {
      ...pending,
      mode: "EXECUTING" as const,
      normalBudget: reserveNormalBudget(pending.normalBudget, {
        reservationId: "reservation-core-01",
        caseId: "CORE-01",
        operatorCaseCapRaw: "1000000",
        valueRaw: "800000",
        allowanceRaw: "0",
        feeRaw: "50000",
        symbol: "ELF",
        decimals: 8
      }),
      cases: pending.cases.map((entry) => entry.caseId === "CORE-01" ? {
        ...entry,
        dispatchState: "PENDING" as const,
        observationCode: "NOT_EXECUTED" as const,
        prepareId: completedCase?.prepareId
      } : entry)
    };
    const restartRepository = createPrivateLedgerRepository({
      ledgerPath: restartLedgerPath,
      repositoryRoot: process.cwd()
    });
    await restartRepository.create(restartLedger);

    const child = await runFreshProcess({ databasePath, ledgerPath: restartLedgerPath, planPath });
    expect(child.exitCode, child.stderr).toBe(0);
    const childReport = JSON.parse(child.stdout) as {
      readonly pid: number;
      readonly result: { readonly mode: string; readonly rollbackVerified: boolean };
      readonly gatewayWritePosts: { readonly prepare: number; readonly send: number };
      readonly workerNonHealthCalls: number;
      readonly durableBefore: RestartDurableSnapshot;
      readonly durableAfter: RestartDurableSnapshot;
      readonly persistedControl: {
        readonly mode: string;
        readonly stopReason: string;
        readonly activeDomain: string | null;
        readonly rollbackVerified: boolean;
      };
      readonly restartPolicy: string;
    };
    expect(childReport.pid).not.toBe(process.pid);
    expect(childReport.result).toMatchObject({ mode: "STOPPED", rollbackVerified: true });
    expect(childReport.gatewayWritePosts).toEqual({ prepare: 0, send: 0 });
    expect(childReport.workerNonHealthCalls).toBe(0);
    expect(childReport.durableBefore).toEqual({
      intentCount: 1,
      dispatchCount: 1,
      transactionCount: 1,
      effectCount: 1,
      typedEffect: {
        confirmationId: txId,
        valueRaw: "800000",
        allowanceRaw: "0",
        feeRaw: "50000",
        effectCount: 1
      }
    });
    expect(childReport.durableAfter).toEqual(childReport.durableBefore);
    expect(childReport.persistedControl).toEqual({
      mode: "STOPPED",
      stopReason: "UNKNOWN_DISPATCH",
      activeDomain: null,
      rollbackVerified: true
    });
    expect(childReport.restartPolicy).toBe("RECONCILE_ONLY");
    const recovered = await restartRepository.load();
    expect(recovered).toMatchObject(childReport.persistedControl);
    expect(recovered.cases.find(({ caseId }) => caseId === "CORE-01")).toMatchObject({
      status: "PASS",
      dispatchState: "CONFIRMED",
      transactionReference: txId,
      confirmedEffects: { valueRaw: "800000", allowanceRaw: "0", feeRaw: "50000", effectCount: 1 }
    });
  }, 20_000);

  it("fails closed through the real app for invalid runtime boundary calls", async () => {
    const root = await temporaryRoot();
    const bundle = await bootstrapRepositoryBundle({ sqlite: { filename: join(root, "boundary.sqlite") } });
    await seedWallet(bundle);
    const plan = reviewedPlan();
    const session = await createDefaultLiveCliComposition(
      productionDependencies(bundle, createDispatchWorker())
    ).composeRuntime(plan);

    try {
      await expect(session.runtime.readConfiguration()).resolves.toEqual({
        gatewayWriteMode: "disabled",
        enabledDomains: [],
        approvalProvider: "NYXID"
      });
      await expect(session.runtime.readTokenQuote("TOKEN-01")).resolves.toBeUndefined();
      await expect(session.runtime.readCaseGate("UNKNOWN-01")).resolves.toEqual({
        status: "BLOCKED_EXTERNAL",
        prerequisiteCode: "FIXTURE"
      });
      await expect(session.runtime.reconcile({ prepareId: "unknown-prepare", caseId: "UNKNOWN-01" })).resolves.toEqual({
        status: "UNKNOWN"
      });
      await expect(session.runtime.prepare(coreCase())).rejects.toThrow(/prepare route is unavailable/iu);
      await expect(session.runtime.requestLocalApproval({
        prepareId: "unknown-prepare",
        preview: coreCase(),
        intentOwner: owner
      })).resolves.toEqual({ approved: false, decisionOwner: owner, provider: "LOCAL" });
      await expect(session.runtime.sendPrepared({ prepareId: "unknown-prepare" })).rejects.toThrow(/send route is unavailable/iu);

      await session.runtime.setDomain("CORE", true);
      await expect(session.runtime.setDomain("DAO", true)).rejects.toThrow(/only one live domain/iu);
      await expect(session.runtime.readCaseGate("CORE-01")).resolves.toEqual({ status: "READY" });
      const mutableCase = plan.cases[0] as LiveExecutionCase & { prepareBody: Record<string, unknown> };
      const originalCase = structuredClone(coreCase());
      const expectCoreGate = async (
        patch: Partial<LiveExecutionCase>,
        prerequisiteCode: "ASSET" | "AUTHORITY" | "FIXTURE"
      ) => {
        Object.assign(mutableCase, structuredClone(originalCase), patch);
        await expect(session.runtime.readCaseGate("CORE-01")).resolves.toEqual({
          status: "BLOCKED_EXTERNAL",
          prerequisiteCode
        });
      };
      await expectCoreGate({ contract: "AElf.ContractNames.Other" }, "FIXTURE");
      await expectCoreGate({ prepareBody: { ...originalCase.prepareBody, chainId: "AELF" } }, "FIXTURE");
      await expectCoreGate({ prepareBody: { ...originalCase.prepareBody, symbol: "USDT" } }, "ASSET");
      await expectCoreGate({ prepareBody: { ...originalCase.prepareBody, fromWalletId: "" } }, "AUTHORITY");
      await expectCoreGate({ prepareBody: { ...originalCase.prepareBody, amount: "0.009" } }, "FIXTURE");
      Object.assign(mutableCase, structuredClone(originalCase));
      await session.runtime.setDomain("CORE", false);

      for (const [domain, caseId] of [
        ["AWAKEN", "AWAKEN-01"],
        ["DAO", "DAO-01"],
        ["NFT", "NFT-01"]
      ] as const) {
        Object.assign(mutableCase, structuredClone(originalCase), { domain, caseId });
        await session.runtime.setDomain(domain, true);
        await expect(session.runtime.readConfiguration()).resolves.toMatchObject({
          gatewayWriteMode: "enabled",
          enabledDomains: [domain]
        });
        await expect(session.runtime.readCaseGate(caseId)).resolves.toEqual({
          status: "BLOCKED_EXTERNAL",
          prerequisiteCode: "ENDPOINT"
        });
        await session.runtime.setDomain(domain, false);
      }
    } finally {
      await session.close();
    }
  });

  it("rejects unsafe production identity composition before opening repositories", async () => {
    const plan = reviewedPlan();
    let opened = 0;
    const dependencies = (config: RuntimeConfig): GatewayLiveCompositionDependencies => ({
      loadConfig: () => config,
      async openRepositoryBundle() {
        opened += 1;
        throw new Error("repository must not open");
      },
      createAelfNodeAdapter: () => confirmedAelfAdapter()
    });

    const noBearer = runtimeConfig();
    delete noBearer.gateway.gatewayBearerToken;
    await expect(createDefaultLiveCliComposition(dependencies(noBearer)).composeRuntime(plan)).rejects.toThrow(/bearer authentication/iu);

    const wrongOwner = runtimeConfig();
    wrongOwner.identity = { mode: "trusted_headers", adminSubjectIds: new Set(["different-owner"]) };
    await expect(createDefaultLiveCliComposition(dependencies(wrongOwner)).composeRuntime(plan)).rejects.toThrow(/readiness administrator/iu);

    const jwtIdentity = runtimeConfig();
    jwtIdentity.identity = {
      mode: "jwt",
      issuer: "https://issuer.example.test",
      audience: "gateway",
      jwksUrl: "https://issuer.example.test/jwks",
      requiredDelegationScope: "gateway:admin",
      adminSubjectIds: new Set([owner])
    };
    const previousIdentity = process.env.LIVE_ACCEPTANCE_NYXID_IDENTITY_TOKEN;
    const previousDelegation = process.env.LIVE_ACCEPTANCE_NYXID_DELEGATION_TOKEN;
    delete process.env.LIVE_ACCEPTANCE_NYXID_IDENTITY_TOKEN;
    delete process.env.LIVE_ACCEPTANCE_NYXID_DELEGATION_TOKEN;
    try {
      await expect(createDefaultLiveCliComposition(dependencies(jwtIdentity)).composeRuntime(plan)).rejects.toThrow(/identity credentials/iu);
    } finally {
      if (previousIdentity !== undefined) process.env.LIVE_ACCEPTANCE_NYXID_IDENTITY_TOKEN = previousIdentity;
      if (previousDelegation !== undefined) process.env.LIVE_ACCEPTANCE_NYXID_DELEGATION_TOKEN = previousDelegation;
    }
    expect(opened).toBe(0);
  });

  it("disposes opened production dependencies when real buildApp rejects configuration", async () => {
    const root = await temporaryRoot();
    const bundle = await bootstrapRepositoryBundle({ sqlite: { filename: join(root, "rejected.sqlite") } });
    const config = runtimeConfig();
    config.gateway.nodeEnv = "production";
    let disposed = 0;
    const adapter = confirmedAelfAdapter();
    adapter.dispose = async () => {
      disposed += 1;
    };

    await expect(createDefaultLiveCliComposition({
      loadConfig: () => config,
      openRepositoryBundle: async () => bundle,
      createAelfNodeAdapter: () => adapter,
      appOptions: { identityService: {} as never }
    }).composeRuntime(reviewedPlan())).rejects.toThrow(/identity configuration/iu);
    expect(disposed).toBe(1);
  });
});

function productionDependencies(
  bundle: RepositoryBundle,
  worker: ReturnType<typeof createDispatchWorker>
): GatewayLiveCompositionDependencies {
  return {
    loadConfig: () => runtimeConfig(),
    openRepositoryBundle: async () => bundle,
    createAelfNodeAdapter: () => confirmedAelfAdapter(),
    appOptions: {
      portkeyEoaProvider: balanceProvider(),
      providerWorkerClient: worker.rpc,
      transferFeeEstimator: {
        async estimateTransferFee() {
          return { symbol: "ELF", amount: "0.0005", rawAmount: "50000", decimals: 8 };
        }
      },
      transferNow: () => now,
      approvalBaseUrl: "http://127.0.0.1:8787",
      dispatchReconcilerConfig: { enabled: false, intervalMs: 5_000, batchSize: 25 },
      txPollerConfig: { enabled: false, intervalMs: 5_000, batchSize: 25, maxAttemptsPerRun: 25 }
    }
  };
}

function runtimeConfig(): RuntimeConfig {
  return {
    gateway: {
      host: "127.0.0.1",
      port: 8_787,
      logLevel: "silent",
      nodeEnv: "test",
      gatewayBearerToken: "gateway-live-production-token"
    },
    policy: {
      requireGatewayBearerToken: true,
      portkeyCaEnabled: false,
      portkeyCaRecoveryEnabled: false,
      portkeyCaGuardianMutationEnabled: false,
      contractWriteEnabled: true,
      contractWriteAllowlist: [],
      storageBackend: "sqlite"
    },
    eoa: {
      providerMode: "real",
      network: "mainnet",
      realModeConfigured: true,
      keystore: {
        network: "mainnet",
        walletDir: "/tmp/live-production-wallets",
        walletContextPath: "/tmp/live-production-wallet-context.json",
        passwordSource: "env:LIVE_PRODUCTION_TEST_PASSWORD"
      }
    },
    identity: { mode: "trusted_headers", adminSubjectIds: new Set([owner]) },
    providerWorker: {
      mode: "external",
      command: "node",
      args: [],
      workingDirectory: "/tmp",
      socketPath: "/tmp/live-production-worker.sock",
      dataDir: "/tmp/live-production-worker-data",
      journalKeySource: "env:LIVE_PRODUCTION_TEST_JOURNAL_KEY",
      startupTimeoutMs: 1_000,
      requestTimeoutMs: 1_000
    },
    domainProviders: loadDomainProviderConfig({}),
    approval: {
      provider: "NYXID",
      profileDir: "/tmp/live-production-nyx-profile",
      requirePush: true,
      baseUrl: "https://nyx.example.test",
      timeoutMs: 1_000,
      pollIntervalMs: 250,
      pollBatchSize: 10,
      recoveryPageLimit: 2,
      circuitFailureThreshold: 2,
      circuitOpenMs: 1_000
    },
    tokenBudgetAuthorization: { filePath: undefined, maxFileBytes: 65_536 },
    writeMode: "disabled"
  };
}

function reviewedPlan(): ReviewedLiveCasePlan {
  return {
    schemaVersion: 1,
    runId: "run-production-cycle4",
    revision: "abcdef1234567890",
    targetChain: "tDVV",
    normalCapRaw: "200000000",
    approvalProvider: "LOCAL",
    decisionOwner: owner,
    intentOwner: owner,
    cases: [coreCase()]
  };
}

function coreCase(): LiveExecutionCase {
  const memo = "nyxid:acceptance";
  return {
    caseId: "CORE-01",
    chainId: "tDVV",
    domain: "CORE",
    contract: "AElf.ContractNames.Token",
    method: "Transfer",
    valueRaw: "800000",
    allowanceRaw: "0",
    feeCapRaw: "50000",
    operatorCaseCapRaw: "1000000",
    expiresAt: "2030-01-01T00:05:00.000Z",
    risk: "LOW",
    payloadHash: computeTransferPayloadHash({
      ownerNyxUserId: owner,
      walletId,
      operation: "TRANSFER",
      chainId: "tDVV",
      fromAddress,
      toAddress: destination,
      symbol: "ELF",
      rawAmount: "800000",
      memo
    }),
    verifyDuplicateSend: true,
    preparePath: "/transfers/prepare",
    sendPath: "/transfers/send",
    prepareBody: {
      fromWalletId: walletId,
      to: destination,
      symbol: "ELF",
      amount: "0.008",
      chainId: "tDVV",
      memo: "acceptance",
      idempotencyKey: "live-production-core-01"
    }
  };
}

function alreadyConfirmedCoreFacts(evaluatedAt: string) {
  const expiresAt = new Date(Date.parse(evaluatedAt) + 300_000).toISOString();
  const digest = "a".repeat(64);
  return {
    classification: "CORE_TRANSFER",
    binding: {
      caseId: "CORE-01",
      chainId: "tDVV",
      evaluatedAt,
      observedAt: evaluatedAt,
      expiresAt,
      endpointReady: true,
      configurationReady: true,
      requestedIdentity: "identity-core-01",
      observedIdentity: "identity-core-01",
      reviewedCaseDigest: digest,
      observedCaseDigest: digest,
      expectedContractSetHash: digest,
      observedContractSetHash: digest
    },
    wallet: {
      ownerWalletReady: true,
      ownerAuthority: true,
      recipientReady: true,
      valueRaw: "800000",
      allowanceExposureRaw: "0",
      feeRaw: "50000",
      balanceRaw: "1000000",
      allowanceRaw: "0",
      requiredAllowanceRaw: "0",
      caseCapRaw: "1000000",
      operatorRemainingRaw: "200000000"
    },
    tokenSymbol: "ELF",
    recipientReady: true,
    alreadyConfirmed: true
  } as const;
}

function executionRequest(cases: readonly LiveExecutionCase[]) {
  return {
    execute: true,
    runId: "run-production-cycle4",
    revision: "abcdef1234567890",
    targetChain: "tDVV" as const,
    rollbackSnapshot: safeSnapshot(),
    normalCapRaw: "200000000",
    localHumanAcknowledged: true,
    mobileDeliveryUnusedAcknowledged: true,
    approvalProvider: "LOCAL" as const,
    decisionOwner: owner,
    intentOwner: owner,
    cases
  };
}

function safeSnapshot(): RollbackSnapshot {
  return {
    gatewayWriteMode: "disabled",
    approvalProvider: "NYXID",
    domainWriteFlags: LIVE_DOMAINS.map((domain) => ({ domain, enabled: false }))
  };
}

async function seedWallet(bundle: RepositoryBundle): Promise<void> {
  await bundle.walletRepository.create({
    id: walletId,
    ownerNyxUserId: owner,
    walletType: "EOA",
    baseAddress,
    aelfAddress: `ELF_${baseAddress}_AELF`,
    tdvvAddress: fromAddress,
    storageRef: "portkey-eoa://wallets/live-production-wallet",
    active: true,
    createdAt: now
  });
}

async function approvePreparedTransfer(bundle: RepositoryBundle): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const intent = await bundle.txIntentRepository.findByIdempotencyKey(owner, "live-production-core-01");
    if (intent?.approvalId !== null && intent?.approvalId !== undefined) {
      await bundle.unitOfWork.decideApprovalAndIntent({
        ownerNyxUserId: owner,
        approvalId: intent.approvalId,
        decision: "APPROVE",
        decidedAt: now
      });
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("Timed out waiting for persisted approval");
}

function balanceProvider(): PortkeyEoaProvider {
  return {
    async createWallet() {
      throw new Error("Wallet creation is outside this acceptance case");
    },
    async getBalance(input) {
      return {
        chainId: input.chainId,
        address: input.address,
        symbol: input.symbol,
        rawAmount: "100000000",
        decimals: 8
      };
    }
  };
}

function confirmedAelfAdapter(): AelfNodeAdapter {
  return {
    async getTransactionResult(input) {
      return {
        chainId: input.chainId,
        txId: input.txId,
        status: "CONFIRMED",
        transactionEffect: {
          schemaVersion: 1,
          confirmationId: input.txId,
          operation: "TRANSFER",
          valueRaw: "800000",
          allowanceRaw: "0",
          feeRaw: "50000",
          effectCount: 1,
          symbol: "ELF",
          decimals: 8
        },
        rawDetails: { diagnostic: "typed-boundary-only" }
      };
    }
  };
}

function createDispatchWorker(): { readonly rpc: ProviderWorkerRpc; readonly calls: WorkerMethod[] } {
  const calls: WorkerMethod[] = [];
  const records = new Map<string, PreparedDispatchResult>();
  const rpc: ProviderWorkerRpc = {
    async request(request) {
      calls.push(request.method);
      if (request.method === "health") {
        return {
          version: providerWorkerProtocolVersion,
          requestId: request.requestId,
          ok: true,
          result: {
            healthy: true,
            protocolVersion: providerWorkerProtocolVersion,
            journalReady: true,
            methods: [...workerMethodValues]
          }
        } as never;
      }
      if (request.method === "prepareDispatch") {
        const payload = request.payload as { dispatchRef: string; prepareId: string; payloadHash: string };
        const prepared = records.get(payload.prepareId) ?? {
          dispatchRef: payload.dispatchRef,
          prepareId: payload.prepareId,
          payloadHash: payload.payloadHash,
          txId,
          signedDigest: "d".repeat(64),
          state: "SIGNED" as const
        };
        records.set(payload.prepareId, prepared);
        return {
          version: providerWorkerProtocolVersion,
          requestId: request.requestId,
          ok: true,
          result: prepared
        } as never;
      }
      if (request.method === "submitDispatch") {
        const payload = request.payload as { prepareId: string };
        const prepared = records.get(payload.prepareId);
        if (prepared === undefined) throw new Error("Prepared dispatch is missing");
        records.set(payload.prepareId, { ...prepared, state: "SUBMITTED" });
        return {
          version: providerWorkerProtocolVersion,
          requestId: request.requestId,
          ok: true,
          result: {
            dispatchRef: prepared.dispatchRef,
            txId: prepared.txId,
            signedDigest: prepared.signedDigest,
            state: "SUBMITTED"
          }
        } as never;
      }
      if (request.method === "getDispatch") {
        const dispatchRef = (request.payload as { dispatchRef: string }).dispatchRef;
        const prepared = [...records.values()].find((entry) => entry.dispatchRef === dispatchRef);
        if (prepared === undefined) throw new Error("Dispatch is missing");
        return {
          version: providerWorkerProtocolVersion,
          requestId: request.requestId,
          ok: true,
          result: prepared
        } as never;
      }
      throw new Error(`Unexpected worker method ${request.method}`);
    }
  };
  return { rpc, calls };
}

async function temporaryRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "live-production-composition-"));
  roots.push(root);
  return root;
}

async function runFreshProcess(input: {
  readonly databasePath: string;
  readonly ledgerPath: string;
  readonly planPath: string;
}): Promise<{ readonly exitCode: number | null; readonly stdout: string; readonly stderr: string }> {
  const script = `
    import { readFile } from "node:fs/promises";
    import { closeDatabaseClient, createDatabaseClient } from "./src/db/client.ts";
    import { bootstrapRepositoryBundle } from "./src/db/migrate.ts";
    import { createDefaultLiveCliComposition, createPrivateLedgerRepository, runLiveAcceptance } from "./scripts/live-acceptance.ts";
    import { LIVE_DOMAINS } from "./src/domain/live-acceptance.ts";
    import { loadDomainProviderConfig } from "./src/config/domain-providers.ts";
    const owner = "${owner}";
    const txId = "${txId}";
    const runtimeConfig = ${JSON.stringify(serializableRuntimeConfig())};
    runtimeConfig.identity.adminSubjectIds = new Set([owner]);
    runtimeConfig.domainProviders = loadDomainProviderConfig({});
    const abortController = new AbortController();
    const gatewayWritePosts = { prepare: 0, send: 0 };
    let workerNonHealthCalls = 0;
    const worker = { async request(request) {
      if (request.method !== "health") {
        workerNonHealthCalls += 1;
        throw new Error("fresh restart attempted a worker write");
      }
      return { version: 1, requestId: request.requestId, ok: true, result: { healthy: true, protocolVersion: 1, journalReady: true, methods: ["health"] } };
    }};
    const adapter = { async getTransactionResult(input) { return {
      chainId: input.chainId, txId: input.txId, status: "CONFIRMED",
      transactionEffect: { schemaVersion: 1, confirmationId: txId, operation: "TRANSFER", valueRaw: "800000", allowanceRaw: "0", feeRaw: "50000", effectCount: 1, symbol: "ELF", decimals: 8 },
      rawDetails: { diagnostic: "typed-boundary-only" }
    }; }};
    const readDurableSnapshot = async () => {
      const database = await createDatabaseClient({
        filename: ${JSON.stringify(input.databasePath)},
        readonly: true
      });
      try {
        const intent = await database.get("SELECT COUNT(*) AS count FROM tx_intents");
        const dispatch = await database.get("SELECT COUNT(*) AS count FROM tx_dispatches");
        const transaction = await database.get("SELECT COUNT(*) AS count FROM (SELECT tx_id FROM tx_intents WHERE tx_id IS NOT NULL UNION SELECT tx_id FROM tx_dispatches WHERE tx_id IS NOT NULL)");
        const observed = await adapter.getTransactionResult({ chainId: "tDVV", txId });
        const effect = observed.transactionEffect;
        if (effect === undefined) throw new Error("fresh restart typed effect is unavailable");
        return {
          intentCount: Number(intent?.count ?? -1),
          dispatchCount: Number(dispatch?.count ?? -1),
          transactionCount: Number(transaction?.count ?? -1),
          effectCount: effect.effectCount,
          typedEffect: {
            confirmationId: effect.confirmationId,
            valueRaw: effect.valueRaw,
            allowanceRaw: effect.allowanceRaw,
            feeRaw: effect.feeRaw,
            effectCount: effect.effectCount
          }
        };
      } finally {
        await closeDatabaseClient(database);
      }
    };
    const composition = createDefaultLiveCliComposition({
      loadConfig: () => runtimeConfig,
      openRepositoryBundle: () => bootstrapRepositoryBundle({ sqlite: { filename: ${JSON.stringify(input.databasePath)} } }),
      createAelfNodeAdapter: () => adapter,
      observeGatewayRequest(request) {
        if (request.method !== "POST") return;
        if (request.url.endsWith("/prepare")) gatewayWritePosts.prepare += 1;
        if (request.url.endsWith("/send")) gatewayWritePosts.send += 1;
        if (request.url.endsWith("/prepare") || request.url.endsWith("/send")) abortController.abort();
      },
      appOptions: {
        portkeyEoaProvider: { async createWallet() { throw new Error("not used"); }, async getBalance(input) { return { ...input, rawAmount: "100000000", decimals: 8 }; } },
        providerWorkerClient: worker,
        transferFeeEstimator: { async estimateTransferFee() { return { symbol: "ELF", amount: "0.0005", rawAmount: "50000", decimals: 8 }; } },
        transferNow: () => new Date("2030-01-01T00:00:00.000Z"),
        dispatchReconcilerConfig: { enabled: false, intervalMs: 5000, batchSize: 25 },
        txPollerConfig: { enabled: false, intervalMs: 5000, batchSize: 25, maxAttemptsPerRun: 25 }
      }
    });
    const plan = JSON.parse(await readFile(${JSON.stringify(input.planPath)}, "utf8"));
    const session = await composition.composeRuntime(plan);
    const privateRepository = createPrivateLedgerRepository({
      ledgerPath: ${JSON.stringify(input.ledgerPath)},
      repositoryRoot: process.cwd()
    });
    try {
      const durableBefore = await readDurableSnapshot();
      const result = await runLiveAcceptance({
        request: { execute: true, runId: plan.runId, revision: plan.revision, targetChain: "tDVV", rollbackSnapshot: { gatewayWriteMode: "disabled", approvalProvider: "NYXID", domainWriteFlags: LIVE_DOMAINS.map((domain) => ({ domain, enabled: false })) }, normalCapRaw: plan.normalCapRaw, localHumanAcknowledged: true, mobileDeliveryUnusedAcknowledged: true, approvalProvider: "LOCAL", decisionOwner: owner, intentOwner: owner, cases: plan.cases, abortSignal: abortController.signal },
        runtime: session.runtime,
        repository: privateRepository
      });
      const durableAfter = await readDurableSnapshot();
      const persisted = await privateRepository.load();
      const persistedControl = {
        mode: persisted.mode,
        stopReason: persisted.stopReason,
        activeDomain: persisted.activeDomain,
        rollbackVerified: persisted.rollbackVerified
      };
      const restartPolicy = gatewayWritePosts.prepare === 0 &&
        gatewayWritePosts.send === 0 &&
        workerNonHealthCalls === 0 &&
        persisted.stopReason === "UNKNOWN_DISPATCH"
        ? "RECONCILE_ONLY"
        : "WRITE_ATTEMPTED";
      process.stdout.write(JSON.stringify({
        pid: process.pid,
        result,
        gatewayWritePosts,
        workerNonHealthCalls,
        durableBefore,
        durableAfter,
        persistedControl,
        restartPolicy
      }));
    } finally { await session.close(); }
  `;
  return await new Promise((resolveResult) => {
    const child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", script], {
      cwd: process.cwd(),
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); });
    child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
    child.on("close", (exitCode) => resolveResult({ exitCode, stdout, stderr }));
  });
}

function serializableRuntimeConfig(): Omit<RuntimeConfig, "identity" | "domainProviders"> & {
  identity: Omit<RuntimeConfig["identity"], "adminSubjectIds"> & { adminSubjectIds: string[] };
  domainProviders: Record<string, never>;
} {
  const config = runtimeConfig();
  return {
    ...config,
    identity: { ...config.identity, adminSubjectIds: [] },
    domainProviders: {}
  };
}
