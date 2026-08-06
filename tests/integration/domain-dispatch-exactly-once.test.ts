import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  PrepareDispatchRequest,
  ProviderWorkerRpc,
  WorkerMethod,
  WorkerRequestFor,
  WorkerResponseFor
} from "../../src/adapters/provider-worker-contract.js";
import { providerWorkerProtocolVersion } from "../../src/adapters/provider-worker-contract.js";
import { createSqliteRepositoryBundle, type RepositoryBundle } from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";
import { createProviderSnapshot } from "../../src/domain/domain-intent.js";
import type {
  DomainIntentKind,
  DomainWorkflowStage,
  ProviderSnapshot,
  PublicJsonObject
} from "../../src/domain/domain-intent.js";
import { DispatchService } from "../../src/services/dispatch-service.js";
import { DomainIntentService } from "../../src/services/domain-intent-service.js";
import { EncryptedDispatchJournal } from "../../provider-worker/journal.js";
import {
  EoaWorkerProvider,
  type EoaWorkerSdk
} from "../../provider-worker/providers/eoa.js";
import { planDomainContractOperation } from "../../provider-worker/providers/domain-contract-planner.js";
import { createProviderWorkerRpcRouter } from "../../provider-worker/rpc.js";

const owner = "nyx-domain-dispatch-owner";
const walletId = "domain-wallet";
const prepareId = "prepare-domain-seed-approval";
const approvalId = "approval-domain-seed-approval";
const now = new Date("2029-12-31T23:00:00.000Z");
const expiresAt = "2030-01-01T00:00:00.000Z";
const tokenContractSetHash = "a".repeat(64);
const tokenQuoteId = "b".repeat(64);
const tokenProxyHash = "c".repeat(64);
const require = createRequire(import.meta.url);
const AElf = require("aelf-sdk") as {
  utils: { base58: { encode(value: Uint8Array): string } };
};
const tokenMultiAelf = tokenAddress(1);
const tokenSymbolRegister = tokenAddress(2);
const tokenAdapter = tokenAddress(3);
const tokenMultiTdvv = tokenAddress(4);
const tokenProxy = tokenAddress(5);
const tokenOwner = tokenAddress(6);
const tokenIssuer = tokenAddress(7);
const tokenRecipient = tokenAddress(8);

describe("domain dispatch exactly-once integration", () => {
  let tempDir: string;
  let bundle: RepositoryBundle;
  let journal: EncryptedDispatchJournal;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "aelf-domain-dispatch-"));
    const db = await bootstrapDatabase({ filename: join(tempDir, "gateway.sqlite") });
    bundle = createSqliteRepositoryBundle(db, { closeClient: true });
    journal = await EncryptedDispatchJournal.open({
      dataDir: join(tempDir, "journal"),
      key: Buffer.alloc(32, 7)
    });
  });

  afterEach(async () => {
    await journal.close();
    await bundle.close();
    await rm(tempDir, { recursive: true, force: true });
  });

  it("coalesces 100 sends for one collection SEED approval into one digest, txId and submission", async () => {
    await bundle.walletRepository.create({
      id: walletId,
      ownerNyxUserId: owner,
      walletType: "EOA",
      baseAddress: "DOMAINWALLET",
      aelfAddress: "ELF_DOMAINWALLET_AELF",
      tdvvAddress: "ELF_DOMAINWALLET_tDVV",
      storageRef: "domain_wallet_ref",
      active: true,
      createdAt: now
    });
    const domainIntentService = new DomainIntentService(bundle.unitOfWork, {
      now: () => now,
      createId: (prefix) => prefix === "prep" ? prepareId : approvalId
    });
    const snapshot = createProviderSnapshot({
      provider: "eforest",
      packageVersion: "0.4.3",
      chainId: "AELF",
      contracts: {
        collection: "collection-contract",
        multiToken: "multi-token-contract",
        market: "market-contract"
      },
      observedAt: now.toISOString(),
      expiresAt,
      simulation: {
        method: "Approve",
        seedSymbol: "SEED-1",
        requiredAllowance: "1",
        tokenContract: "multi-token-contract",
        spender: "collection-contract",
        executionChainId: "AELF",
        issueChainId: "tDVV"
      }
    });
    const prepared = await domainIntentService.prepare({
      ownerNyxUserId: owner,
      walletId,
      chainId: "AELF",
      fromAddress: "ELF_DOMAINWALLET_AELF",
      toAddress: "multi-token-contract",
      kind: "NFT_COLLECTION_CREATE_APPROVE",
      idempotencyKey: "domain-seed-approval-idempotency",
      workflowId: "collection-workflow",
      workflowStage: "PREREQUISITE",
      payload: {
        symbol: "SEED-1",
        spender: "collection-contract",
        amount: "1",
        tokenContract: "multi-token-contract",
        issueChainId: "tDVV"
      },
      summary: { action: "APPROVE_NFT_COLLECTION_SEED" },
      providerSnapshot: snapshot,
      riskLevel: "HIGH",
      expiresAt,
      createdAt: now
    });
    await bundle.unitOfWork.decideApprovalAndIntent({
      ownerNyxUserId: owner,
      approvalId: prepared.approval.id,
      decision: "APPROVE",
      decidedAt: new Date("2029-12-31T23:01:00.000Z")
    });

    let releaseSign: (() => void) | undefined;
    let signStarted: (() => void) | undefined;
    const signGate = new Promise<void>((resolve) => { releaseSign = resolve; });
    const signStartedGate = new Promise<void>((resolve) => { signStarted = resolve; });
    const signedBytes = Buffer.from("domain-signed-transaction", "utf8");
    const txId = sha256(signedBytes);
    let signCount = 0;
    let submitCount = 0;
    const sdk = createSdk({
      async prepareSignedTransaction(request) {
        const planned = planDomainContractOperation(request);
        expect(planned).toEqual({
          contractAddress: "multi-token-contract",
          methodName: "Approve",
          params: { symbol: "SEED-1", spender: "collection-contract", amount: "1" }
        });
        signCount += 1;
        signStarted?.();
        await signGate;
        return { txId, signedTransaction: Buffer.from(signedBytes) };
      },
      async submitSignedTransaction(input) {
        submitCount += 1;
        expect(input.txId).toBe(txId);
        expect(input.signedTransaction).toEqual(signedBytes);
        return { txId };
      }
    });
    const worker = new EoaWorkerProvider({ journal, sdk, now: () => now });
    const router = createProviderWorkerRpcRouter(worker);
    const rpc = toRpc(router);
    const dispatcher = new DispatchService(
      {
        unitOfWork: bundle.unitOfWork,
        txIntentRepository: bundle.txIntentRepository,
        walletRepository: bundle.walletRepository,
        txDispatchRepository: bundle.txDispatchRepository,
        worker: rpc
      },
      { now: () => now, retryAfterSeconds: 1 }
    );

    const sends = Array.from({ length: 100 }, async () =>
      await dispatcher.dispatch(owner, prepareId, "NFT_COLLECTION_CREATE_APPROVE")
    );
    await signStartedGate;
    releaseSign?.();
    const results = await Promise.all(sends);

    expect(results.filter((result) => result.status === "SENT")).toHaveLength(1);
    expect(results.filter((result) => result.status === "SEND_IN_PROGRESS")).toHaveLength(99);
    expect(signCount).toBe(1);
    expect(submitCount).toBe(1);
    const persisted = await bundle.txDispatchRepository.getByOwner(owner, prepareId);
    expect(persisted).toMatchObject({
      operation: "NFT_COLLECTION_CREATE_APPROVE",
      state: "SUBMITTED",
      txId,
      signedDigest: sha256(signedBytes)
    });
    await expect(journal.getPublic(persisted?.workerDispatchRef ?? "missing")).resolves.toMatchObject({
      txId,
      signedDigest: sha256(signedBytes),
      state: "SUBMITTED"
    });
  });

  it("dispatches Token prerequisite, purchase, create, and proxy issue exactly once per intent", async () => {
    await bundle.walletRepository.create({
      id: walletId,
      ownerNyxUserId: owner,
      walletType: "EOA",
      baseAddress: tokenOwner,
      aelfAddress: `ELF_${tokenOwner}_AELF`,
      tdvvAddress: `ELF_${tokenOwner}_tDVV`,
      storageRef: "token_domain_wallet_ref",
      active: true,
      createdAt: now
    });
    let prepareSequence = 0;
    let approvalSequence = 0;
    const domainIntentService = new DomainIntentService(bundle.unitOfWork, {
      now: () => now,
      createId: (prefix) => {
        if (prefix === "prep") {
          prepareSequence += 1;
          return `prep_token_exactly_once_${prepareSequence}`;
        }
        approvalSequence += 1;
        return `approval_token_exactly_once_${approvalSequence}`;
      }
    });
    const preparedCases: Array<{ prepareId: string; kind: DomainIntentKind }> = [];
    for (const fixture of tokenDispatchFixtures()) {
      const prepared = await domainIntentService.prepare({
        ownerNyxUserId: owner,
        walletId,
        chainId: fixture.chainId,
        fromAddress: fixture.chainId === "AELF" ? `ELF_${tokenOwner}_AELF` : `ELF_${tokenOwner}_tDVV`,
        toAddress: fixture.toAddress,
        kind: fixture.kind,
        idempotencyKey: `token-exactly-once-${fixture.kind.toLowerCase()}`,
        workflowId: "token-exactly-once-workflow",
        workflowStage: fixture.workflowStage,
        payload: fixture.payload,
        summary: { action: fixture.kind, workflowId: "token-exactly-once-workflow" },
        providerSnapshot: fixture.providerSnapshot,
        riskLevel: "HIGH",
        expiresAt,
        createdAt: now
      });
      await bundle.unitOfWork.decideApprovalAndIntent({
        ownerNyxUserId: owner,
        approvalId: prepared.approval.id,
        decision: "APPROVE",
        decidedAt: new Date("2029-12-31T23:01:00.000Z")
      });
      preparedCases.push({ prepareId: prepared.intent.id, kind: fixture.kind });
    }

    const signCounts = new Map<string, number>();
    const submitCounts = new Map<string, number>();
    const sdk = createSdk({
      async prepareSignedTransaction(request) {
        const planned = planDomainContractOperation(request);
        expect(planned).toMatchObject({
          contractAddress: expect.any(String),
          methodName: expect.stringMatching(/^(?:Approve|Buy|CreateToken|ForwardCall)$/u),
          params: expect.any(Object)
        });
        signCounts.set(request.prepareId, (signCounts.get(request.prepareId) ?? 0) + 1);
        const signed = Buffer.from(`token-signed:${request.prepareId}:${request.payloadHash}`, "utf8");
        return { txId: sha256(signed), signedTransaction: signed };
      },
      async submitSignedTransaction(input) {
        const prepareId = input.signedTransaction.toString("utf8").split(":")[1];
        if (prepareId === undefined) {
          throw new Error("Token signed fixture must bind prepareId");
        }
        submitCounts.set(prepareId, (submitCounts.get(prepareId) ?? 0) + 1);
        expect(sha256(input.signedTransaction)).toBe(input.txId);
        return { txId: input.txId };
      }
    });
    const worker = new EoaWorkerProvider({ journal, sdk, now: () => now });
    const dispatcher = new DispatchService(
      {
        unitOfWork: bundle.unitOfWork,
        txIntentRepository: bundle.txIntentRepository,
        walletRepository: bundle.walletRepository,
        txDispatchRepository: bundle.txDispatchRepository,
        worker: toRpc(createProviderWorkerRpcRouter(worker))
      },
      { now: () => now, retryAfterSeconds: 1 }
    );

    for (const prepared of preparedCases) {
      const results = await Promise.all(
        Array.from({ length: 100 }, async () =>
          await dispatcher.dispatch(owner, prepared.prepareId, prepared.kind)
        )
      );
      expect(results.filter((result) => result.status === "SENT")).toHaveLength(1);
      expect(results.filter((result) => result.status === "SEND_IN_PROGRESS")).toHaveLength(99);
      expect(signCounts.get(prepared.prepareId)).toBe(1);
      expect(submitCounts.get(prepared.prepareId)).toBe(1);
      const persisted = await bundle.txDispatchRepository.getByOwner(owner, prepared.prepareId);
      expect(persisted).toMatchObject({
        operation: prepared.kind,
        state: "SUBMITTED",
        txId: expect.any(String),
        signedDigest: expect.any(String)
      });
    }

    await expect(
      dispatcher.dispatch("different-owner", preparedCases[0]?.prepareId ?? "missing", "TOKEN_SEED_APPROVE")
    ).rejects.toMatchObject({ statusCode: 404 });
    expect([...signCounts.values()]).toEqual([1, 1, 1, 1]);
    expect([...submitCounts.values()]).toEqual([1, 1, 1, 1]);
  });
});

interface TokenDispatchFixture {
  kind: DomainIntentKind;
  chainId: "AELF" | "tDVV";
  workflowStage: DomainWorkflowStage;
  toAddress: string;
  payload: PublicJsonObject;
  providerSnapshot: ProviderSnapshot;
}

function tokenDispatchFixtures(): TokenDispatchFixture[] {
  const confirmedSeed = {
    chainId: "AELF",
    purchasePrepareId: "prep_token_seed_purchase_confirmed",
    purchaseTxId: "tx_token_seed_purchase_confirmed",
    seedSymbol: "SEED-321",
    tokenSymbol: "AGENT"
  };
  const aelfContracts = {
    multiToken: tokenMultiAelf,
    symbolRegister: tokenSymbolRegister,
    tokenAdapter
  };
  const simulation = { contractSetHash: tokenContractSetHash, succeeded: true };
  const snapshot = (input: {
    chainId: "AELF" | "tDVV";
    contracts: Record<string, string>;
    quote?: PublicJsonObject;
    simulation?: PublicJsonObject;
  }): ProviderSnapshot => createProviderSnapshot({
    provider: "eforest",
    packageVersion: "0.4.3",
    chainId: input.chainId,
    contracts: input.contracts,
    observedAt: now.toISOString(),
    expiresAt,
    ...(input.quote === undefined ? {} : { quote: input.quote }),
    ...(input.simulation === undefined ? {} : { simulation: input.simulation })
  });
  const quote = {
    quoteId: tokenQuoteId,
    contractSetHash: tokenContractSetHash,
    maxPayment: "2",
    symbol: "AGENT",
    tokenType: "FT",
    status: "AVAILABLE",
    priceSymbol: "ELF",
    priceAmount: "2",
    quotedAt: now.toISOString(),
    expiresAt
  };

  return [
    {
      kind: "TOKEN_SEED_APPROVE",
      chainId: "AELF",
      workflowStage: "PREREQUISITE",
      toAddress: tokenMultiAelf,
      payload: {
        contract: tokenMultiAelf,
        method: "Approve",
        contractInput: { symbol: "SEED-321", spender: tokenAdapter, amount: "1" },
        confirmedSeed,
        spender: tokenAdapter,
        maxSeedAmount: "1",
        contractSetHash: tokenContractSetHash
      },
      providerSnapshot: snapshot({ chainId: "AELF", contracts: aelfContracts, simulation })
    },
    {
      kind: "TOKEN_SEED_PURCHASE",
      chainId: "AELF",
      workflowStage: "TARGET",
      toAddress: tokenSymbolRegister,
      payload: {
        contract: tokenSymbolRegister,
        method: "Buy",
        contractInput: { symbol: "AGENT", issueTo: tokenOwner },
        symbol: "AGENT",
        priceSymbol: "ELF",
        paymentAmount: "2",
        paymentDecimals: 8,
        maxPayment: "2",
        issueTo: tokenOwner,
        quoteId: tokenQuoteId,
        quotedAt: now.toISOString(),
        quoteExpiresAt: expiresAt,
        contractSetHash: tokenContractSetHash,
        paymentApprovalPrepareId: "prep_token_seed_payment_approve_confirmed"
      },
      providerSnapshot: snapshot({ chainId: "AELF", contracts: aelfContracts, quote })
    },
    {
      kind: "TOKEN_CREATE",
      chainId: "AELF",
      workflowStage: "TARGET",
      toAddress: tokenAdapter,
      payload: {
        contract: tokenAdapter,
        method: "CreateToken",
        contractInput: {
          symbol: "AGENT",
          tokenName: "Agent Token",
          seedSymbol: "SEED-321",
          totalSupply: "1000000000000000000",
          decimals: 8,
          owner: tokenOwner,
          issuer: tokenIssuer,
          isBurnable: true,
          issueChainId: 1_866_392,
          externalInfo: { value: { website: "https://example.invalid/token" } }
        },
        confirmedSeed,
        issueChain: "tDVV",
        contractSetHash: tokenContractSetHash
      },
      providerSnapshot: snapshot({ chainId: "AELF", contracts: aelfContracts, simulation })
    },
    {
      kind: "TOKEN_ISSUE",
      chainId: "tDVV",
      workflowStage: "TARGET",
      toAddress: tokenProxy,
      payload: {
        contract: tokenProxy,
        method: "ForwardCall",
        contractInput: {
          proxyAccountHash: tokenProxyHash,
          contractAddress: tokenMultiTdvv,
          methodName: "Issue",
          issueInput: {
            symbol: "AGENT",
            amount: "500000000000000000",
            memo: "Initial bounded issue",
            to: tokenRecipient
          }
        },
        confirmedCreate: {
          chainId: "tDVV",
          createPrepareId: "prep_token_create_confirmed",
          createTxId: "tx_token_create_confirmed",
          symbol: "AGENT",
          proxyIssuer: tokenIssuer,
          proxyAccountHash: tokenProxyHash,
          totalSupply: "1000000000000000000"
        },
        maxIssueAmount: "500000000000000000",
        contractSetHash: tokenContractSetHash
      },
      providerSnapshot: snapshot({
        chainId: "tDVV",
        contracts: { multiToken: tokenMultiTdvv, proxyAccount: tokenProxy },
        simulation
      })
    }
  ];
}

function createSdk(overrides: Pick<EoaWorkerSdk, "prepareSignedTransaction" | "submitSignedTransaction">): EoaWorkerSdk {
  return {
    createWallet: vi.fn(async () => ({})),
    recoverWallet: vi.fn(async () => undefined),
    getBalance: vi.fn(async () => ({})),
    getTokenList: vi.fn(async () => ({})),
    getNfts: vi.fn(async () => ({})),
    estimateTransferFee: vi.fn(async () => ({})),
    viewContract: vi.fn(async () => ({})),
    ...overrides
  };
}

function toRpc(router: ReturnType<typeof createProviderWorkerRpcRouter>): ProviderWorkerRpc {
  return {
    request: (async <M extends WorkerMethod>(request: WorkerRequestFor<M>) => ({
      version: providerWorkerProtocolVersion,
      requestId: request.requestId,
      ok: true,
      result: await router.handle(request as WorkerRequestFor<WorkerMethod>)
    }) as WorkerResponseFor<M>) as ProviderWorkerRpc["request"]
  };
}

function sha256(value: Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

function tokenAddress(fill: number): string {
  return AElf.utils.base58.encode(Buffer.alloc(32, fill));
}
