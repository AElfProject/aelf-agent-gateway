import { describe, expect, it, vi } from "vitest";
import type { FixtureGatewayBoundary } from "../../src/adapters/fixture-gateway-client.js";
import {
  FIXTURE_AELF_CAP_RAW,
  FIXTURE_STEP_CATALOG,
  FIXTURE_TDVV_CAP_RAW,
  parseReviewedFixturePlan,
  type FixtureDomain,
  type FixturePlanStep,
  type PrivateFixtureLedger
} from "../../src/domain/fixture-closure.js";
import {
  FixtureReadinessService,
  type FixtureReadinessFacts
} from "../../src/services/fixture-readiness-service.js";
import {
  FixtureRunnerService,
  type FixtureLedgerRepository
} from "../../src/services/fixture-runner-service.js";

describe("fixture runner restart boundary", () => {
  it.each(["PENDING", "UNKNOWN"] as const)(
    "reconciles a %s immutable intent on restart without replacement prepare or send",
    async (uncertainStatus) => {
      const plan = parseReviewedFixturePlan(reviewedPlanSource());
      let activeDomain: FixtureDomain | null = null;
      let intentState: "NOT_FOUND" | "PENDING" | "UNKNOWN" = "NOT_FOUND";
      const prepare = vi.fn(async () => ({
        prepareId: "prepare-ft-seed-payment",
        previewDigest: "f".repeat(64),
        requestDigest: plan.steps[0]!.requestDigest,
        workflowId: plan.steps[0]!.workflowId,
        idempotencyKey: plan.steps[0]!.idempotencyKey
      }));
      const send = vi.fn(async ({ prepareId }: { readonly prepareId: string }) => {
        intentState = uncertainStatus;
        return { prepareId, status: uncertainStatus };
      });
      const reconcile = vi.fn(async () => ({ status: uncertainStatus }));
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
              prepareId: "prepare-ft-seed-payment",
              previewDigest: "f".repeat(64),
              approvalDigest: "e".repeat(64),
              requestDigest: plan.steps[0]!.requestDigest,
              workflowId: plan.steps[0]!.workflowId,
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
        reconcile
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
          observedStateDigest: "d".repeat(64)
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
      expect(send).toHaveBeenCalledWith({ prepareId: "prepare-ft-seed-payment" });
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
          observedStateDigest: "d".repeat(64)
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
      reconcile: vi.fn(async () => ({ status: "PENDING" as const }))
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
});

describe("fixture readiness boundary", () => {
  it("returns one typed role blocker", async () => {
    const plan = parseReviewedFixturePlan(reviewedPlanSource());
    const step = plan.steps[0]!;
    const service = new FixtureReadinessService({
      read: vi.fn(async () => ({ ...readyFacts(plan, step), walletRole: "buyer" as const }))
    });

    await expect(service.evaluate({
      plan,
      step,
      checkedAt: "2026-08-14T00:00:00.000Z"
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
      checkedAt: "2026-08-14T00:00:00.000Z"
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
      checkedAt: "2026-08-14T00:00:00.000Z"
    })).resolves.toEqual({ status: "BLOCKED", blockerCode: "ENDPOINT" });
  });
});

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
    reconcile: vi.fn(async () => ({ status: "PENDING" as const }))
  };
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
    observedStateDigest: "c".repeat(64)
  };
}

function memoryRepository(): FixtureLedgerRepository {
  let ledger: PrivateFixtureLedger | undefined;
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

function reviewedPlanSource() {
  return {
    schemaVersion: 1,
    runId: "fixture-run-18",
    revision: "97eb9a0",
    approvalProvider: "LOCAL",
    mobileDeliveryCount: 0,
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
    symbolFallbacks: {
      ft: ["NYXGOV", "NYXGOVA", "NYXGOVB"],
      nftCollection: ["NYXART-0", "NYXARTA-0"]
    },
    assets: {
      governanceToken: {
        name: "Nyx Governance Test Token",
        decimals: 8,
        displaySupply: "1000000000",
        atomicSupply: "100000000000000000",
        issueDisplayAmount: "1000",
        issueAtomicAmount: "100000000000"
      },
      nft: {
        collectionSupply: "1",
        itemQuantity: "1",
        decimals: 0,
        priceSymbol: "ELF",
        priceRaw: "100000"
      }
    },
    caps: { AELF: FIXTURE_AELF_CAP_RAW, tDVV: FIXTURE_TDVV_CAP_RAW },
    contractSetHashes: { AELF: "a".repeat(64), tDVV: "b".repeat(64) },
    descriptorHashes: { TOKEN: "c".repeat(64), DAO: "d".repeat(64), NFT: "e".repeat(64) },
    steps: FIXTURE_STEP_CATALOG.map((descriptor, index) => ({
      ...descriptor,
      workflowId: `fixture-workflow-${descriptor.stepId.toLowerCase()}`,
      idempotencyKey: `fixture-idempotency-${descriptor.stepId.toLowerCase()}`,
      requestDigest: (index % 16).toString(16).repeat(64),
      expiresAt: "2030-01-01T00:00:00.000Z"
    }))
  } as const;
}
