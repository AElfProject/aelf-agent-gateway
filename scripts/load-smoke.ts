import { fileURLToPath } from "node:url";
import type { AelfNodeAdapter, AelfTransactionResult } from "../src/adapters/aelf-node-adapter.js";
import type { PortfolioProvider } from "../src/adapters/portfolio-adapter.js";
import { buildApp } from "../src/app.js";
import type { EoaRuntimeConfig } from "../src/config/eoa-runtime.js";
import type { GatewayPolicyConfig } from "../src/config/policy.js";
import type { TxPollerConfig } from "../src/config/poller.js";
import type { RepositoryBundle, StorageBackendConfig } from "../src/db/client.js";
import { bootstrapRepositoryBundle } from "../src/db/migrate.js";
import { validateNyxIdCatalogContract } from "../src/domain/nyxid-catalog-contract.js";
import type { GatewayConfig } from "../src/schemas/common.js";
import { TxPollerService } from "../src/services/tx-poller-service.js";

export interface LocalLoadSmokeOptions {
  portfolioConcurrency?: number;
}

export interface LocalLoadSmokeSummary {
  healthStatusCode: number;
  catalogOperationCount: number;
  portfolioRequests: number;
  portfolioProviderCalls: number;
  policyDenied: boolean;
  policyDeniedCreatedIntents: number;
  policyDeniedCreatedApprovals: number;
  balanceProviderCallsDuringDeniedPrepare: number;
  pollerFirstRun: {
    scanned: number;
    updated: number;
    stillPending: number;
  };
  pollerSecondRun: {
    scanned: number;
    updated: number;
    stillPending: number;
  };
  auditEventsObserved: number;
}

const gatewayToken = "load-smoke-gateway-token";
const ownerNyxUserId = "nyx_load_smoke_owner";
const walletId = "wallet_load_smoke";
const walletBaseAddress = "LOADSMOKEBASE";
const walletAddress = `ELF_${walletBaseAddress}_AELF`;
const deniedAddress = "ELF_DENIEDLOADTARGET_AELF";
const pendingTxId = "f".repeat(64);
const payloadHash = "c".repeat(64);
const defaultPortfolioConcurrency = 8;

const gatewayConfig: GatewayConfig = {
  host: "127.0.0.1",
  port: 8_787,
  logLevel: "silent",
  nodeEnv: "test",
  gatewayBearerToken: gatewayToken
};

const eoaRuntimeConfig: EoaRuntimeConfig = {
  providerMode: "mock",
  network: "mainnet",
  realModeConfigured: false
};

const storageConfig: StorageBackendConfig = {
  backend: "sqlite",
  sqlite: {
    filename: ":memory:",
    busyTimeoutMs: 5_000,
    readonly: false
  }
};

const txPollerConfig: TxPollerConfig = {
  enabled: false,
  intervalMs: 30_000,
  batchSize: 25,
  maxAttemptsPerRun: 25
};

export async function runLocalLoadSmoke(options: LocalLoadSmokeOptions = {}): Promise<LocalLoadSmokeSummary> {
  const portfolioConcurrency = normalizeConcurrency(options.portfolioConcurrency ?? defaultPortfolioConcurrency);
  const repositoryBundle = await bootstrapRepositoryBundle({ storageConfig, sqlite: { filename: ":memory:" } });
  const portfolioProvider = createDeterministicPortfolioProvider();
  const aelfNodeAdapter = createPendingAelfNodeAdapter();
  let balanceProviderCalls = 0;

  await seedWallet(repositoryBundle);
  await seedPollableIntent(repositoryBundle);

  const app = await buildApp({
    config: gatewayConfig,
    identityConfig: {
      mode: "trusted_headers",
      adminSubjectIds: new Set(["nyx_load_smoke_admin"])
    },
    eoaRuntimeConfig,
    policy: createLoadSmokePolicy(),
    repositoryBundle,
    portfolioProvider,
    aelfNodeAdapter,
    txPollerConfig,
    txPollerNow: () => new Date("2030-01-01T00:00:00.000Z"),
    portkeyEoaProvider: {
      async createWallet() {
        return {
          baseAddress: walletBaseAddress,
          aelfAddress: walletAddress,
          tdvvAddress: `ELF_${walletBaseAddress}_tDVV`,
          storageRef: "portkey-eoa://wallets/load-smoke"
        };
      },
      async getBalance() {
        balanceProviderCalls += 1;
        return {
          rawAmount: "100000000000",
          decimals: 8
        };
      }
    }
  });

  try {
    await app.ready();
    const healthStatusCode = await assertHealth(app);
    const catalogOperationCount = await assertCatalog(app);
    const portfolioRequests = await assertPortfolioConcurrency(app, portfolioConcurrency);
    const beforeDenied = await tableCounts(repositoryBundle);
    const deniedResponse = await app.inject({
      method: "POST",
      url: "/transfers/prepare",
      headers: authHeaders("trace-load-smoke-policy-denied"),
      payload: {
        fromWalletId: walletId,
        to: deniedAddress,
        symbol: "ELF",
        amount: "1",
        chainId: "AELF",
        idempotencyKey: "load-smoke-denied"
      }
    });
    const afterDenied = await tableCounts(repositoryBundle);

    assertCondition(deniedResponse.statusCode === 403, "Policy denial smoke expected 403");
    assertCondition(deniedResponse.body.includes("ADDRESS_BOOK_DENIED"), "Policy denial reason was not returned");
    assertCondition(afterDenied.txIntents === beforeDenied.txIntents, "Denied prepare created a tx intent");
    assertCondition(afterDenied.approvals === beforeDenied.approvals, "Denied prepare created an approval");
    assertCondition(balanceProviderCalls === 0, "Denied prepare reached the balance provider");

    const pollerService = new TxPollerService(repositoryBundle.txIntentRepository, aelfNodeAdapter, {
      now: () => new Date("2030-01-01T00:00:01.000Z")
    });
    const pollerFirstRun = await pollerService.runOnce({
      traceId: "trace-load-smoke-poller-1",
      batchSize: 10,
      maxAttemptsPerRun: 10
    });
    const pollerSecondRun = await pollerService.runOnce({
      traceId: "trace-load-smoke-poller-2",
      batchSize: 10,
      maxAttemptsPerRun: 10
    });

    assertCondition(pollerFirstRun.scanned === 1, "Poller first run did not scan the seeded intent");
    assertCondition(pollerFirstRun.updated === 1, "Poller first run did not move SENT to TX_PENDING");
    assertCondition(pollerSecondRun.scanned === 1, "Poller second run did not rescan the pending intent");
    assertCondition(pollerSecondRun.updated === 0, "Poller second run was not idempotent");

    const auditEventsObserved = await countAuditEvents(app);

    return {
      healthStatusCode,
      catalogOperationCount,
      portfolioRequests,
      portfolioProviderCalls: portfolioProvider.calls,
      policyDenied: true,
      policyDeniedCreatedIntents: afterDenied.txIntents - beforeDenied.txIntents,
      policyDeniedCreatedApprovals: afterDenied.approvals - beforeDenied.approvals,
      balanceProviderCallsDuringDeniedPrepare: balanceProviderCalls,
      pollerFirstRun: {
        scanned: pollerFirstRun.scanned,
        updated: pollerFirstRun.updated,
        stillPending: pollerFirstRun.stillPending
      },
      pollerSecondRun: {
        scanned: pollerSecondRun.scanned,
        updated: pollerSecondRun.updated,
        stillPending: pollerSecondRun.stillPending
      },
      auditEventsObserved
    };
  } finally {
    await app.close();
    await repositoryBundle.close();
  }
}

function createLoadSmokePolicy(): GatewayPolicyConfig {
  return {
    requireGatewayBearerToken: true,
    portkeyCaEnabled: false,
    portkeyCaRecoveryEnabled: false,
    portkeyCaGuardianMutationEnabled: false,
    contractWriteEnabled: false,
    contractWriteAllowlist: [],
    storageBackend: "sqlite",
    advancedApprovalPolicy: {
      addressBook: {
        deny: [deniedAddress]
      }
    }
  };
}

function createDeterministicPortfolioProvider(): PortfolioProvider & { calls: number } {
  let calls = 0;

  return {
    get calls() {
      return calls;
    },
    async getPortfolio() {
      calls += 1;
      return {
        address: walletAddress,
        updatedAt: "2030-01-01T00:00:00.000Z",
        tokens: [
          {
            symbol: "ELF",
            balanceRaw: "123456789",
            decimals: 8
          }
        ],
        nfts: [
          {
            collection: "MissionFive",
            tokenId: "smoke",
            amountRaw: "1"
          }
        ]
      };
    }
  };
}

function createPendingAelfNodeAdapter(): AelfNodeAdapter & { calls: number } {
  let calls = 0;

  return {
    get calls() {
      return calls;
    },
    async getTransactionResult(input): Promise<AelfTransactionResult> {
      calls += 1;
      return {
        chainId: input.chainId,
        txId: input.txId,
        status: "PENDING",
        rawDetails: {}
      };
    }
  };
}

async function seedWallet(repositoryBundle: RepositoryBundle): Promise<void> {
  await repositoryBundle.walletRepository.create({
    id: walletId,
    ownerNyxUserId,
    walletType: "EOA",
    baseAddress: walletBaseAddress,
    aelfAddress: walletAddress,
    tdvvAddress: `ELF_${walletBaseAddress}_tDVV`,
    storageRef: "portkey-eoa://wallets/load-smoke",
    active: true,
    createdAt: "2030-01-01T00:00:00.000Z",
    updatedAt: "2030-01-01T00:00:00.000Z"
  });
}

async function seedPollableIntent(repositoryBundle: RepositoryBundle): Promise<void> {
  await repositoryBundle.txIntentRepository.create({
    id: "tx_load_smoke_pending",
    ownerNyxUserId,
    walletId,
    operation: "TRANSFER",
    chainId: "AELF",
    fromAddress: walletAddress,
    toAddress: "ELF_LOADSMOKEDEST_AELF",
    symbol: "ELF",
    humanAmount: "1",
    rawAmount: "100000000",
    payloadHash,
    status: "SENT",
    riskLevel: "LOW",
    expiresAt: "2030-01-01T00:05:00.000Z",
    txId: pendingTxId,
    createdAt: "2030-01-01T00:00:00.000Z",
    updatedAt: "2030-01-01T00:00:00.000Z"
  });
}

async function assertHealth(app: Awaited<ReturnType<typeof buildApp>>): Promise<number> {
  const response = await app.inject({
    method: "GET",
    url: "/health",
    headers: { "x-trace-id": "trace-load-smoke-health" }
  });

  assertCondition(response.statusCode === 200, "Health smoke did not return 200");
  return response.statusCode;
}

async function assertCatalog(app: Awaited<ReturnType<typeof buildApp>>): Promise<number> {
  const response = await app.inject({
    method: "GET",
    url: "/openapi.json",
    headers: { "x-trace-id": "trace-load-smoke-catalog" }
  });

  assertCondition(response.statusCode === 200, "OpenAPI smoke did not return 200");
  const result = validateNyxIdCatalogContract(response.json());
  assertCondition(result.valid, "NyxID catalog contract is invalid during smoke");
  assertCondition(
    result.generatedOperationIds.includes("getAelfPortfolio"),
    "NyxID catalog smoke did not expose getAelfPortfolio"
  );
  return result.generatedOperationIds.length;
}

async function assertPortfolioConcurrency(
  app: Awaited<ReturnType<typeof buildApp>>,
  portfolioConcurrency: number
): Promise<number> {
  const responses = await Promise.all(
    Array.from({ length: portfolioConcurrency }, async (_, index) =>
      app.inject({
        method: "GET",
        url: `/wallets/${walletId}/portfolio?chainId=AELF`,
        headers: authHeaders(`trace-load-smoke-portfolio-${index}`)
      })
    )
  );

  for (const response of responses) {
    assertCondition(response.statusCode === 200, "Portfolio smoke request did not return 200");
    assertCondition(response.body.includes("MissionFive"), "Portfolio smoke response did not include NFT summary");
  }

  return responses.length;
}

async function countAuditEvents(app: Awaited<ReturnType<typeof buildApp>>): Promise<number> {
  const response = await app.inject({
    method: "GET",
    url: "/admin/audit-events?limit=50",
    headers: adminHeaders("trace-load-smoke-audit")
  });

  assertCondition(response.statusCode === 200, "Audit smoke did not return 200");
  const body = response.json();
  return Array.isArray(body) ? body.length : 0;
}

async function tableCounts(repositoryBundle: RepositoryBundle): Promise<{ txIntents: number; approvals: number }> {
  const ownerTxIntent = await repositoryBundle.txIntentRepository.getByOwner(ownerNyxUserId, "tx_load_smoke_pending");
  const pollerIntentCount = ownerTxIntent === undefined ? 0 : 1;
  const deniedIntent = await repositoryBundle.txIntentRepository.findByIdempotencyKey(
    ownerNyxUserId,
    "load-smoke-denied"
  );
  const deniedApproval =
    deniedIntent === undefined ? undefined : await repositoryBundle.approvalEventRepository.getByTxIntentId(deniedIntent.id);

  return {
    txIntents: pollerIntentCount + (deniedIntent === undefined ? 0 : 1),
    approvals: deniedApproval === undefined ? 0 : 1
  };
}

function authHeaders(traceId: string): Record<string, string> {
  return {
    authorization: `Bearer ${gatewayToken}`,
    "x-nyxid-user-id": ownerNyxUserId,
    "x-nyxid-agent-id": "agent_load_smoke",
    "x-trace-id": traceId
  };
}

function adminHeaders(traceId: string): Record<string, string> {
  return {
    authorization: `Bearer ${gatewayToken}`,
    "x-nyxid-user-id": "nyx_load_smoke_admin",
    "x-nyxid-scopes": "audit:read gateway:admin",
    "x-trace-id": traceId
  };
}

function normalizeConcurrency(value: number): number {
  if (!Number.isInteger(value) || value < 1 || value > 100) {
    throw new Error("portfolioConcurrency must be an integer between 1 and 100");
  }

  return value;
}

function assertCondition(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

async function main(): Promise<void> {
  const summary = await runLocalLoadSmoke();
  console.log(
    [
      "load-smoke: ok",
      `portfolioRequests=${summary.portfolioRequests}`,
      `catalogOperationIds=${summary.catalogOperationCount}`,
      `policyDenied=${summary.policyDenied}`,
      `pollerUpdated=${summary.pollerFirstRun.updated}`,
      `pollerSecondUpdated=${summary.pollerSecondRun.updated}`,
      `auditEvents=${summary.auditEventsObserved}`
    ].join(" ")
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  void main().catch((error: unknown) => {
    console.error(error instanceof Error ? `load-smoke: ${error.message}` : "load-smoke: failed");
    process.exitCode = 1;
  });
}
