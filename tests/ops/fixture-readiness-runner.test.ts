import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildReviewedFixturePlan } from "../../scripts/fixture-plan-builder.js";
import type { EforestTokenSeedQuote } from "../../src/adapters/eforest-adapter.js";
import type {
  FixtureGatewayBoundary,
  FixturePrepareRequest
} from "../../src/adapters/fixture-gateway-client.js";
import { createProductionFixtureReaders } from "../../src/adapters/production-fixture-readers.js";
import { loadRuntimeConfig } from "../../src/config/env.js";
import type { EforestProviderConfig } from "../../src/config/domain-providers.js";
import { createSqliteRepositoryBundle } from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";
import {
  FIXTURE_AELF_CAP_RAW,
  FIXTURE_STEP_CATALOG,
  FIXTURE_TDVV_CAP_RAW,
  bindFixturePredecessors,
  bindFixturePersistedIntent,
  bindFixtureResolvedPrepare,
  createInitialFixtureLedger,
  fixtureDigest,
  parseReviewedFixturePlan,
  reserveFixtureExposure,
  settleFixtureExposure,
  transitionFixtureStep,
  type FixtureDomain,
  type FixtureFreshPrepareFacts,
  type FixturePlanStep,
  type FixtureStepId,
  type PrivateFixtureLedger,
  type ReviewedFixturePlan
} from "../../src/domain/fixture-closure.js";
import {
  parseFixtureFreshPrepareFacts,
  resolveFixturePrepareRequest
} from "../../src/services/fixture-prepare-resolver.js";
import { DomainIntentService } from "../../src/services/domain-intent-service.js";
import {
  FixtureExposureForecastService,
  FixtureReadinessService,
  type FixtureReadinessBoundary,
  type FixtureReadinessFacts
} from "../../src/services/fixture-readiness-service.js";
import {
  FixtureRunnerService,
  projectFixturePreflightExposure,
  type FixtureLedgerRepository
} from "../../src/services/fixture-runner-service.js";
import {
  TokenLifecycleService,
  type TokenLifecycleChainReader
} from "../../src/services/token-lifecycle-service.js";
import type { PrepareTokenSeedPurchaseInput } from "../../src/schemas/token-lifecycle.js";

const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map(async (root) =>
    rm(root, { recursive: true, force: true })
  ));
});

describe("fixture runner restart boundary", () => {
  it.each(["PENDING", "UNKNOWN"] as const)(
    "reconciles a %s immutable intent on restart without replacement prepare or send",
    async (uncertainStatus) => {
      const plan = parseReviewedFixturePlan(reviewedPlanSource());
      let activeDomain: FixtureDomain | null = null;
      let intentState: "NOT_FOUND" | "PENDING" | "UNKNOWN" = "NOT_FOUND";
      let preparedRequest: FixturePrepareRequest | undefined;
      const prepare = vi.fn(async (input: FixturePrepareRequest) => {
        preparedRequest = input;
        return {
          prepareId: "prepare-ft-seed-payment",
          previewDigest: "f".repeat(64),
          operation: input.operation,
          preparePath: input.preparePath,
          persistedIntentPayloadHash: fixtureDigest({ path: input.preparePath, body: input.body }),
          workflowId: "actual-ft-lifecycle",
          idempotencyKey: input.idempotencyKey
        };
      });
      const send = vi.fn(async ({ prepareId }: { readonly prepareId: string }) => {
        intentState = uncertainStatus;
        return { prepareId, status: uncertainStatus };
      });
      const reconcile = vi.fn(async () => ({
        status: uncertainStatus,
        signedCount: 1,
        broadcastCount: 1,
        effectCount: 0
      }));
      const gateway = {
        readPosture: vi.fn(async () => ({
          writeMode: activeDomain === null ? "disabled" as const : "enabled" as const,
          enabledDomains: activeDomain === null ? [] : [activeDomain],
          approvalProvider: activeDomain === null ? "NYXID" as const : "LOCAL" as const,
          mobileDeliveryCount: 0
        })),
        setActiveDomain: vi.fn(async (domain: FixtureDomain | null) => {
          activeDomain = domain;
        }),
        findIntent: vi.fn(async () => intentState === "NOT_FOUND"
          ? { status: "NOT_FOUND" as const }
          : {
              status: intentState,
              operation: plan.steps[0]!.operation,
              prepareId: "prepare-ft-seed-payment",
              previewDigest: "f".repeat(64),
              approvalDigest: "e".repeat(64),
              preparePath: preparedRequest!.preparePath,
              persistedIntentPayloadHash: fixtureDigest({
                path: preparedRequest!.preparePath,
                body: preparedRequest!.body
              }),
              workflowId: "actual-ft-lifecycle",
              idempotencyKey: plan.steps[0]!.idempotencyKey,
              signedCount: 1,
              broadcastCount: 1,
              effectCount: 0
            }),
        prepare,
        approveLocal: vi.fn(async () => ({
          status: "APPROVED" as const,
          provider: "LOCAL" as const,
          durable: true,
          decisionOwner: plan.wallets.seller.ownerNyxUserId,
          mobileDeliveryCount: 0,
          approvalDigest: "e".repeat(64)
        })),
        send,
        reconcile,
        observeConfirmedEffect: vi.fn(async () => { throw new Error("not used"); })
      };
      const readiness = {
        evaluate: vi.fn(async () => ({
          status: "READY" as const,
          checkedAt: "2026-08-14T00:00:00.000Z",
          expiresAt: "2030-01-01T00:00:00.000Z",
          walletRole: "seller" as const,
          walletAddress: plan.wallets.seller.address,
          ownerNyxUserId: plan.wallets.seller.ownerNyxUserId,
          chainId: "AELF" as const,
          domain: "TOKEN" as const,
          valueRaw: "0",
          newAllowanceRaw: "0",
          feeReserveRaw: "1",
          contractSetHash: plan.contractSetHashes.AELF,
          descriptorHash: plan.descriptorHashes.TOKEN,
          predecessorBindings: [],
          observedStateDigest: "d".repeat(64),
          prepareFacts: fixturePrepareFacts(plan, plan.steps[0]!)
        }))
      };
      const repository = memoryRepository();
      const runner = new FixtureRunnerService({
        gateway,
        readiness,
        repository,
        clock: { now: () => new Date("2026-08-14T00:00:00.000Z") }
      });

      await expect(runner.run({ plan, execute: true })).resolves.toMatchObject({
        mode: "STOPPED",
        stopCode: `${uncertainStatus}_RECONCILIATION`
      });
      await expect(runner.run({ plan, execute: true })).resolves.toMatchObject({
        mode: "STOPPED",
        stopCode: `${uncertainStatus}_RECONCILIATION`
      });

      expect(prepare).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledWith(
        { prepareId: "prepare-ft-seed-payment" },
        { signal: expect.any(AbortSignal) }
      );
      expect(reconcile).toHaveBeenCalledTimes(2);
      expect(activeDomain).toBeNull();
    }
  );

  it("stops above the chain cap before prepare and leaves no reservation", async () => {
    const plan = parseReviewedFixturePlan(reviewedPlanSource());
    const prepare = vi.fn<FixtureGatewayBoundary["prepare"]>(async () => {
      throw new Error("must not prepare");
    });
    const repository = memoryRepository();
    const runner = new FixtureRunnerService({
      gateway: disabledGateway({ prepare }),
      readiness: {
        evaluate: vi.fn(async ({ step, checkedAt }: {
          readonly step: FixturePlanStep;
          readonly checkedAt: string;
        }) => ({
          status: "READY" as const,
          checkedAt,
          expiresAt: step.expiresAt,
          walletRole: step.walletRole,
          walletAddress: plan.wallets[step.walletRole].address,
          ownerNyxUserId: plan.wallets[step.walletRole].ownerNyxUserId,
          chainId: step.chainId,
          domain: step.domain,
          valueRaw: (BigInt(FIXTURE_AELF_CAP_RAW) + 1n).toString(),
          newAllowanceRaw: "0",
          feeReserveRaw: "0",
          contractSetHash: plan.contractSetHashes[step.chainId],
          descriptorHash: plan.descriptorHashes[step.domain],
          predecessorBindings: [],
          observedStateDigest: "d".repeat(64),
          prepareFacts: fixturePrepareFacts(plan, plan.steps[0]!)
        }))
      },
      repository,
      clock: { now: () => new Date("2026-08-14T00:00:00.000Z") }
    });

    await expect(runner.run({ plan, execute: true })).resolves.toMatchObject({
      mode: "STOPPED",
      stopCode: "CAP_EXCEEDED"
    });
    expect(prepare).not.toHaveBeenCalled();
    expect((await repository.load())?.exposures.AELF.reservations).toEqual([]);
  });

  it("persists the fresh readiness exposure unchanged before prepare", async () => {
    const plan = parseReviewedFixturePlan(reviewedPlanSource());
    const consumer = plan.steps[1]!;
    const initialLedger = ledgerWithConfirmedFirstStep(plan);
    const repository = memoryRepository(initialLedger);
    const confirmed = initialLedger.steps[0]!;
    const confirmation = initialLedger.exposures.AELF.confirmations[0]!;
    const gateway = operationalGateway(plan, {
      findIntent: vi.fn(async ({ idempotencyKey }) => idempotencyKey === confirmed.idempotencyKey
        ? {
            status: "CONFIRMED" as const,
            operation: confirmed.operation,
            preparePath: confirmed.preparePath,
            prepareId: confirmed.prepareId!,
            previewDigest: confirmed.previewDigest!,
            persistedIntentPayloadHash: confirmed.persistedIntentPayloadHash!,
            workflowId: confirmed.resolvedWorkflowId!,
            idempotencyKey: confirmed.idempotencyKey,
            approvalDigest: confirmed.approvalDigest!,
            signedCount: 1,
            broadcastCount: 1,
            effectCount: 1,
            transactionId: confirmed.publicObservation!.transactionId
          }
        : { status: "NOT_FOUND" as const }),
      observeConfirmedEffect: vi.fn(async () => ({
        prepareId: confirmed.prepareId!,
        stepId: confirmed.stepId,
        transactionId: confirmed.publicObservation!.transactionId,
        observedStateDigest: confirmed.publicObservation!.observedStateDigest,
        publicNodeConfirmed: true as const,
        confirmedExposure: {
          valueRaw: confirmation.valueRaw,
          newAllowanceRaw: confirmation.newAllowanceRaw,
          feeReserveRaw: confirmation.feeReserveRaw
        },
        observation: confirmed.publicObservation!
      }))
    });
    const readinessValues = {
      valueRaw: "101",
      newAllowanceRaw: "202",
      feeReserveRaw: "303"
    } as const;
    const evaluate = vi.fn(async ({ step, checkedAt, predecessorProjection }) => readyResult(
      plan,
      step,
      checkedAt,
      { ...readinessValues, predecessorBindings: predecessorProjection }
    ));
    const runner = new FixtureRunnerService({
      gateway,
      readiness: { evaluate },
      repository,
      clock: { now: () => new Date("2026-08-14T00:00:00.000Z") },
      failpoint: (point, step) => {
        if (point === "BEFORE_PREPARE" && step.stepId === consumer.stepId) {
          throw new Error("stop after reservation");
        }
      }
    });

    await expect(runner.run({ plan, execute: true })).resolves.toMatchObject({
      mode: "STOPPED",
      stopCode: "RUNNER_ERROR"
    });
    const reservation = (await repository.load())?.exposures.AELF.reservations.find(
      ({ stepId }) => stepId === consumer.stepId
    );
    expect(reservation).toMatchObject(readinessValues);
    expect(evaluate).toHaveBeenCalledTimes(2);
    for (const [request] of evaluate.mock.calls) {
      expect(request).toMatchObject({
        phase: "PREPARE_FRONTIER",
        predecessorProjection: [{
          stepId: confirmed.stepId,
          effectDigest: confirmed.publicObservation!.effectDigest,
          stateDigest: confirmed.publicObservation!.observedStateDigest
        }]
      });
    }
    expect(gateway.prepare).not.toHaveBeenCalled();
    expect(gateway.approveLocal).not.toHaveBeenCalled();
    expect(gateway.send).not.toHaveBeenCalled();
  });

  it.each([
    ["missing", "LISTING_DRIFT", (state: RunnerNftListingState) => { state.chainListings = []; }],
    ["seller", "LISTING_DRIFT", (state: RunnerNftListingState) => {
      state.chainListings[0]!.owner = `o${"C".repeat(49)}`;
    }],
    ["price", "LISTING_DRIFT", (state: RunnerNftListingState) => {
      state.chainListings[0]!.price.amount = "100001";
    }],
    ["quantity", "LISTING_DRIFT", (state: RunnerNftListingState) => {
      state.chainListings[0]!.quantity = "2";
    }],
    ["expiry window", "ACTIVE_WINDOW_DRIFT", (state: RunnerNftListingState) => {
      state.chainListings[0]!.duration = runnerNftListingDuration("2026-08-13T00:00:00.000Z");
    }],
    ["provider missing ID", "ENDPOINT", (state: RunnerNftListingState) => {
      delete state.providerMarket.listingId;
    }],
    ["provider wrong ID", "LISTING_DRIFT", (state: RunnerNftListingState) => {
      state.providerMarket.listingId = "provider-listing-replaced";
    }],
    ["provider price", "LISTING_DRIFT", (state: RunnerNftListingState) => {
      state.providerMarket.priceRaw = "100001";
    }],
    ["provider missing atomic price", "ENDPOINT", (state: RunnerNftListingState) => {
      delete state.providerMarket.priceRaw;
    }],
    ["NFT token decimals", "LISTING_DRIFT", (state: RunnerNftListingState) => {
      state.tokenDecimals.item = 1;
    }],
    ["payment token decimals", "LISTING_DRIFT", (state: RunnerNftListingState) => {
      state.tokenDecimals.payment = 7;
    }],
    ["protobuf timestamp overflow", "ENDPOINT", (state: RunnerNftListingState) => {
      state.chainListings[0]!.duration.startTime = {
        seconds: "8640000000000",
        nanos: 999_999_999
      };
    }]
  ] as const)(
    "NFT-BUY runner listing %s drift stops with zero prepare sign send broadcast",
    async (_drift, stopCode, mutate) => {
      const harness = await nftBuyRunnerHarness({ mutate });

      await expect(harness.runner.run({ plan: harness.plan, execute: true })).resolves.toMatchObject({
        mode: "STOPPED",
        stopCode
      });
      expect(harness.counters).toEqual({ prepare: 0, sign: 0, send: 0, broadcast: 0 });
      expect(harness.listingReads()).toBe(1);
    }
  );

  it("NFT-BUY runner listing final-read ID drift stops with zero prepare sign send broadcast", async () => {
    const harness = await nftBuyRunnerHarness({
      mutateBeforeRead(state, readCount) {
        if (readCount === 2) state.providerMarket.listingId = "provider-listing-replaced";
      }
    });

    await expect(harness.runner.run({ plan: harness.plan, execute: true })).resolves.toMatchObject({
      mode: "STOPPED",
      stopCode: "PREDECESSOR_OR_READINESS_DRIFT"
    });
    expect(harness.counters).toEqual({ prepare: 0, sign: 0, send: 0, broadcast: 0 });
    expect(harness.listingReads()).toBe(2);
  });

  it("accepts an independently persisted production payload hash after binding the resolved request", async () => {
    const plan = parseReviewedFixturePlan(reviewedPlanSource());
    const productionPayloadHash = "0".repeat(64);
    const gateway = operationalGateway(plan, {
      prepare: vi.fn(async (input: FixturePrepareRequest) => ({
        prepareId: `prepare-${input.stepId.toLowerCase()}`,
        previewDigest: "f".repeat(64),
        operation: input.operation,
        preparePath: input.preparePath,
        persistedIntentPayloadHash: productionPayloadHash,
        workflowId: input.expectedWorkflowId ?? `actual-${input.logicalWorkflowId}`,
        idempotencyKey: input.idempotencyKey
      })),
      approveLocal: vi.fn(async () => ({
        status: "REJECTED" as const,
        provider: "LOCAL" as const,
        durable: true,
        decisionOwner: plan.wallets.seller.ownerNyxUserId,
        mobileDeliveryCount: 0
      }))
    });
    const repository = memoryRepository();
    const runner = new FixtureRunnerService({
      gateway,
      readiness: {
        evaluate: vi.fn(async ({ step, checkedAt }) => readyResult(plan, step, checkedAt))
      },
      repository,
      clock: { now: () => new Date("2026-08-14T00:00:00.000Z") }
    });

    await expect(runner.run({ plan, execute: true })).resolves.toMatchObject({
      mode: "STOPPED",
      stopCode: "LOCAL_APPROVAL_INVALID"
    });
    expect(gateway.prepare).toHaveBeenCalledTimes(1);
    expect(gateway.approveLocal).toHaveBeenCalledTimes(1);
    expect(gateway.send).not.toHaveBeenCalled();
    const first = (await repository.load())?.steps[0];
    expect(first).toMatchObject({ state: "PREPARED", persistedIntentPayloadHash: productionPayloadHash });
    expect(first?.resolvedRequestHash).toMatch(/^[0-9a-f]{64}$/u);
    expect(first?.resolvedRequestHash).not.toBe(productionPayloadHash);
  });

  it("accepts and recovers the real persisted Token intent hash without equating it to the resolved request hash", async () => {
    const plan = parseReviewedFixturePlan(reviewedPlanSource("2026-08-14T00:05:00.000Z"));
    const database = await bootstrapDatabase({ filename: ":memory:" });
    const bundle = createSqliteRepositoryBundle(database, { closeClient: true });
    const repository = memoryRepository();
    let activeDomain: FixtureDomain | null = null;
    let sequence = 0;
    let productionPreviewPayloadHash: string | undefined;
    const prepare = vi.fn<FixtureGatewayBoundary["prepare"]>(async (input) => {
      const prepared = await tokenService.prepareSeedPurchase(
        fixtureIdentity(),
        input.body as unknown as PrepareTokenSeedPurchaseInput
      );
      const persisted = await bundle.txIntentRepository.getPersistedByOwner(
        plan.wallets.seller.ownerNyxUserId,
        prepared.prepareId
      );
      if (
        persisted === undefined || persisted.workflowId === undefined || persisted.workflowId === null ||
        persisted.idempotencyKey === undefined || persisted.idempotencyKey === null
      ) throw new Error("Production Token intent was not durably persisted");
      productionPreviewPayloadHash = prepared.preview.payloadHash;
      return {
        prepareId: persisted.id,
        previewDigest: productionPreviewDigest(persisted.id, persisted.payloadHash),
        operation: persisted.operation,
        preparePath: "/tokens/seeds/purchase/prepare",
        persistedIntentPayloadHash: persisted.payloadHash,
        workflowId: persisted.workflowId,
        idempotencyKey: persisted.idempotencyKey
      };
    });
    const gateway: FixtureGatewayBoundary = {
      readPosture: vi.fn(async () => ({
        writeMode: activeDomain === null ? "disabled" as const : "enabled" as const,
        enabledDomains: activeDomain === null ? [] : [activeDomain],
        approvalProvider: activeDomain === null ? "NYXID" as const : "LOCAL" as const,
        mobileDeliveryCount: 0
      })),
      setActiveDomain: vi.fn(async (domain) => { activeDomain = domain; }),
      findIntent: vi.fn(async (input) => {
        const persisted = await bundle.txIntentRepository.findByIdempotencyKey(
          plan.wallets.seller.ownerNyxUserId,
          input.idempotencyKey
        );
        if (persisted === undefined) return { status: "NOT_FOUND" as const };
        if (
          persisted.workflowId === undefined || persisted.workflowId === null ||
          persisted.idempotencyKey === undefined || persisted.idempotencyKey === null
        ) throw new Error("Recovered Token intent lost immutable identity");
        return {
          status: "PREPARED" as const,
          prepareId: persisted.id,
          previewDigest: productionPreviewDigest(persisted.id, persisted.payloadHash),
          operation: persisted.operation,
          preparePath: "/tokens/seeds/purchase/prepare",
          persistedIntentPayloadHash: persisted.payloadHash,
          workflowId: persisted.workflowId,
          idempotencyKey: persisted.idempotencyKey,
          signedCount: 0,
          broadcastCount: 0,
          effectCount: 0
        };
      }),
      prepare,
      approveLocal: vi.fn(async () => ({
        status: "REJECTED" as const,
        provider: "LOCAL" as const,
        durable: true,
        decisionOwner: plan.wallets.seller.ownerNyxUserId,
        mobileDeliveryCount: 0
      })),
      send: vi.fn(async () => { throw new Error("inert production sender must not run"); }),
      reconcile: vi.fn(async () => { throw new Error("inert production reconciler must not run"); }),
      observeConfirmedEffect: vi.fn(async () => { throw new Error("inert production observer must not run"); })
    };
    const tokenService = new TokenLifecycleService({
      config: productionTokenConfig(),
      walletRepository: bundle.walletRepository,
      txIntentRepository: bundle.txIntentRepository,
      txDispatchRepository: bundle.txDispatchRepository,
      approvalEventRepository: bundle.approvalEventRepository,
      domainIntentService: new DomainIntentService(bundle.unitOfWork, {
        now: () => new Date("2026-08-14T00:00:00.000Z"),
        createId: (prefix) => `${prefix}_fixture_production_${++sequence}`
      }),
      quoteReader: {
        getTokenSeedQuote: vi.fn(async () => productionTokenQuote(plan))
      },
      chainReader: productionTokenChainReader(),
      budgetAuthorizer: {
        getAuthorization: vi.fn(async () => ({
          authorizationId: "budget-ft-seed-payment-approve",
          ownerNyxUserId: plan.wallets.seller.ownerNyxUserId,
          walletId: plan.wallets.seller.walletId,
          status: "APPROVED" as const,
          quoteId: "1".repeat(64),
          contractSetHash: plan.contractSetHashes.AELF,
          paymentAmount: "2",
          approvedCap: "4.75",
          projectedExposure: "2.5",
          expectedFee: "0.01",
          reserve: "0.01",
          expectedPrerequisiteCount: 1,
          expiresAt: plan.steps[0]!.expiresAt
        }))
      },
      isGlobalWriteEnabled: () => true,
      sender: { dispatch: vi.fn(async () => { throw new Error("inert production sender must not run"); }) },
      maxIssueAmount: "100000000000"
    }, {
      now: () => new Date("2026-08-14T00:00:00.000Z"),
      workflowIdFactory: () => "production-token-workflow"
    });

    try {
      await bundle.walletRepository.create({
        id: plan.wallets.seller.walletId,
        ownerNyxUserId: plan.wallets.seller.ownerNyxUserId,
        walletType: "EOA",
        baseAddress: plan.wallets.seller.address,
        aelfAddress: `ELF_${plan.wallets.seller.address}_AELF`,
        tdvvAddress: `ELF_${plan.wallets.seller.address}_tDVV`,
        storageRef: "fixture-production-wallet-ref",
        active: true,
        createdAt: "2026-08-14T00:00:00.000Z"
      });
      const readiness = {
        evaluate: vi.fn(async ({ step, checkedAt }) => readyResult(plan, step, checkedAt))
      } satisfies FixtureReadinessBoundary;
      const runner = new FixtureRunnerService({
        gateway,
        readiness,
        repository,
        clock: { now: () => new Date("2026-08-14T00:00:00.000Z") }
      });

      await expect(runner.run({ plan, execute: true })).resolves.toMatchObject({
        mode: "STOPPED",
        stopCode: "LOCAL_APPROVAL_INVALID"
      });
      const preparedStep = (await repository.load())?.steps[0];
      expect(preparedStep).toMatchObject({
        state: "PREPARED",
        persistedIntentPayloadHash: productionPreviewPayloadHash
      });
      expect(preparedStep?.resolvedRequestHash).toMatch(/^[0-9a-f]{64}$/u);
      expect(productionPreviewPayloadHash).toMatch(/^[0-9a-f]{64}$/u);
      expect(preparedStep?.resolvedRequestHash).not.toBe(productionPreviewPayloadHash);

      await expect(runner.run({ plan, execute: true })).resolves.toMatchObject({
        mode: "STOPPED",
        stopCode: "LOCAL_APPROVAL_INVALID"
      });
      expect(gateway.findIntent).toHaveBeenLastCalledWith(
        expect.objectContaining({ resolvedRequestHash: preparedStep?.resolvedRequestHash }),
        { signal: expect.any(AbortSignal) }
      );
      const recoveredStep = (await repository.load())?.steps[0];
      if (recoveredStep === undefined) throw new Error("Recovered fixture step was not persisted");
      for (const [field, value] of [
        ["resolvedRequestHash", "e".repeat(64)],
        ["persistedIntentPayloadHash", "f".repeat(64)]
      ] as const) {
        const sourceLedger = structuredClone(await repository.load())!;
        const first = sourceLedger.steps[0]!;
        const driftedLedger: PrivateFixtureLedger = Object.freeze({
          ...sourceLedger,
          steps: Object.freeze([
            Object.freeze({ ...first, [field]: value }),
            ...sourceLedger.steps.slice(1)
          ])
        });
        const driftedRunner = new FixtureRunnerService({
          gateway,
          readiness,
          repository: memoryRepository(driftedLedger),
          clock: { now: () => new Date("2026-08-14T00:00:00.000Z") }
        });
        await expect(driftedRunner.run({ plan, execute: true }), field).resolves.toMatchObject({
          mode: "STOPPED",
          stopCode: "IMMUTABLE_INTENT_DRIFT"
        });
      }
      expect(prepare).toHaveBeenCalledTimes(1);
      expect(gateway.send).not.toHaveBeenCalled();
      expect(gateway.reconcile).not.toHaveBeenCalled();
    } finally {
      await bundle.close();
    }
  });

  it("rejects when the final disabled-posture ledger snapshot cannot be persisted", async () => {
    const plan = parseReviewedFixturePlan(reviewedPlanSource());
    let ledger: PrivateFixtureLedger | undefined;
    const repository: FixtureLedgerRepository = {
      load: async () => ledger,
      create: async (value) => {
        ledger = structuredClone(value);
      },
      save: async (value) => {
        if (value.postureChecks.exitDisabled) throw new Error("terminal ledger persistence failed");
        ledger = structuredClone(value);
      }
    };
    const gateway = {
      readPosture: vi.fn(async () => ({
        writeMode: "disabled" as const,
        enabledDomains: [],
        approvalProvider: "NYXID" as const,
        mobileDeliveryCount: 0
      })),
      setActiveDomain: vi.fn(async () => undefined),
      findIntent: vi.fn(async () => ({ status: "NOT_FOUND" as const })),
      prepare: vi.fn(async () => { throw new Error("not used"); }),
      approveLocal: vi.fn(async () => { throw new Error("not used"); }),
      send: vi.fn(async () => { throw new Error("not used"); }),
      reconcile: vi.fn(async () => ({
        status: "PENDING" as const,
        signedCount: 0,
        broadcastCount: 0,
        effectCount: 0
      })),
      observeConfirmedEffect: vi.fn(async () => { throw new Error("not used"); })
    };
    const runner = new FixtureRunnerService({
      gateway,
      readiness: { evaluate: vi.fn(async () => ({ status: "BLOCKED" as const, blockerCode: "ENDPOINT" as const })) },
      repository,
      clock: { now: () => new Date("2026-08-14T00:00:00.000Z") }
    });

    await expect(runner.run({ plan, execute: false })).rejects.toThrow("terminal ledger persistence failed");
    expect(gateway.prepare).not.toHaveBeenCalled();
    expect(gateway.send).not.toHaveBeenCalled();
  });

  it("stops an expired reviewed step even when runtime facts advertise a later expiry", async () => {
    const plan = parseReviewedFixturePlan(reviewedPlanSource("2026-08-14T00:00:00.000Z"));
    const prepare = vi.fn<FixtureGatewayBoundary["prepare"]>(async () => {
      throw new Error("expired plan must not prepare");
    });
    const repository = memoryRepository();
    const runner = new FixtureRunnerService({
      gateway: disabledGateway({ prepare }),
      readiness: {
        evaluate: vi.fn(async ({ step, checkedAt }) => readyResult(plan, step, checkedAt, {
          expiresAt: "2030-01-01T00:00:00.000Z"
        }))
      },
      repository,
      clock: { now: () => new Date("2026-08-14T00:00:00.000Z") }
    });

    await expect(runner.run({ plan, execute: true })).resolves.toMatchObject({
      mode: "STOPPED",
      stopCode: "FRESHNESS_EXPIRED"
    });
    expect(prepare).not.toHaveBeenCalled();
    expect((await repository.load())?.exposures.AELF.reservations).toEqual([]);
  });

  it("rejects an expiry extension between the two immediate readiness reads", async () => {
    const plan = parseReviewedFixturePlan(reviewedPlanSource());
    const prepare = vi.fn<FixtureGatewayBoundary["prepare"]>(async () => {
      throw new Error("drifting expiry must not prepare");
    });
    const gateway = operationalGateway(plan, { prepare });
    const repository = memoryRepository();
    let readCount = 0;
    const runner = new FixtureRunnerService({
      gateway,
      readiness: {
        evaluate: vi.fn(async ({ step, checkedAt }) => {
          readCount += 1;
          return readyResult(plan, step, checkedAt, {
            expiresAt: readCount === 1
              ? "2029-12-31T23:58:00.000Z"
              : "2029-12-31T23:59:00.000Z"
          });
        })
      },
      repository,
      clock: { now: () => new Date("2026-08-14T00:00:00.000Z") }
    });

    await expect(runner.run({ plan, execute: true })).resolves.toMatchObject({
      mode: "STOPPED",
      stopCode: "PREDECESSOR_OR_READINESS_DRIFT"
    });
    expect(readCount).toBe(2);
    expect(prepare).not.toHaveBeenCalled();
    expect(gateway.setActiveDomain).toHaveBeenCalledWith(null, { signal: expect.any(AbortSignal) });
    expect((await repository.load())?.exposures.AELF.reservations).toEqual([]);
  });
});

describe("fixture read-only preflight", () => {
  it("rejects a fabricated DEFERRED result for a predecessor-free step", async () => {
    const plan = parseReviewedFixturePlan(reviewedPlanSource());
    const gateway = operationalGateway(plan);
    const forecast = forecastBoundary(plan, () => ({
      valueRaw: "0",
      newAllowanceRaw: "0",
      feeReserveRaw: "0"
    }));
    const runner = new FixtureRunnerService({
      gateway,
      readiness: {
        evaluate: vi.fn(async ({ step }) => ({
          status: "DEFERRED" as const,
          reason: "PREDECESSOR_UNCONFIRMED" as const,
          predecessorStepIds: step.predecessorStepIds
        }))
      },
      exposureForecast: forecast,
      repository: memoryRepository(),
      clock: { now: () => new Date("2026-08-14T00:00:00.000Z") }
    });

    await expect(runner.run({ plan, execute: false })).resolves.toMatchObject({
      mode: "STOPPED",
      stopCode: "READINESS_DRIFT"
    });
    expect(forecast.forecast).not.toHaveBeenCalled();
    assertZeroPreflightWrites(gateway);
  });

  it("defers future predecessor-bound readiness while forecasting every closed step", async () => {
    const plan = parseReviewedFixturePlan(reviewedPlanSource());
    const gateway = operationalGateway(plan);
    const evaluate = vi.fn(async (request: {
      readonly step: FixturePlanStep;
      readonly checkedAt: string;
      readonly phase?: string;
      readonly predecessorProjection?: readonly unknown[];
    }) => {
      if (request.step.predecessorStepIds.length > 0) {
        return {
          status: "DEFERRED" as const,
          reason: "PREDECESSOR_UNCONFIRMED" as const,
          predecessorStepIds: request.step.predecessorStepIds
        };
      }
      return readyResult(plan, request.step, request.checkedAt, { predecessorBindings: [] });
    });
    const forecast = vi.fn(async ({ step }: { readonly step: FixturePlanStep }) => ({
      status: "FORECAST" as const,
      stepId: step.stepId,
      chainId: step.chainId,
      checkedAt: "2026-08-14T00:00:00.000Z",
      expiresAt: step.expiresAt,
      valueRaw: "0",
      newAllowanceRaw: "0",
      feeReserveRaw: "1"
    }));
    const runner = new FixtureRunnerService({
      gateway,
      readiness: { evaluate },
      exposureForecast: { forecast },
      repository: memoryRepository(),
      clock: { now: () => new Date("2026-08-14T00:00:00.000Z") }
    });

    await expect(runner.run({ plan, execute: false })).resolves.toMatchObject({
      mode: "PREFLIGHT",
      exitCode: 0
    });
    expect(evaluate).toHaveBeenCalledTimes(FIXTURE_STEP_CATALOG.length);
    expect(forecast).toHaveBeenCalledTimes(FIXTURE_STEP_CATALOG.length);
    for (const [request] of evaluate.mock.calls) {
      expect(request.phase).toBe("PREFLIGHT");
      expect(request.predecessorProjection).toEqual([]);
    }
    assertZeroPreflightWrites(gateway);
  });

  it.each([
    ["quote", "QUOTE_DRIFT"],
    ["identity", "IDENTITY_DRIFT"],
    ["descriptor", "DESCRIPTOR_DRIFT"]
  ] as const)("returns the typed %s blocker with zero write calls", async (_label, blockerCode) => {
    const plan = parseReviewedFixturePlan(reviewedPlanSource());
    const gateway = operationalGateway(plan);
    const repository = memoryRepository();
    const runner = new FixtureRunnerService({
      gateway,
      readiness: { evaluate: vi.fn(async () => ({ status: "BLOCKED" as const, blockerCode })) },
      repository,
      clock: { now: () => new Date("2026-08-14T00:00:00.000Z") }
    });

    await expect(runner.run({ plan, execute: false })).resolves.toMatchObject({
      mode: "STOPPED",
      exitCode: 1,
      stopCode: blockerCode
    });
    assertZeroPreflightWrites(gateway);
  });

  it("checks projected exposure and stops above cap without any write", async () => {
    const plan = parseReviewedFixturePlan(reviewedPlanSource());
    const gateway = operationalGateway(plan);
    const runner = new FixtureRunnerService({
      gateway,
      readiness: {
        evaluate: vi.fn(async ({ step, checkedAt }) => readyResult(plan, step, checkedAt, {
          valueRaw: step.stepId === plan.steps[0]!.stepId
            ? (BigInt(FIXTURE_AELF_CAP_RAW) + 1n).toString()
            : "0",
          feeReserveRaw: "0"
        }))
      },
      exposureForecast: forecastBoundary(plan, (step) => ({
        valueRaw: step.stepId === plan.steps[0]!.stepId
          ? (BigInt(FIXTURE_AELF_CAP_RAW) + 1n).toString()
          : "0",
        newAllowanceRaw: "0",
        feeReserveRaw: "0"
      })),
      repository: memoryRepository(),
      clock: { now: () => new Date("2026-08-14T00:00:00.000Z") }
    });

    await expect(runner.run({ plan, execute: false })).resolves.toMatchObject({
      mode: "STOPPED",
      stopCode: "CAP_EXCEEDED"
    });
    assertZeroPreflightWrites(gateway);
  });

  it("does not double-count exact zero-current allowances and their later ELF spend", async () => {
    const plan = parseReviewedFixturePlan(reviewedPlanSource());
    const gateway = operationalGateway(plan);
    const aelfFeeReservePerStep = 8_125_000n;
    const tdvvFeeReservePerStep = 1_000_000n;
    const aelfSteps = plan.steps.filter(({ chainId }) => chainId === "AELF");
    const tdvvSteps = plan.steps.filter(({ chainId }) => chainId === "tDVV");
    expect(aelfSteps).toHaveLength(6);
    expect(tdvvSteps).toHaveLength(12);
    expect(
      aelfFeeReservePerStep * BigInt(aelfSteps.length) +
      tdvvFeeReservePerStep * BigInt(tdvvSteps.length)
    ).toBe(60_750_000n);

    const exposureForStep = (step: FixturePlanStep) => {
        const isSeedPaymentApproval =
          step.operation === "TOKEN_SEED_PAYMENT_APPROVE" ||
          step.operation === "NFT_SEED_PAYMENT_APPROVE";
        const isSeedPurchase = step.operation === "TOKEN_SEED_PURCHASE";
        const isNftBuyApproval = step.operation === "NFT_BUY_APPROVE";
        const isNftBuy = step.operation === "NFT_BUY";
        return {
          valueRaw: isSeedPurchase ? "200000000" : isNftBuy ? "100000" : "0",
          newAllowanceRaw: isSeedPaymentApproval
            ? "200000000"
            : isNftBuyApproval
              ? "100000"
              : "0",
          feeReserveRaw: (step.chainId === "AELF"
            ? aelfFeeReservePerStep
            : tdvvFeeReservePerStep).toString()
        };
    };
    const readiness = preflightReadiness(plan, exposureForStep);
    const runner = new FixtureRunnerService({
      gateway,
      readiness,
      exposureForecast: forecastBoundary(plan, exposureForStep),
      repository: memoryRepository(),
      clock: { now: () => new Date("2026-08-14T00:00:00.000Z") }
    });

    await expect(runner.run({ plan, execute: false })).resolves.toMatchObject({
      mode: "PREFLIGHT",
      exitCode: 0
    });
    expect(readiness.evaluate).toHaveBeenCalledTimes(FIXTURE_STEP_CATALOG.length);
    expect(gateway.findIntent).toHaveBeenCalledTimes(FIXTURE_STEP_CATALOG.length);
    assertZeroPreflightWrites(gateway);
  });

  it("counts one immediately adjacent exact allowance and consumer once at the cap", async () => {
    const plan = parseReviewedFixturePlan(reviewedPlanSource());
    const gateway = operationalGateway(plan);
    const approval = plan.steps[0]!;
    const consumer = plan.steps[1]!;
    const exposureForStep = (step: FixturePlanStep) => ({
        valueRaw: step.stepId === consumer.stepId ? FIXTURE_AELF_CAP_RAW : "0",
        newAllowanceRaw: step.stepId === approval.stepId ? FIXTURE_AELF_CAP_RAW : "0",
        feeReserveRaw: "0"
      });
    const readiness = preflightReadiness(plan, exposureForStep);
    const runner = new FixtureRunnerService({
      gateway,
      readiness,
      exposureForecast: forecastBoundary(plan, exposureForStep),
      repository: memoryRepository(),
      clock: { now: () => new Date("2026-08-14T00:00:00.000Z") }
    });

    await expect(runner.run({ plan, execute: false })).resolves.toMatchObject({
      mode: "PREFLIGHT",
      exitCode: 0
    });
    assertZeroPreflightWrites(gateway);
  });

  it("keeps every fee reserve when exact allowance netting crosses the cap", async () => {
    const plan = parseReviewedFixturePlan(reviewedPlanSource());
    const gateway = operationalGateway(plan);
    const approval = plan.steps[0]!;
    const consumer = plan.steps[1]!;
    const paymentRaw = (BigInt(FIXTURE_AELF_CAP_RAW) - 1n).toString();
    const exposureForStep = (step: FixturePlanStep) => ({
        valueRaw: step.stepId === consumer.stepId ? paymentRaw : "0",
        newAllowanceRaw: step.stepId === approval.stepId ? paymentRaw : "0",
        feeReserveRaw: step.stepId === consumer.stepId ? "2" : "0"
      });
    const readiness = preflightReadiness(plan, exposureForStep);
    const runner = new FixtureRunnerService({
      gateway,
      readiness,
      exposureForecast: forecastBoundary(plan, exposureForStep),
      repository: memoryRepository(),
      clock: { now: () => new Date("2026-08-14T00:00:00.000Z") }
    });

    await expect(runner.run({ plan, execute: false })).resolves.toMatchObject({
      mode: "STOPPED",
      stopCode: "CAP_EXCEEDED"
    });
    assertZeroPreflightWrites(gateway);
  });

  it("does not reuse a non-adjacent exact allowance for a second consumer", async () => {
    const parsed = parseReviewedFixturePlan(reviewedPlanSource());
    const approval = parsed.steps[0]!;
    const firstConsumer = parsed.steps[1]!;
    const secondConsumer = parsed.steps[2]!;
    const plan = planWithStep(parsed, secondConsumer.stepId, {
      operation: "TOKEN_SEED_PURCHASE",
      predecessorStepIds: [approval.stepId]
    });
    const gateway = operationalGateway(plan);
    const exposureForStep = (step: FixturePlanStep) => ({
        valueRaw: step.stepId === firstConsumer.stepId
          ? FIXTURE_AELF_CAP_RAW
          : step.stepId === secondConsumer.stepId ? "1" : "0",
        newAllowanceRaw: step.stepId === approval.stepId ? FIXTURE_AELF_CAP_RAW : "0",
        feeReserveRaw: "0"
      });
    const readiness = preflightReadiness(plan, exposureForStep);
    const runner = new FixtureRunnerService({
      gateway,
      readiness,
      exposureForecast: forecastBoundary(plan, exposureForStep),
      repository: memoryRepository(),
      clock: { now: () => new Date("2026-08-14T00:00:00.000Z") }
    });

    await expect(runner.run({ plan, execute: false })).resolves.toMatchObject({
      mode: "STOPPED",
      stopCode: "CAP_EXCEEDED"
    });
    assertZeroPreflightWrites(gateway);
  });

  it("does not net an adjacent allowance across operation, chain, or wallet-role mismatch", () => {
    const plan = parseReviewedFixturePlan(reviewedPlanSource());
    const approval = plan.steps[0]!;
    const consumer = plan.steps[1]!;
    const mismatches: readonly {
      readonly label: string;
      readonly approval: FixturePlanStep;
      readonly consumer: FixturePlanStep;
    }[] = [
      { label: "operation", approval: { ...approval, operation: "TOKEN_SEED_APPROVE" }, consumer },
      { label: "chain", approval, consumer: { ...consumer, chainId: "tDVV" } },
      { label: "wallet role", approval, consumer: { ...consumer, walletRole: "buyer" } }
    ];
    const approvalReadiness = { valueRaw: "0", newAllowanceRaw: "100", feeReserveRaw: "0" };
    const consumerReadiness = { valueRaw: "100", newAllowanceRaw: "0", feeReserveRaw: "7" };

    for (const mismatch of mismatches) {
      expect(projectFixturePreflightExposure({
        adjacentApprovalStep: mismatch.approval,
        adjacentApprovalReadiness: approvalReadiness,
        consumerStep: mismatch.consumer,
        consumerReadiness,
        approvalAlreadyConsumed: false
      }), mismatch.label).toEqual({ exposure: consumerReadiness });
    }
  });

  it("reports a pending immutable workflow before any write", async () => {
    const plan = parseReviewedFixturePlan(reviewedPlanSource());
    const first = plan.steps[0]!;
    const gateway = operationalGateway(plan, {
      findIntent: vi.fn(async ({ logicalWorkflowId }) => logicalWorkflowId === first.workflowId
        ? {
            status: "PENDING" as const,
            operation: first.operation,
            prepareId: "prepare-preflight-pending",
            previewDigest: "f".repeat(64),
            approvalDigest: "e".repeat(64),
            preparePath: first.preparePath,
            persistedIntentPayloadHash: "d".repeat(64),
            workflowId: first.workflowId,
            idempotencyKey: first.idempotencyKey,
            signedCount: 1,
            broadcastCount: 1,
            effectCount: 0
          }
        : { status: "NOT_FOUND" as const })
    });
    const readiness: FixtureReadinessBoundary = {
      evaluate: vi.fn(async ({ step, checkedAt }) => readyResult(plan, step, checkedAt))
    };
    const runner = new FixtureRunnerService({
      gateway,
      readiness,
      repository: memoryRepository(),
      clock: { now: () => new Date("2026-08-14T00:00:00.000Z") }
    });

    await expect(runner.run({ plan, execute: false })).resolves.toMatchObject({
      mode: "STOPPED",
      stopCode: "TRANSACTION_UNCERTAIN"
    });
    expect(readiness.evaluate).not.toHaveBeenCalled();
    assertZeroPreflightWrites(gateway);
  });

  it("returns READY only after every closed step and both cap ledgers are projected", async () => {
    const plan = parseReviewedFixturePlan(reviewedPlanSource());
    const gateway = operationalGateway(plan);
    const evaluatedChains: FixturePlanStep["chainId"][] = [];
    const exposureForStep = (step: FixturePlanStep) => {
        evaluatedChains.push(step.chainId);
        return {
          valueRaw: step.chainId === "AELF" ? "1000" : "100",
          newAllowanceRaw: "0",
          feeReserveRaw: "0"
        };
    };
    const readiness = preflightReadiness(plan, () => ({
      valueRaw: "0",
      newAllowanceRaw: "0",
      feeReserveRaw: "0"
    }));
    const runner = new FixtureRunnerService({
      gateway,
      readiness,
      exposureForecast: forecastBoundary(plan, exposureForStep),
      repository: memoryRepository(),
      clock: { now: () => new Date("2026-08-14T00:00:00.000Z") }
    });

    await expect(runner.run({ plan, execute: false })).resolves.toMatchObject({
      mode: "PREFLIGHT",
      exitCode: 0
    });
    expect(readiness.evaluate).toHaveBeenCalledTimes(FIXTURE_STEP_CATALOG.length);
    expect(gateway.findIntent).toHaveBeenCalledTimes(FIXTURE_STEP_CATALOG.length);
    expect(new Set(evaluatedChains)).toEqual(new Set(["AELF", "tDVV"]));
    assertZeroPreflightWrites(gateway);
  });
});

describe("fixture Gateway timeout boundary", () => {
  it.each([
    ["posture", "GATEWAY_POSTURE_TIMEOUT", "PLANNED"],
    ["prepare", "GATEWAY_PREPARE_TIMEOUT", "READINESS"],
    ["send", "GATEWAY_SEND_TIMEOUT", "APPROVED"],
    ["reconcile", "GATEWAY_RECONCILE_TIMEOUT", "SENT"]
  ] as const)("bounds %s and preserves the durable hold state", async (boundary, stopCode, expectedState) => {
    const plan = parseReviewedFixturePlan(reviewedPlanSource());
    const base = operationalGateway(plan);
    let postureReads = 0;
    let sent = false;
    const gateway = operationalGateway(plan, boundary === "posture"
      ? {
          readPosture: vi.fn(async () => {
            postureReads += 1;
            if (postureReads === 1) await delay(30);
            return await base.readPosture();
          })
        }
      : boundary === "prepare"
        ? { prepare: vi.fn(async (input) => { await delay(30); return await base.prepare(input); }) }
        : boundary === "send"
          ? { send: vi.fn(async (input) => { await delay(30); return await base.send(input); }) }
          : {
              prepare: vi.fn(async (input) => await base.prepare(input)),
              findIntent: vi.fn(async () => {
                if (!sent) return { status: "NOT_FOUND" as const };
                const first = plan.steps[0]!;
                const preparedInput = base.prepare.mock.calls[0]![0] as FixturePrepareRequest;
                return {
                  status: "SENT" as const,
                  operation: first.operation,
                  prepareId: "prepare-ft-seed-payment",
                  previewDigest: "f".repeat(64),
                  preparePath: preparedInput.preparePath,
                  persistedIntentPayloadHash: fixtureDigest({
                    path: preparedInput.preparePath,
                    body: preparedInput.body
                  }),
                  workflowId: `actual-${preparedInput.logicalWorkflowId}`,
                  idempotencyKey: first.idempotencyKey,
                  signedCount: 1,
                  broadcastCount: 1,
                  effectCount: 0
                };
              }),
              send: vi.fn(async (input) => {
                sent = true;
                return await base.send(input);
              }),
              reconcile: vi.fn(async (input) => { await delay(30); return await base.reconcile(input); })
            });
    const repository = memoryRepository();
    const runner = new FixtureRunnerService({
      gateway,
      readiness: { evaluate: vi.fn(async ({ step, checkedAt }) => readyResult(plan, step, checkedAt)) },
      repository,
      clock: { now: () => new Date("2026-08-14T00:00:00.000Z") },
      timeoutMs: 5
    });

    await expect(runner.run({ plan, execute: true })).resolves.toMatchObject({
      mode: "STOPPED",
      stopCode
    });
    expect((await repository.load())?.steps[0]?.state).toBe(expectedState);
    expect(gateway.send).toHaveBeenCalledTimes(boundary === "send" || boundary === "reconcile" ? 1 : 0);
  });

  it("bounds shutdown so a non-responsive disable call cannot hang exit", async () => {
    const plan = parseReviewedFixturePlan(reviewedPlanSource());
    const base = operationalGateway(plan);
    const gateway = operationalGateway(plan, {
      setActiveDomain: vi.fn(async (domain) => {
        if (domain === null) await delay(30);
        await base.setActiveDomain(domain);
      })
    });
    const runner = new FixtureRunnerService({
      gateway,
      readiness: { evaluate: vi.fn(async ({ step, checkedAt }) => readyResult(plan, step, checkedAt)) },
      repository: memoryRepository(),
      clock: { now: () => new Date("2026-08-14T00:00:00.000Z") },
      timeoutMs: 5
    });

    await expect(runner.run({ plan, execute: false })).resolves.toMatchObject({
      mode: "STOPPED",
      stopCode: "WRITE_SHUTDOWN_TIMEOUT"
    });
    assertZeroPreflightWrites(gateway);
  });
});

describe("fixture readiness boundary", () => {
  it("forecasts exposure through a bounded contract without predecessor or prepare facts", async () => {
    const plan = parseReviewedFixturePlan(reviewedPlanSource());
    const step = plan.steps[1]!;
    const read = vi.fn(async (context) => {
      expect(context).not.toHaveProperty("phase");
      expect(context).not.toHaveProperty("predecessorProjection");
      return {
        stepId: step.stepId,
        chainId: step.chainId,
        observedAt: context.checkedAt,
        expiresAt: step.expiresAt,
        valueRaw: "101",
        newAllowanceRaw: "202",
        feeReserveRaw: "303"
      };
    });
    const service = new FixtureExposureForecastService({ read });

    await expect(service.forecast({
      plan,
      step,
      checkedAt: "2026-08-14T00:00:00.000Z"
    })).resolves.toEqual({
      status: "FORECAST",
      stepId: step.stepId,
      chainId: step.chainId,
      checkedAt: "2026-08-14T00:00:00.000Z",
      expiresAt: step.expiresAt,
      valueRaw: "101",
      newAllowanceRaw: "202",
      feeReserveRaw: "303"
    });
    expect(read).toHaveBeenCalledWith(expect.objectContaining({
      timeoutMs: 15_000,
      signal: expect.any(AbortSignal)
    }));
  });

  it("returns DEFERRED without reading future predecessor-dependent facts", async () => {
    const plan = parseReviewedFixturePlan(reviewedPlanSource());
    const step = plan.steps[1]!;
    const read = vi.fn(async () => readyFacts(plan, step));
    const service = new FixtureReadinessService({ read });

    await expect(service.evaluate({
      plan,
      step,
      checkedAt: "2026-08-14T00:00:00.000Z",
      phase: "PREFLIGHT",
      predecessorProjection: []
    })).resolves.toEqual({
      status: "DEFERRED",
      reason: "PREDECESSOR_UNCONFIRMED",
      predecessorStepIds: step.predecessorStepIds
    });
    expect(read).not.toHaveBeenCalled();
  });

  it("exactly compares PREPARE frontier facts with the durable predecessor projection", async () => {
    const plan = parseReviewedFixturePlan(reviewedPlanSource());
    const step = plan.steps[1]!;
    const predecessorProjection = [{
      stepId: step.predecessorStepIds[0]!,
      effectDigest: "1".repeat(64),
      stateDigest: "2".repeat(64)
    }];
    const service = new FixtureReadinessService({
      read: vi.fn(async () => ({
        ...readyFacts(plan, step),
        predecessorBindings: [{
          ...predecessorProjection[0]!,
          stateDigest: "3".repeat(64)
        }]
      }))
    });

    await expect(service.evaluate({
      plan,
      step,
      checkedAt: "2026-08-14T00:00:00.000Z",
      phase: "PREPARE_FRONTIER",
      predecessorProjection
    })).resolves.toEqual({ status: "BLOCKED", blockerCode: "PREDECESSOR_DRIFT" });
  });

  it("returns one typed role blocker", async () => {
    const plan = parseReviewedFixturePlan(reviewedPlanSource());
    const step = plan.steps[0]!;
    const service = new FixtureReadinessService({
      read: vi.fn(async () => ({ ...readyFacts(plan, step), walletRole: "buyer" as const }))
    });

    await expect(service.evaluate({
      plan,
      step,
      checkedAt: "2026-08-14T00:00:00.000Z",
      phase: "PREPARE_FRONTIER",
      predecessorProjection: []
    })).resolves.toEqual({ status: "BLOCKED", blockerCode: "ROLE_MISMATCH" });
  });

  it("rejects a missing predecessor binding", async () => {
    const plan = parseReviewedFixturePlan(reviewedPlanSource());
    const step = plan.steps[1]!;
    const service = new FixtureReadinessService({
      read: vi.fn(async () => ({ ...readyFacts(plan, step), predecessorBindings: [] }))
    });

    await expect(service.evaluate({
      plan,
      step,
      checkedAt: "2026-08-14T00:00:00.000Z",
      phase: "PREPARE_FRONTIER",
      predecessorProjection: readyFacts(plan, step).predecessorBindings
    })).resolves.toEqual({ status: "BLOCKED", blockerCode: "PREDECESSOR_DRIFT" });
  });

  it("bounds an unavailable reader with an endpoint blocker", async () => {
    const plan = parseReviewedFixturePlan(reviewedPlanSource());
    const step = plan.steps[0]!;
    const service = new FixtureReadinessService({
      read: vi.fn(async () => await new Promise<FixtureReadinessFacts>(() => undefined))
    }, { timeoutMs: 1 });

    await expect(service.evaluate({
      plan,
      step,
      checkedAt: "2026-08-14T00:00:00.000Z",
      phase: "PREPARE_FRONTIER",
      predecessorProjection: []
    })).resolves.toEqual({ status: "BLOCKED", blockerCode: "ENDPOINT" });
  });

  it("binds runtime freshness to the reviewed step expiry", async () => {
    const plan = parseReviewedFixturePlan(reviewedPlanSource("2026-08-14T00:00:00.000Z"));
    const step = plan.steps[0]!;
    const service = new FixtureReadinessService({
      read: vi.fn(async () => ({
        ...readyFacts(plan, step),
        expiresAt: "2030-01-01T00:00:00.000Z"
      }))
    });

    await expect(service.evaluate({
      plan,
      step,
      checkedAt: "2026-08-14T00:00:00.000Z",
      phase: "PREPARE_FRONTIER",
      predecessorProjection: []
    })).resolves.toEqual({ status: "BLOCKED", blockerCode: "FRESHNESS_EXPIRED" });
  });
});

interface RunnerNftListingState {
  chainListings: Array<{
    symbol: string;
    owner: string;
    quantity: string;
    price: { symbol: string; amount: string };
    duration: ReturnType<typeof runnerNftListingDuration>;
  }>;
  providerMarket: {
    chainId: string;
    symbol: string;
    listingId?: string;
    seller: string;
    quantity: string;
    paymentSymbol: string;
    priceRaw?: string;
  };
  tokenDecimals: { item: number; payment: number };
}

async function nftBuyRunnerHarness(options: {
  readonly mutate?: (state: RunnerNftListingState) => void;
  readonly mutateBeforeRead?: (state: RunnerNftListingState, readCount: number) => void;
}) {
  const plan = parseReviewedFixturePlan(reviewedPlanSource());
  const root = await mkdtemp(join(tmpdir(), "fixture-nft-buy-runner-"));
  temporaryRoots.push(root);
  const feeFactsPath = join(root, "fixture-fee-facts.json");
  const observedAt = "2026-08-14T00:00:00.000Z";
  const expiresAt = "2026-08-14T01:00:00.000Z";
  await writeFile(feeFactsPath, `${JSON.stringify({
    schemaVersion: 1,
    facts: plan.steps.map((step, index) => ({
      runId: plan.runId,
      stepId: step.stepId,
      chainId: step.chainId,
      requestDigest: step.requestDigest,
      contractSetHash: plan.contractSetHashes[step.chainId],
      feeReserveRaw: String(101 + index),
      proofKind: "BOUNDED_RESERVE",
      observedAt,
      expiresAt
    }))
  })}\n`, { mode: 0o600 });
  const initialLedger = ledgerWithConfirmedStepsBefore(plan, "NFT-BUY");
  const repository = memoryRepository(initialLedger);
  const listingStart = "2026-08-14T00:00:00.000Z";
  const state: RunnerNftListingState = {
    chainListings: [{
      symbol: "NYXART-1",
      owner: plan.wallets.seller.address,
      quantity: "1",
      price: { symbol: "ELF", amount: "100000" },
      duration: runnerNftListingDuration(listingStart)
    }],
    providerMarket: {
      chainId: "tDVV",
      symbol: "NYXART-1",
      listingId: "provider-listing-18",
      seller: plan.wallets.seller.address,
      quantity: "1",
      paymentSymbol: "ELF",
      priceRaw: "100000"
    },
    tokenDecimals: { item: 0, payment: 8 }
  };
  options.mutate?.(state);
  let listingReadCount = 0;
  const injectGateway = vi.fn(async (
    method: "GET" | "POST",
    url: string,
    payload?: Readonly<Record<string, unknown>>
  ) => {
    if (method === "GET" && url === "/admin/operator-readiness") {
      return { statusCode: 200, body: { writeMode: "disabled" } };
    }
    if (method === "GET" && url.startsWith("/balances?")) {
      const query = new URL(url, "https://fixture.invalid").searchParams;
      return {
        statusCode: 200,
        body: {
          address: query.get("address") ?? "",
          symbol: query.get("symbol") ?? "ELF",
          rawAmount: "100000000000000"
        }
      };
    }
    if (method === "GET" && url === "/nfts/items/NYXART-1/market?chainId=tDVV") {
      listingReadCount += 1;
      options.mutateBeforeRead?.(state, listingReadCount);
      return { statusCode: 200, body: { market: state.providerMarket } };
    }
    if (method === "POST" && url === "/contracts/view" && payload?.methodName === "GetAllowance") {
      return { statusCode: 200, body: { result: { allowance: plan.assets.nft.priceRaw } } };
    }
    if (method === "POST" && url === "/contracts/view" && payload?.methodName === "GetTokenInfo") {
      const params = payload.params as Readonly<Record<string, unknown>>;
      const symbol = String(params.symbol);
      return {
        statusCode: 200,
        body: {
          result: {
            symbol,
            decimals: symbol === "NYXART-1" ? state.tokenDecimals.item : state.tokenDecimals.payment
          }
        }
      };
    }
    if (
      method === "POST" && url === "/contracts/view" &&
      payload?.methodName === "GetListedNFTInfoList"
    ) {
      return { statusCode: 200, body: { result: { value: state.chainListings } } };
    }
    throw new Error(`Unexpected NFT-BUY runner read ${method} ${url}`);
  });
  const contract = (marker: string, chainId: "AELF" | "tDVV") =>
    `ELF_${marker.repeat(48)}_${chainId}`;
  const runtimeConfig = loadRuntimeConfig({
    NODE_ENV: "test",
    HOME: root,
    GATEWAY_BEARER_TOKEN: "fixture-runner-token",
    EFOREST_PROVIDER_ENABLED: "true",
    EFOREST_API_BASE_URL: "https://eforest.example.invalid/api",
    EFOREST_TOKEN_QUOTE_ENABLED: "true",
    TOKEN_BUDGET_AUTHORIZATION_FILE: join(root, "token-budget.json"),
    FIXTURE_FEE_FACTS_FILE: feeFactsPath,
    AELF_NODE_AELF_RPC_URL: "https://aelf.example.invalid/rpc",
    AELF_NODE_TDVV_RPC_URL: "https://tdvv.example.invalid/rpc",
    EFOREST_TOKEN_AELF_MULTITOKEN_CONTRACT: contract("C", "AELF"),
    EFOREST_TOKEN_AELF_SYMBOL_REGISTER_CONTRACT: contract("D", "AELF"),
    EFOREST_TOKEN_AELF_TOKEN_ADAPTER_CONTRACT: contract("E", "AELF"),
    EFOREST_TOKEN_AELF_PROXY_CONTRACT: contract("F", "AELF"),
    EFOREST_TOKEN_TDVV_MULTITOKEN_CONTRACT: contract("G", "tDVV"),
    EFOREST_TOKEN_TDVV_PROXY_CONTRACT: contract("H", "tDVV"),
    EFOREST_TDVV_COLLECTION_CONTRACT: contract("Q", "tDVV"),
    EFOREST_TDVV_MULTITOKEN_CONTRACT: contract("R", "tDVV"),
    EFOREST_TDVV_MARKET_CONTRACT: contract("S", "tDVV"),
    EFOREST_MAX_SUPPLY: "1000000"
  });
  const reader = createProductionFixtureReaders({
    plan,
    runtimeConfig,
    tokenBudgetAuthorizationId: "fixture-ft-budget",
    requiredCapabilities: ["readiness"],
    injectGateway
  }).readinessReader;
  const counters = { prepare: 0, sign: 0, send: 0, broadcast: 0 };
  const gateway = operationalGateway(plan, {
    findIntent: vi.fn(async ({ idempotencyKey }) => {
      const step = initialLedger.steps.find((candidate) => candidate.idempotencyKey === idempotencyKey);
      if (step?.state !== "CONFIRMED") return { status: "NOT_FOUND" as const };
      return {
        status: "CONFIRMED" as const,
        operation: step.operation,
        preparePath: step.resolvedPreparePath!,
        prepareId: step.prepareId!,
        previewDigest: step.previewDigest!,
        persistedIntentPayloadHash: step.persistedIntentPayloadHash!,
        workflowId: step.resolvedWorkflowId!,
        idempotencyKey: step.idempotencyKey,
        approvalDigest: step.approvalDigest!,
        signedCount: 1,
        broadcastCount: 1,
        effectCount: 1,
        transactionId: step.publicObservation!.transactionId
      };
    }),
    observeConfirmedEffect: vi.fn(async ({ stepId }) => {
      const step = initialLedger.steps.find((candidate) => candidate.stepId === stepId)!;
      const confirmation = initialLedger.exposures[step.chainId].confirmations.find(
        (candidate) => candidate.stepId === stepId
      )!;
      return {
        prepareId: step.prepareId!,
        stepId,
        transactionId: step.publicObservation!.transactionId,
        observedStateDigest: step.publicObservation!.observedStateDigest,
        publicNodeConfirmed: true as const,
        confirmedExposure: {
          valueRaw: confirmation.valueRaw,
          newAllowanceRaw: confirmation.newAllowanceRaw,
          feeReserveRaw: confirmation.feeReserveRaw
        },
        observation: step.publicObservation!
      };
    }),
    prepare: vi.fn(async () => {
      counters.prepare += 1;
      throw new Error("NFT-BUY listing drift must stop before prepare");
    }),
    send: vi.fn(async ({ prepareId }) => {
      counters.sign += 1;
      counters.send += 1;
      counters.broadcast += 1;
      return { prepareId, status: "SENT" as const };
    })
  });
  const runner = new FixtureRunnerService({
    gateway,
    readiness: new FixtureReadinessService(reader),
    repository,
    clock: { now: () => new Date("2026-08-14T00:30:00.000Z") }
  });
  return { plan, runner, counters, listingReads: () => listingReadCount };
}

function ledgerWithConfirmedStepsBefore(
  plan: ReviewedFixturePlan,
  targetStepId: FixtureStepId
): PrivateFixtureLedger {
  let ledger = createInitialFixtureLedger(plan, "2026-08-14T00:00:00.000Z");
  for (const [index, step] of plan.steps.entries()) {
    if (step.stepId === targetStepId) break;
    const predecessorBindings = step.predecessorStepIds.map((stepId) => {
      const predecessor = ledger.steps.find((candidate) => candidate.stepId === stepId)!;
      return {
        stepId,
        effectDigest: predecessor.publicObservation!.effectDigest,
        stateDigest: predecessor.publicObservation!.observedStateDigest
      };
    });
    ledger = bindFixturePredecessors(ledger, step.stepId, predecessorBindings);
    ledger = reserveFixtureExposure(ledger, step.stepId, {
      valueRaw: "0",
      newAllowanceRaw: "0",
      feeReserveRaw: "0"
    });
    const resolved = resolveFixturePrepareRequest({
      plan,
      ledger,
      stepId: step.stepId as FixtureStepId,
      prepareFacts: fixturePrepareFacts(plan, step),
      predecessorBindings
    });
    ledger = bindFixtureResolvedPrepare(ledger, resolved);
    const workflowId = resolved.expectedWorkflowId ?? `actual-${resolved.logicalWorkflowId}`;
    const persistedIntentPayloadHash = fixtureDigest({ path: resolved.preparePath, body: resolved.body });
    const prepareId = `prepare-${step.stepId.toLowerCase()}`;
    const previewDigest = fixtureDigest({ kind: "preview", index });
    const approvalDigest = fixtureDigest({ kind: "approval", index });
    ledger = bindFixturePersistedIntent(ledger, step.stepId, {
      resolvedWorkflowId: workflowId,
      persistedIntentPayloadHash
    });
    ledger = transitionFixtureStep(ledger, step.stepId, "PREPARED", {
      prepareId,
      previewDigest,
      resolvedWorkflowId: workflowId,
      persistedIntentPayloadHash
    });
    ledger = transitionFixtureStep(ledger, step.stepId, "APPROVED", {
      prepareId,
      previewDigest,
      approvalDigest
    });
    ledger = transitionFixtureStep(ledger, step.stepId, "SENT", {
      prepareId,
      previewDigest,
      approvalDigest
    });
    const transactionId = fixtureDigest({ kind: "transaction", index });
    const effectDigest = fixtureDigest({ kind: "effect", index });
    const observedStateDigest = fixtureDigest({ kind: "state", index });
    ledger = settleFixtureExposure(ledger, step.stepId, {
      valueRaw: "0",
      newAllowanceRaw: "0",
      feeReserveRaw: "0",
      transactionId,
      effectDigest
    });
    ledger = transitionFixtureStep(ledger, step.stepId, "CONFIRMED", {
      prepareId,
      previewDigest,
      approvalDigest,
      publicObservation: {
        ...runnerFixtureObservation(step),
        transactionId,
        aelfScanUrl: `https://testnet.aelfscan.io/${step.chainId}/tx/${transactionId}`,
        effectKind: step.expectedEffectKind,
        effectDigest,
        observedStateDigest
      }
    });
  }
  return ledger;
}

function runnerFixtureObservation(step: FixturePlanStep): {
  readonly symbol?: string;
  readonly publicId?: string;
  readonly amountRaw?: string;
  readonly quantity?: string;
} {
  if (step.stepId === "DAO-CREATE") return { publicId: "2".repeat(64) };
  if (step.stepId === "DAO-PROPOSAL" || step.stepId === "DAO-VOTE") {
    return { publicId: "3".repeat(64), ...(step.stepId === "DAO-VOTE" ? { amountRaw: "100000000" } : {}) };
  }
  if (step.stepId === "FT-SEED-PAYMENT-APPROVE") return { symbol: "ELF", amountRaw: "200000000" };
  if (step.stepId.startsWith("FT-")) return { symbol: "NYXGOV" };
  if (step.stepId === "NFT-SEED-PAYMENT-APPROVE") return { symbol: "ELF", amountRaw: "100000" };
  if (step.stepId === "NFT-BUY-APPROVE") return { symbol: "ELF", amountRaw: "100000" };
  const symbol = ["NFT-SEED-PURCHASE", "NFT-COLLECTION-APPROVE", "NFT-COLLECTION-CREATE"]
    .includes(step.stepId) ? "NYXART-0" : "NYXART-1";
  return {
    symbol,
    ...(["NFT-ITEM-CREATE", "NFT-LIST"].includes(step.stepId) ? { quantity: "1" } : {})
  };
}

function runnerNftListingDuration(startTime: string) {
  const seconds = Date.parse(startTime) / 1_000;
  return {
    startTime: { seconds: String(seconds), nanos: 0 },
    publicTime: { seconds: String(seconds), nanos: 0 },
    durationMinutes: 60
  };
}

function disabledGateway(overrides: {
  readonly prepare: FixtureGatewayBoundary["prepare"];
}): FixtureGatewayBoundary {
  return {
    readPosture: vi.fn(async () => ({
      writeMode: "disabled" as const,
      enabledDomains: [],
      approvalProvider: "NYXID" as const,
      mobileDeliveryCount: 0
    })),
    setActiveDomain: vi.fn(async () => undefined),
    findIntent: vi.fn(async () => ({ status: "NOT_FOUND" as const })),
    prepare: overrides.prepare,
    approveLocal: vi.fn(async () => { throw new Error("not used"); }),
    send: vi.fn(async () => { throw new Error("not used"); }),
    reconcile: vi.fn(async () => ({
      status: "PENDING" as const,
      signedCount: 0,
      broadcastCount: 0,
      effectCount: 0
    })),
    observeConfirmedEffect: vi.fn(async () => { throw new Error("not used"); })
  };
}

function operationalGateway(
  plan: ReturnType<typeof parseReviewedFixturePlan>,
  overrides: Partial<FixtureGatewayBoundary> = {}
): FixtureGatewayBoundary & Record<"readPosture" | "setActiveDomain" | "findIntent" | "prepare" | "approveLocal" | "send" | "reconcile", ReturnType<typeof vi.fn>> {
  let activeDomain: FixtureDomain | null = null;
  const base = {
    readPosture: vi.fn(async () => ({
      writeMode: activeDomain === null ? "disabled" as const : "enabled" as const,
      enabledDomains: activeDomain === null ? [] : [activeDomain],
      approvalProvider: activeDomain === null ? "NYXID" as const : "LOCAL" as const,
      mobileDeliveryCount: 0
    })),
    setActiveDomain: vi.fn(async (domain: FixtureDomain | null) => { activeDomain = domain; }),
    findIntent: vi.fn(async () => ({ status: "NOT_FOUND" as const })),
    prepare: vi.fn(async (input) => ({
      prepareId: `prepare-${input.stepId.toLowerCase()}`,
      previewDigest: "f".repeat(64),
      operation: input.operation,
      preparePath: input.preparePath,
      persistedIntentPayloadHash: fixtureDigest({ path: input.preparePath, body: input.body }),
      workflowId: input.expectedWorkflowId ?? `actual-${input.logicalWorkflowId}`,
      idempotencyKey: input.idempotencyKey
    })),
    approveLocal: vi.fn(async () => ({
      status: "APPROVED" as const,
      provider: "LOCAL" as const,
      durable: true,
      decisionOwner: plan.wallets.seller.ownerNyxUserId,
      mobileDeliveryCount: 0,
      approvalDigest: "e".repeat(64)
    })),
    send: vi.fn(async ({ prepareId }) => ({ prepareId, status: "SENT" as const })),
    reconcile: vi.fn(async () => ({
      status: "PENDING" as const,
      signedCount: 1,
      broadcastCount: 1,
      effectCount: 0
    })),
    observeConfirmedEffect: vi.fn(async () => { throw new Error("not used"); })
  };
  return Object.assign(base, overrides) as typeof base & FixtureGatewayBoundary;
}

function assertZeroPreflightWrites(gateway: ReturnType<typeof operationalGateway>): void {
  expect(gateway.prepare).not.toHaveBeenCalled();
  expect(gateway.approveLocal).not.toHaveBeenCalled();
  expect(gateway.send).not.toHaveBeenCalled();
  expect(gateway.setActiveDomain.mock.calls.filter(([domain]) => domain !== null)).toEqual([]);
}

function readyResult(
  plan: ReturnType<typeof parseReviewedFixturePlan>,
  step: FixturePlanStep,
  checkedAt: string,
  overrides: Partial<Extract<Awaited<ReturnType<FixtureReadinessBoundary["evaluate"]>>, { readonly status: "READY" }>> = {}
) {
  return {
    status: "READY" as const,
    checkedAt,
    expiresAt: step.expiresAt,
    walletRole: step.walletRole,
    walletAddress: plan.wallets[step.walletRole].address,
    ownerNyxUserId: plan.wallets[step.walletRole].ownerNyxUserId,
    chainId: step.chainId,
    domain: step.domain,
    valueRaw: "0",
    newAllowanceRaw: "0",
    feeReserveRaw: "1",
    contractSetHash: plan.contractSetHashes[step.chainId],
    descriptorHash: plan.descriptorHashes[step.domain],
    predecessorBindings: step.predecessorStepIds.map((stepId) => ({
      stepId,
      effectDigest: "a".repeat(64),
      stateDigest: "b".repeat(64)
    })),
    observedStateDigest: "c".repeat(64),
    prepareFacts: fixturePrepareFacts(plan, step),
    ...overrides
  };
}

function preflightReadiness(
  plan: ReturnType<typeof parseReviewedFixturePlan>,
  exposureForStep: (step: FixturePlanStep) => {
    readonly valueRaw: string;
    readonly newAllowanceRaw: string;
    readonly feeReserveRaw: string;
  }
) {
  return {
    evaluate: vi.fn(async ({ step, checkedAt, phase, predecessorProjection }) => {
      if (phase === "PREFLIGHT" && predecessorProjection.length < step.predecessorStepIds.length) {
        return {
          status: "DEFERRED" as const,
          reason: "PREDECESSOR_UNCONFIRMED" as const,
          predecessorStepIds: step.predecessorStepIds
        };
      }
      return readyResult(plan, step, checkedAt, {
        ...exposureForStep(step),
        predecessorBindings: predecessorProjection
      });
    })
  } satisfies FixtureReadinessBoundary;
}

function forecastBoundary(
  plan: ReturnType<typeof parseReviewedFixturePlan>,
  exposureForStep: (step: FixturePlanStep) => {
    readonly valueRaw: string;
    readonly newAllowanceRaw: string;
    readonly feeReserveRaw: string;
  }
) {
  return {
    forecast: vi.fn(async ({ step, checkedAt }) => ({
      status: "FORECAST" as const,
      stepId: step.stepId,
      chainId: step.chainId,
      checkedAt,
      expiresAt: step.expiresAt,
      ...exposureForStep(step)
    }))
  };
}

async function delay(milliseconds: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function readyFacts(
  plan: ReturnType<typeof parseReviewedFixturePlan>,
  step: FixturePlanStep
): FixtureReadinessFacts {
  const wallet = plan.wallets[step.walletRole];
  return {
    stepId: step.stepId,
    chainId: step.chainId,
    domain: step.domain,
    walletRole: step.walletRole,
    walletAddress: wallet.address,
    ownerNyxUserId: wallet.ownerNyxUserId,
    observedAt: "2026-08-14T00:00:00.000Z",
    expiresAt: step.expiresAt,
    contractSetHash: plan.contractSetHashes[step.chainId],
    descriptorHash: plan.descriptorHashes[step.domain],
    predecessorBindings: step.predecessorStepIds.map((stepId) => ({
      stepId,
      effectDigest: "a".repeat(64),
      stateDigest: "b".repeat(64)
    })),
    valueRaw: "0",
    newAllowanceRaw: "0",
    feeReserveRaw: "1",
    endpointReady: true,
    walletAccessible: true,
    identityMatches: true,
    symbolMatches: true,
    quoteCurrent: true,
    feeCurrent: true,
    authorityMatches: true,
    syncConfirmed: true,
    allowanceExact: true,
    listingMatches: true,
    transactionClear: true,
    activeWindow: true,
    balanceSufficient: true,
    publicNodeConfirmed: true,
    observedStateDigest: "c".repeat(64),
    prepareFacts: fixturePrepareFacts(plan, step)
  };
}

function fixturePrepareFacts(plan: ReviewedFixturePlan, step: FixturePlanStep): FixtureFreshPrepareFacts {
  const kind = step.stepId;
  const parse = (value: unknown) => parseFixtureFreshPrepareFacts(value, kind);
  if (kind === "FT-SEED-PAYMENT-APPROVE" || kind === "FT-SEED-PURCHASE") {
    return parse({
      kind,
      symbol: "NYXGOV",
      quoteId: "1".repeat(64),
      maximumPayment: "2.5",
      tokenBudget: {
        authorizationId: `budget-${kind.toLowerCase()}`,
        approvedCap: "4.75",
        projectedExposure: "2.5",
        expectedFee: "0.01",
        reserve: "0.01",
        expectedPrerequisiteCount: 1,
        expiresAt: step.expiresAt
      }
    });
  }
  if (kind === "DAO-PROPOSAL") {
    return parse({
      kind,
      daoId: "2".repeat(64),
      schemeAddress: `ELF_${"C".repeat(48)}_tDVV`,
      voteSchemeId: "3".repeat(64),
      activeTimePeriod: "3600",
      activeStartTime: "0",
      activeEndTime: "0",
      daoContract: `ELF_${"D".repeat(48)}_tDVV`,
      proposalToken: "4".repeat(64)
    });
  }
  if (kind === "DAO-VOTE") {
    return parse({ kind, daoId: "2".repeat(64), votingItemId: "3".repeat(64), votingToken: "NYXGOV" });
  }
  if (kind === "NFT-SEED-PAYMENT-APPROVE" || kind === "NFT-SEED-PURCHASE") {
    const issuedQuote = {
      assetType: "NFT_COLLECTION" as const,
      providerTokenType: "NFT" as const,
      symbol: "NYXART-0",
      available: true as const,
      priceSymbol: "ELF" as const,
      price: "2",
      priceRaw: "200000000",
      quotedAt: "2026-08-14T00:00:00.000Z",
      expiresAt: step.expiresAt,
      contractSetHash: plan.contractSetHashes.AELF,
      quoteDigest: "5".repeat(64)
    };
    return parse({ kind, symbol: "NYXART-0", maxPrice: "2.5", quoteDigest: issuedQuote.quoteDigest, issuedQuote });
  }
  if (kind === "NFT-COLLECTION-APPROVE" || kind === "NFT-COLLECTION-CREATE") {
    return parse({ kind, seedSymbol: "SEED-321", maxFee: "0.1" });
  }
  if (kind === "NFT-ITEM-CREATE") return parse({ kind, symbol: "NYXART-1", maxFee: "0.1" });
  if (kind === "NFT-LIST-APPROVE" || kind === "NFT-LIST") {
    return parse({ kind, paymentAmount: "0.001", listingDurationSeconds: 3600 });
  }
  if (kind === "NFT-BUY-APPROVE" || kind === "NFT-BUY") {
    return parse({ kind, listingId: "provider-listing-18", maxPayment: "0.001" });
  }
  return parse({ kind });
}

function fixtureIdentity() {
  return {
    userId: "fixture-owner",
    scopes: [],
    roles: [],
    isAdmin: false,
    hasIdentityToken: true,
    hasDelegationToken: false
  };
}

function productionPreviewDigest(prepareId: string, payloadHash: string): string {
  return fixtureDigest({ prepareId, payloadHash });
}

function productionTokenQuote(plan: ReviewedFixturePlan): EforestTokenSeedQuote {
  return {
    symbol: "NYXGOV",
    tokenType: "FT",
    status: "AVAILABLE",
    priceSymbol: "ELF",
    priceAmount: "2",
    quoteId: "1".repeat(64),
    contractSetHash: plan.contractSetHashes.AELF,
    quotedAt: "2026-08-14T00:00:00.000Z",
    expiresAt: plan.steps[0]!.expiresAt
  };
}

function productionTokenChainReader(): TokenLifecycleChainReader {
  return {
    getAllowance: vi.fn(async (input) => ({ ...input, amount: "0" })),
    getBalance: vi.fn(async (input) => ({ ...input, amount: "1000000000" })),
    getTokenInfo: vi.fn(async (input) => ({ ...input, decimals: 8 }))
  };
}

function productionTokenConfig(): EforestProviderConfig {
  const multiTokenAelf = "C".repeat(48);
  const symbolRegister = "D".repeat(48);
  const tokenAdapter = "E".repeat(48);
  const proxyAelf = "F".repeat(48);
  const multiTokenTdvv = "G".repeat(48);
  const proxyTdvv = "H".repeat(48);
  return {
    enabled: true,
    apiBaseUrl: "https://forest.example.invalid/api/",
    quoteTtlMs: 60_000,
    timeoutMs: 5_000,
    circuitFailureThreshold: 3,
    circuitOpenMs: 30_000,
    maxMetadataBytes: 16_384,
    maxRoyaltyBps: 1_000,
    maxSupply: "1000000000000000000",
    maxPaymentBySymbol: {},
    allowedSymbolPrefixes: [],
    chains: {
      AELF: { writeEnabled: false },
      tDVV: { writeEnabled: false }
    },
    token: {
      quoteEnabled: true,
      tokenType: "FT",
      paymentSymbol: "ELF",
      quoteTtlMs: 60_000,
      providerPackageVersion: "0.4.3",
      chains: {
        AELF: {
          writeEnabled: true,
          contracts: { multiToken: multiTokenAelf, symbolRegister, tokenAdapter, proxy: proxyAelf }
        },
        tDVV: {
          writeEnabled: true,
          contracts: { multiToken: multiTokenTdvv, proxy: proxyTdvv }
        }
      },
      contractSet: {
        schemaVersion: 1,
        provider: "eforest",
        providerPackageVersion: "0.4.3",
        apiBaseUrl: "https://forest.example.invalid/api/",
        tokenType: "FT",
        paymentSymbol: "ELF",
        quoteTtlMs: 60_000,
        chains: {
          AELF: {
            rpcUrl: "https://aelf-node.example.invalid/rpc/",
            contracts: { multiToken: multiTokenAelf, symbolRegister, tokenAdapter, proxy: proxyAelf }
          },
          tDVV: {
            rpcUrl: "https://tdvv-node.example.invalid/rpc/",
            contracts: { multiToken: multiTokenTdvv, proxy: proxyTdvv }
          }
        }
      }
    }
  };
}

function memoryRepository(initial?: PrivateFixtureLedger): FixtureLedgerRepository {
  let ledger = initial === undefined ? undefined : structuredClone(initial);
  return {
    load: async () => ledger,
    create: async (value) => {
      ledger = structuredClone(value);
    },
    save: async (value) => {
      ledger = structuredClone(value);
    }
  };
}

function planWithStep(
  plan: ReviewedFixturePlan,
  stepId: string,
  overrides: Partial<FixturePlanStep>
): ReviewedFixturePlan {
  return {
    ...plan,
    steps: plan.steps.map((step) => step.stepId === stepId
      ? { ...step, ...overrides }
      : step)
  } as ReviewedFixturePlan;
}

function ledgerWithConfirmedFirstStep(plan: ReviewedFixturePlan): PrivateFixtureLedger {
  const first = plan.steps[0]!;
  const transactionId = "1".repeat(64);
  const effectDigest = "a".repeat(64);
  const observedStateDigest = "b".repeat(64);
  let ledger = createInitialFixtureLedger(plan, "2026-08-14T00:00:00.000Z");
  ledger = reserveFixtureExposure(ledger, first.stepId, {
    valueRaw: "0",
    newAllowanceRaw: "0",
    feeReserveRaw: "0"
  });
  const resolved = resolveFixturePrepareRequest({
    plan,
    ledger,
    stepId: first.stepId,
    prepareFacts: fixturePrepareFacts(plan, first),
    predecessorBindings: []
  });
  const payloadHash = fixtureDigest({ path: resolved.preparePath, body: resolved.body });
  ledger = bindFixtureResolvedPrepare(ledger, resolved);
  ledger = bindFixturePersistedIntent(ledger, first.stepId, {
    resolvedWorkflowId: "actual-confirmed-workflow",
    persistedIntentPayloadHash: payloadHash
  });
  ledger = transitionFixtureStep(ledger, first.stepId, "PREPARED", {
    prepareId: "prepare-confirmed-predecessor",
    previewDigest: "c".repeat(64),
    resolvedWorkflowId: "actual-confirmed-workflow",
    persistedIntentPayloadHash: payloadHash
  });
  ledger = transitionFixtureStep(ledger, first.stepId, "APPROVED", {
    prepareId: "prepare-confirmed-predecessor",
    previewDigest: "c".repeat(64),
    approvalDigest: "d".repeat(64)
  });
  ledger = transitionFixtureStep(ledger, first.stepId, "SENT", {
    prepareId: "prepare-confirmed-predecessor",
    previewDigest: "c".repeat(64),
    approvalDigest: "d".repeat(64)
  });
  ledger = settleFixtureExposure(ledger, first.stepId, {
    valueRaw: "0",
    newAllowanceRaw: "0",
    feeReserveRaw: "0",
    transactionId,
    effectDigest
  });
  return transitionFixtureStep(ledger, first.stepId, "CONFIRMED", {
    prepareId: "prepare-confirmed-predecessor",
    previewDigest: "c".repeat(64),
    approvalDigest: "d".repeat(64),
    publicObservation: {
      symbol: "NYXGOV",
      transactionId,
      aelfScanUrl: `https://testnet.aelfscan.io/AELF/tx/${transactionId}`,
      effectKind: first.expectedEffectKind,
      effectDigest,
      observedStateDigest
    }
  });
}

function reviewedPlanSource(expiresAt = "2030-01-01T00:00:00.000Z") {
  return structuredClone(buildReviewedFixturePlan({
    runId: "fixture-run-18",
    revision: "97eb9a0",
    wallets: {
      seller: {
        walletId: "fixture-seller-wallet",
        ownerNyxUserId: "fixture-owner",
        address: `2${"A".repeat(49)}`
      },
      buyer: {
        walletId: "fixture-buyer-wallet",
        ownerNyxUserId: "fixture-owner",
        address: `o${"B".repeat(49)}`
      }
    },
    contractSetHashes: { AELF: "a".repeat(64), tDVV: "b".repeat(64) },
    descriptorHashes: { TOKEN: "c".repeat(64), DAO: "d".repeat(64), NFT: "e".repeat(64) },
    expiresAt
  }));
}
