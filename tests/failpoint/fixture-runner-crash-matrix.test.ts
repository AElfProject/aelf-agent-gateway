import { describe, expect, it } from "vitest";
import { buildReviewedFixturePlan } from "../../scripts/fixture-plan-builder.js";
import type {
  FixtureGatewayCallContext,
  FixtureGatewayBoundary,
  FixtureGatewayPosture,
  FixtureIntentRecovery,
  FixturePrepareRequest,
  FixtureReconciliation
} from "../../src/adapters/fixture-gateway-client.js";
import {
  FIXTURE_AELF_CAP_RAW,
  FIXTURE_STEP_CATALOG,
  FIXTURE_TDVV_CAP_RAW,
  fixtureDigest,
  parseReviewedFixturePlan,
  type FixtureDomain,
  type FixturePlanStep,
  type FixturePublicObservation,
  type PrivateFixtureLedger,
  type ReviewedFixturePlan
} from "../../src/domain/fixture-closure.js";
import type { FixtureReadinessBoundary } from "../../src/services/fixture-readiness-service.js";
import {
  FIXTURE_RUNNER_FAILPOINTS,
  FixtureRunnerService,
  type FixtureLedgerRepository,
  type FixtureRunnerFailpoint
} from "../../src/services/fixture-runner-service.js";

const internalFailpoints = ["AFTER_SIGN", "AFTER_BROADCAST", "AFTER_PROVIDER_RESPONSE"] as const;
const recoverableInternalFailpoints = ["AFTER_BROADCAST", "AFTER_PROVIDER_RESPONSE"] as const;
type InternalFailpoint = (typeof internalFailpoints)[number];
type ReconciliationCounter = "signedCount" | "broadcastCount" | "effectCount";
type ReconciliationStatus = "PENDING" | "UNKNOWN";

describe("fixture runner crash matrix", () => {
  it("re-observes every CONFIRMED transaction on restart without prepare or send", async () => {
    const harness = createHarness({});
    await expect(harness.runner.run({ plan: harness.plan, execute: true })).resolves.toMatchObject({
      mode: "COMPLETE",
      exitCode: 0
    });
    const prepareCounts = [...harness.gateway.prepareCallsByStep.entries()];
    const sendCounts = [...harness.gateway.sendCallsByStep.entries()];
    const observationsBeforeRestart = harness.gateway.confirmedObservationCalls;

    await expect(harness.runner.run({ plan: harness.plan, execute: true })).resolves.toMatchObject({
      mode: "COMPLETE",
      exitCode: 0
    });
    expect(harness.gateway.confirmedObservationCalls - observationsBeforeRestart).toBe(FIXTURE_STEP_CATALOG.length);
    expect([...harness.gateway.prepareCallsByStep.entries()]).toEqual(prepareCounts);
    expect([...harness.gateway.sendCallsByStep.entries()]).toEqual(sendCounts);
  });

  it.each(["missing", "transaction", "state"] as const)(
    "fails closed when the confirmed observer reports %s drift",
    async (confirmedObserverDrift) => {
      const harness = createHarness({ confirmedObserverDrift });

      await expect(harness.runner.run({ plan: harness.plan, execute: true })).resolves.toMatchObject({
        mode: "STOPPED",
        stopCode: "CONFIRMED_EFFECT_INVALID"
      });
      expect(harness.gateway.prepareCallsByStep.get(harness.plan.steps[1]!.stepId)).toBeUndefined();
    }
  );

  it.each(["AFTER_PREPARE", "AFTER_APPROVAL"] as const)(
    "resumes %s recovery without a replacement prepare",
    async (runnerFailpoint) => {
      const harness = createHarness({ runnerFailpoint });
      const firstStepId = harness.plan.steps[0]!.stepId;

      await expect(harness.runner.run({ plan: harness.plan, execute: true })).resolves.toMatchObject({
        mode: "STOPPED"
      });
      expect(harness.gateway.prepareCallsByStep.get(firstStepId)).toBe(1);
      harness.clearRunnerFailpoint();

      await expect(harness.runner.run({ plan: harness.plan, execute: true })).resolves.toMatchObject({
        mode: "COMPLETE",
        exitCode: 0
      });
      expect(harness.gateway.prepareCallsByStep.get(firstStepId)).toBe(1);
      expect(harness.gateway.sendCallsByStep.get(firstStepId)).toBe(1);
    }
  );

  it.each(FIXTURE_RUNNER_FAILPOINTS)(
    "recovers %s without duplicate prepare, sign, broadcast, or effect",
    async (failpoint) => {
      const harness = createHarness({ runnerFailpoint: failpoint });
      await expect(harness.runner.run({ plan: harness.plan, execute: true })).resolves.toMatchObject({
        mode: "STOPPED"
      });
      harness.clearRunnerFailpoint();
      const restarted = await harness.runner.run({ plan: harness.plan, execute: true });
      expect(restarted, `${failpoint}: ${restarted.stopCode ?? "no stop code"}`).toMatchObject({
        mode: "COMPLETE",
        exitCode: 0
      });
      assertExactlyOnce(harness.gateway);
    }
  );

  it.each(recoverableInternalFailpoints)(
    "recovers Gateway %s uncertainty by reconciliation without replacement send",
    async (failpoint) => {
      const harness = createHarness({ internalFailpoint: failpoint });
      await expect(harness.runner.run({ plan: harness.plan, execute: true })).resolves.toMatchObject({
        mode: "STOPPED"
      });
      const restarted = await harness.runner.run({ plan: harness.plan, execute: true });
      expect(restarted, `${failpoint}: ${restarted.stopCode ?? "no stop code"}`).toMatchObject({
        mode: "COMPLETE",
        exitCode: 0
      });
      assertExactlyOnce(harness.gateway);
    }
  );

  it("holds a signed-but-not-broadcast intent for reconciliation without manufacturing a broadcast", async () => {
    const harness = createHarness({ internalFailpoint: "AFTER_SIGN" });
    await expect(harness.runner.run({ plan: harness.plan, execute: true })).resolves.toMatchObject({
      mode: "STOPPED"
    });
    const first = harness.gateway.intents.get(harness.plan.steps[0]!.stepId)!;
    const countersBeforeRestart = intentCounters(first);

    await expect(harness.runner.run({ plan: harness.plan, execute: true })).resolves.toMatchObject({
      mode: "STOPPED",
      stopCode: "UNKNOWN_RECONCILIATION"
    });

    expect(intentCounters(first)).toEqual(countersBeforeRestart);
    expect(countersBeforeRestart).toEqual({ signedCount: 1, broadcastCount: 0, effectCount: 0 });
    expect(harness.gateway.prepareCallsByStep.get(harness.plan.steps[1]!.stepId)).toBeUndefined();
    expect(harness.gateway.sendCallsByStep.get(harness.plan.steps[0]!.stepId)).toBe(1);
  });

  it.each(["transactionId", "effectDigest"] as const)(
    "stops a cross-step duplicate %s before preparing the next step",
    async (duplicateField) => {
      const harness = createHarness({ duplicateField });

      await expect(harness.runner.run({ plan: harness.plan, execute: true })).resolves.toMatchObject({
        mode: "STOPPED",
        stopCode: "DUPLICATE_EFFECT_IDENTITY"
      });
      expect(harness.gateway.prepareCallsByStep.get(harness.plan.steps[2]!.stepId)).toBeUndefined();
    }
  );

  it.each(["transactionId", "effectDigest"] as const)(
    "canonicalizes a mixed-prefix duplicate %s before preparing the next step",
    async (mixedPrefixDuplicateField) => {
      const harness = createHarness({ mixedPrefixDuplicateField });

      await expect(harness.runner.run({ plan: harness.plan, execute: true })).resolves.toMatchObject({
        mode: "STOPPED",
        stopCode: "DUPLICATE_EFFECT_IDENTITY"
      });
      expect(harness.gateway.prepareCallsByStep.get(harness.plan.steps[2]!.stepId)).toBeUndefined();
    }
  );

  it.each(["transaction", "chain"] as const)(
    "rejects an AElfScan URL with a mismatched %s before confirmation",
    async (aelfScanMismatch) => {
      const harness = createHarness({ aelfScanMismatch });

      await expect(harness.runner.run({ plan: harness.plan, execute: true })).resolves.toMatchObject({
        mode: "STOPPED",
        stopCode: "PUBLIC_OBSERVATION_INVALID"
      });
      expect(harness.gateway.prepareCallsByStep.get(harness.plan.steps[1]!.stepId)).toBeUndefined();
    }
  );

  it.each([
    ["PENDING", "signedCount"],
    ["PENDING", "broadcastCount"],
    ["PENDING", "effectCount"],
    ["UNKNOWN", "signedCount"],
    ["UNKNOWN", "broadcastCount"],
    ["UNKNOWN", "effectCount"]
  ] as const)(
    "stops fresh %s reconciliation when %s grows",
    async (status, counter) => {
      const harness = createHarness({
        reconciliationMutation: { status, counter }
      });

      const result = await harness.runner.run({ plan: harness.plan, execute: true });
      expect(result, `${status}/${counter}: ${result.stopCode ?? "no stop code"}`).toMatchObject({
        mode: "STOPPED",
        stopCode: "RECONCILIATION_SIDE_EFFECT"
      });
      await expect(harness.repository.load()).resolves.toMatchObject({
        mode: "STOPPED",
        stopCode: "RECONCILIATION_SIDE_EFFECT"
      });
      expect(harness.gateway.prepareCallsByStep.get(harness.plan.steps[1]!.stepId)).toBeUndefined();
      expect(harness.gateway.sendCallsByStep.get(harness.plan.steps[1]!.stepId)).toBeUndefined();
      expect(harness.gateway.activeDomain).toBeNull();
    }
  );

  it.each(["throw", "timeout"] as const)(
    "stops fresh reconciliation after mutate-then-%s with an authoritative reread",
    async (failure) => {
      const harness = createHarness({
        reconciliationMutation: { status: "UNKNOWN", counter: "effectCount", failure }
      });

      const result = await harness.runner.run({ plan: harness.plan, execute: true });
      expect(result, `${failure}: ${result.stopCode ?? "no stop code"}`).toMatchObject({
        mode: "STOPPED",
        stopCode: "RECONCILIATION_SIDE_EFFECT"
      });
      expect(harness.gateway.prepareCallsByStep.get(harness.plan.steps[1]!.stepId)).toBeUndefined();
      expect(harness.gateway.sendCallsByStep.get(harness.plan.steps[1]!.stepId)).toBeUndefined();
      expect(harness.gateway.activeDomain).toBeNull();
    }
  );

  it("stops an observation whose effect kind differs from the reviewed closed step", async () => {
    const harness = createHarness({ wrongEffectKind: true });

    await expect(harness.runner.run({ plan: harness.plan, execute: true })).resolves.toMatchObject({
      mode: "STOPPED",
      stopCode: "EXPECTED_EFFECT_MISMATCH"
    });
    expect(harness.gateway.prepareCallsByStep.get(harness.plan.steps[2]!.stepId)).toBeUndefined();
  });

  it.each([
    ["PENDING", "signedCount"],
    ["PENDING", "broadcastCount"],
    ["PENDING", "effectCount"],
    ["UNKNOWN", "signedCount"],
    ["UNKNOWN", "broadcastCount"],
    ["UNKNOWN", "effectCount"]
  ] as const)(
    "stops %s reconciliation when authoritative %s grows",
    async (status, counter) => {
      const harness = createHarness({
        internalFailpoint: "AFTER_SIGN",
        reconciliationMutation: { status, counter }
      });
      await expect(harness.runner.run({ plan: harness.plan, execute: true })).resolves.toMatchObject({
        mode: "STOPPED"
      });

      await expect(harness.runner.run({ plan: harness.plan, execute: true })).resolves.toMatchObject({
        mode: "STOPPED",
        stopCode: "RECONCILIATION_SIDE_EFFECT"
      });
      await expect(harness.repository.load()).resolves.toMatchObject({
        mode: "STOPPED",
        stopCode: "RECONCILIATION_SIDE_EFFECT"
      });
      expect(harness.gateway.prepareCallsByStep.get(harness.plan.steps[1]!.stepId)).toBeUndefined();
      expect(harness.gateway.sendCallsByStep.get(harness.plan.steps[0]!.stepId)).toBe(1);
    }
  );

  it.each(["throw", "timeout"] as const)(
    "authoritatively rereads counters after reconcile mutates and then %s",
    async (failure) => {
      const harness = createHarness({
        internalFailpoint: "AFTER_SIGN",
        reconciliationMutation: { status: "UNKNOWN", counter: "effectCount", failure }
      });
      await expect(harness.runner.run({ plan: harness.plan, execute: true })).resolves.toMatchObject({
        mode: "STOPPED"
      });

      await expect(harness.runner.run({ plan: harness.plan, execute: true })).resolves.toMatchObject({
        mode: "STOPPED",
        stopCode: "RECONCILIATION_SIDE_EFFECT"
      });
      expect(harness.gateway.prepareCallsByStep.get(harness.plan.steps[1]!.stepId)).toBeUndefined();
      expect(harness.gateway.sendCallsByStep.get(harness.plan.steps[0]!.stepId)).toBe(1);
    }
  );

  it("keeps a completed rerun side-effect free and audits every shutdown window", async () => {
    const harness = createHarness({});
    await expect(harness.runner.run({ plan: harness.plan, execute: true })).resolves.toMatchObject({
      mode: "COMPLETE",
      exitCode: 0
    });
    const prepareCounts = [...harness.gateway.prepareCallsByStep.entries()];
    const sendCounts = [...harness.gateway.sendCallsByStep.entries()];

    await expect(harness.runner.run({ plan: harness.plan, execute: true })).resolves.toMatchObject({
      mode: "COMPLETE",
      exitCode: 0
    });
    expect([...harness.gateway.prepareCallsByStep.entries()]).toEqual(prepareCounts);
    expect([...harness.gateway.sendCallsByStep.entries()]).toEqual(sendCounts);
    expect((await harness.repository.load())?.postureChecks).toEqual({
      startDisabled: true,
      afterIntentDisabledCount: FIXTURE_STEP_CATALOG.length,
      errorDisabled: false,
      exitDisabled: true
    });
    assertExactlyOnce(harness.gateway);
  });
});

function assertExactlyOnce(gateway: FakeFixtureGateway): void {
  expect(gateway.prepareCallsByStep.get(FIXTURE_STEP_CATALOG[0]!.stepId)).toBeLessThanOrEqual(1);
  expect(gateway.sendCallsByStep.get(FIXTURE_STEP_CATALOG[0]!.stepId)).toBeLessThanOrEqual(1);
  for (const intent of gateway.intents.values()) {
    expect(intent.signedCount).toBeLessThanOrEqual(1);
    expect(intent.broadcastCount).toBeLessThanOrEqual(1);
    expect(intent.effectCount).toBeLessThanOrEqual(1);
  }
  expect(gateway.activeDomain).toBeNull();
}

function createHarness(options: {
  readonly runnerFailpoint?: FixtureRunnerFailpoint;
  readonly internalFailpoint?: InternalFailpoint;
  readonly duplicateField?: "transactionId" | "effectDigest";
  readonly mixedPrefixDuplicateField?: "transactionId" | "effectDigest";
  readonly aelfScanMismatch?: "transaction" | "chain";
  readonly wrongEffectKind?: boolean;
  readonly confirmedObserverDrift?: "missing" | "transaction" | "state";
  readonly reconciliationMutation?: {
    readonly status: ReconciliationStatus;
    readonly counter: ReconciliationCounter;
    readonly failure?: "throw" | "timeout";
  };
}) {
  const plan = parseReviewedFixturePlan(reviewedPlanSource());
  const gateway = new FakeFixtureGateway(plan, options);
  const repository = memoryRepository();
  let armedRunnerFailpoint = options.runnerFailpoint;
  const runner = new FixtureRunnerService({
    gateway,
    readiness: createReadiness(plan, gateway),
    repository,
    clock: { now: () => new Date("2026-08-14T00:00:00.000Z") },
    ...(options.reconciliationMutation?.failure === "timeout" ? { timeoutMs: 10 } : {}),
    failpoint: (point, step) => {
      if (step.stepId === plan.steps[0]!.stepId && point === armedRunnerFailpoint) {
        armedRunnerFailpoint = undefined;
        throw new Error(`synthetic ${point} crash`);
      }
    }
  });
  return {
    plan,
    gateway,
    repository,
    runner,
    clearRunnerFailpoint: () => {
      armedRunnerFailpoint = undefined;
    }
  };
}

interface FakeIntent {
  readonly step: FixturePlanStep;
  readonly prepareRequest: FixturePrepareRequest;
  readonly workflowId: string;
  readonly persistedIntentPayloadHash: string;
  readonly prepareId: string;
  readonly previewDigest: string;
  approvalDigest?: string;
  status: "PREPARED" | "APPROVED" | "PENDING" | "UNKNOWN" | "CONFIRMED";
  signedCount: number;
  broadcastCount: number;
  effectCount: number;
  observation?: FixturePublicObservation;
}

class FakeFixtureGateway implements FixtureGatewayBoundary {
  activeDomain: FixtureDomain | null = null;
  readonly intents = new Map<string, FakeIntent>();
  readonly prepareCallsByStep = new Map<string, number>();
  readonly sendCallsByStep = new Map<string, number>();
  confirmedObservationCalls = 0;
  private armedInternalFailpoint: InternalFailpoint | undefined;

  constructor(
    private readonly plan: ReviewedFixturePlan,
    private readonly options: {
      readonly internalFailpoint?: InternalFailpoint;
      readonly duplicateField?: "transactionId" | "effectDigest";
      readonly mixedPrefixDuplicateField?: "transactionId" | "effectDigest";
      readonly aelfScanMismatch?: "transaction" | "chain";
      readonly wrongEffectKind?: boolean;
      readonly confirmedObserverDrift?: "missing" | "transaction" | "state";
      readonly reconciliationMutation?: {
        readonly status: ReconciliationStatus;
        readonly counter: ReconciliationCounter;
        readonly failure?: "throw" | "timeout";
      };
    }
  ) {
    this.armedInternalFailpoint = options.internalFailpoint;
  }

  async readPosture(): Promise<FixtureGatewayPosture> {
    return {
      writeMode: this.activeDomain === null ? "disabled" : "enabled",
      enabledDomains: this.activeDomain === null ? [] : [this.activeDomain],
      approvalProvider: this.activeDomain === null ? "NYXID" : "LOCAL",
      mobileDeliveryCount: 0
    };
  }

  async setActiveDomain(domain: FixtureDomain | null): Promise<void> {
    if (domain !== null && this.activeDomain !== null && this.activeDomain !== domain) {
      throw new Error("only one fixture domain can be enabled");
    }
    this.activeDomain = domain;
  }

  async findIntent(input: {
    readonly idempotencyKey: string;
  }): Promise<FixtureIntentRecovery> {
    const intent = [...this.intents.values()].find(({ step }) => step.idempotencyKey === input.idempotencyKey);
    if (intent === undefined) return { status: "NOT_FOUND" };
    const base = {
      operation: intent.step.operation,
      preparePath: intent.prepareRequest.preparePath,
      prepareId: intent.prepareId,
      previewDigest: intent.previewDigest,
      persistedIntentPayloadHash: intent.persistedIntentPayloadHash,
      workflowId: intent.workflowId,
      idempotencyKey: intent.step.idempotencyKey,
      ...(intent.approvalDigest === undefined ? {} : { approvalDigest: intent.approvalDigest }),
      signedCount: intent.signedCount,
      broadcastCount: intent.broadcastCount,
      effectCount: intent.effectCount
    };
    if (intent.status === "CONFIRMED") {
      return {
        ...base,
        status: "CONFIRMED",
        transactionId: intent.observation!.transactionId
      };
    }
    return { ...base, status: intent.status };
  }

  async prepare(input: FixturePrepareRequest) {
    const step = this.plan.steps.find(({ stepId }) => stepId === input.stepId)!;
    this.prepareCallsByStep.set(step.stepId, (this.prepareCallsByStep.get(step.stepId) ?? 0) + 1);
    if (this.intents.has(step.stepId)) throw new Error("replacement prepare attempted");
    const intent: FakeIntent = {
      step,
      prepareRequest: structuredClone(input),
      workflowId: input.expectedWorkflowId ?? `actual-${input.logicalWorkflowId}`,
      persistedIntentPayloadHash: fixtureDigest({ path: input.preparePath, body: input.body }),
      prepareId: `prepare-${step.stepId.toLowerCase()}`,
      previewDigest: digestFor(this.plan.steps.indexOf(step) + 5),
      status: "PREPARED",
      signedCount: 0,
      broadcastCount: 0,
      effectCount: 0
    };
    this.intents.set(step.stepId, intent);
    return {
      prepareId: intent.prepareId,
      previewDigest: intent.previewDigest,
      operation: input.operation,
      preparePath: input.preparePath,
      persistedIntentPayloadHash: intent.persistedIntentPayloadHash,
      workflowId: intent.workflowId,
      idempotencyKey: step.idempotencyKey
    };
  }

  async approveLocal(input: {
    readonly prepareId: string;
    readonly previewDigest: string;
    readonly decisionOwner: string;
  }) {
    const intent = this.intentByPrepare(input.prepareId);
    intent.approvalDigest = digestFor(this.plan.steps.indexOf(intent.step) + 7);
    intent.status = "APPROVED";
    return {
      status: "APPROVED" as const,
      provider: "LOCAL" as const,
      durable: true,
      decisionOwner: input.decisionOwner,
      mobileDeliveryCount: 0,
      approvalDigest: intent.approvalDigest
    };
  }

  async send(input: { readonly prepareId: string }) {
    const intent = this.intentByPrepare(input.prepareId);
    this.sendCallsByStep.set(intent.step.stepId, (this.sendCallsByStep.get(intent.step.stepId) ?? 0) + 1);
    if (intent.signedCount !== 0 || intent.broadcastCount !== 0) throw new Error("duplicate send attempted");
    intent.signedCount = 1;
    if (this.consumeInternal("AFTER_SIGN", intent)) throw new Error("crash after signing");
    intent.broadcastCount = 1;
    intent.status = "PENDING";
    intent.effectCount = 1;
    intent.observation = observationFor(this.plan, intent.step, this.options);
    if (this.consumeInternal("AFTER_BROADCAST", intent)) throw new Error("crash after broadcast");
    if (this.consumeInternal("AFTER_PROVIDER_RESPONSE", intent)) throw new Error("crash after provider response");
    return { prepareId: intent.prepareId, status: "SENT" as const };
  }

  async reconcile(
    input: { readonly prepareId: string; readonly stepId: string },
    context?: FixtureGatewayCallContext
  ): Promise<FixtureReconciliation> {
    const intent = this.intentByPrepare(input.prepareId);
    if (intent.step.stepId !== input.stepId) return { status: "QUARANTINED", ...intentCounters(intent) };
    const mutation = this.options.reconciliationMutation;
    if (mutation !== undefined) {
      intent[mutation.counter] += 1;
      intent.status = mutation.status;
      if (mutation.failure === "throw") throw new Error("reconcile failed after a side effect");
      if (mutation.failure === "timeout") await waitForAbort(context);
      return { status: mutation.status, ...intentCounters(intent) };
    }
    if (intent.broadcastCount === 0) {
      return { status: "UNKNOWN", ...intentCounters(intent) };
    }
    intent.status = "CONFIRMED";
    return {
      status: "CONFIRMED",
      prepareId: intent.prepareId,
      transactionId: intent.observation!.transactionId,
      signedCount: intent.signedCount,
      broadcastCount: intent.broadcastCount,
      effectCount: intent.effectCount as 1
    };
  }

  async observeConfirmedEffect(input: {
    readonly prepareId: string;
    readonly stepId: string;
    readonly transactionId: string;
  }) {
    const intent = this.intentByPrepare(input.prepareId);
    if (intent.step.stepId !== input.stepId || intent.observation === undefined) {
      throw new Error("confirmed fixture effect is unavailable");
    }
    this.confirmedObservationCalls += 1;
    if (this.options.confirmedObserverDrift === "missing") return undefined as never;
    const observation = structuredClone(intent.observation);
    return {
      prepareId: intent.prepareId,
      stepId: intent.step.stepId,
      transactionId: this.options.confirmedObserverDrift === "transaction"
        ? digestFor(999)
        : input.transactionId,
      observedStateDigest: this.options.confirmedObserverDrift === "state"
        ? digestFor(998)
        : observation.observedStateDigest,
      publicNodeConfirmed: true as const,
      confirmedExposure: { valueRaw: "0", newAllowanceRaw: "0", feeReserveRaw: "1" },
      observation
    };
  }

  private consumeInternal(point: InternalFailpoint, intent: FakeIntent): boolean {
    if (intent.step.stepId !== this.plan.steps[0]!.stepId || this.armedInternalFailpoint !== point) return false;
    this.armedInternalFailpoint = undefined;
    intent.status = point === "AFTER_SIGN" ? "UNKNOWN" : "PENDING";
    return true;
  }

  private intentByPrepare(prepareId: string): FakeIntent {
    const intent = [...this.intents.values()].find((entry) => entry.prepareId === prepareId);
    if (intent === undefined) throw new Error("unknown prepare ID");
    return intent;
  }
}

function createReadiness(
  plan: ReviewedFixturePlan,
  gateway: FakeFixtureGateway
): FixtureReadinessBoundary {
  return {
    async evaluate({ step, checkedAt }) {
      const predecessorBindings = step.predecessorStepIds.map((stepId) => {
        const predecessor = gateway.intents.get(stepId);
        if (predecessor?.observation === undefined) throw new Error("predecessor is not confirmed");
        return {
          stepId,
          effectDigest: predecessor.observation.effectDigest,
          stateDigest: predecessor.observation.observedStateDigest
        };
      });
      return {
        status: "READY",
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
        predecessorBindings,
        observedStateDigest: observationFor(plan, step).observedStateDigest,
        prepareFacts: fixturePrepareFacts(plan, step)
      };
    }
  };
}

function observationFor(
  plan: ReviewedFixturePlan,
  step: FixturePlanStep,
  options: {
    readonly duplicateField?: "transactionId" | "effectDigest";
    readonly mixedPrefixDuplicateField?: "transactionId" | "effectDigest";
    readonly aelfScanMismatch?: "transaction" | "chain";
    readonly wrongEffectKind?: boolean;
  } = {}
): FixturePublicObservation {
  const index = plan.steps.indexOf(step);
  const duplicateSource = index === 1 ? plan.steps[0]! : step;
  const duplicateIndex = plan.steps.indexOf(duplicateSource);
  const duplicateField = options.duplicateField ?? options.mixedPrefixDuplicateField;
  const txId = digestFor((duplicateField === "transactionId" ? duplicateIndex : index) * 3 + 1);
  const effectDigest = digestFor((duplicateField === "effectDigest" ? duplicateIndex : index) * 3 + 2);
  const urlChainId = options.aelfScanMismatch === "chain"
    ? step.chainId === "AELF" ? "tDVV" : "AELF"
    : step.chainId;
  const urlTransactionId = options.aelfScanMismatch === "transaction" ? digestFor(999) : txId;
  return {
    symbol: step.domain === "NFT" && ![
      "NFT-SEED-PAYMENT-APPROVE", "NFT-SEED-PURCHASE", "NFT-COLLECTION-APPROVE",
      "NFT-COLLECTION-CREATE"
    ].includes(step.stepId) ? "NYXART-1" : step.domain === "NFT" ? "NYXART-0" : "NYXGOV",
    publicId: step.stepId === "DAO-CREATE"
      ? "2".repeat(64)
      : step.stepId === "DAO-PROPOSAL" ? "6".repeat(64) : `fixture-${step.stepId.toLowerCase()}`,
    amountRaw: "0",
    transactionId: options.mixedPrefixDuplicateField === "transactionId" && index === 1 ? txId : `tx:${txId}`,
    aelfScanUrl: `https://testnet.aelfscan.io/${urlChainId}/tx/${urlTransactionId}`,
    effectKind: options.wrongEffectKind && index === 1 ? "WRONG_EFFECT" : step.operation,
    effectDigest: options.mixedPrefixDuplicateField === "effectDigest" && index === 1
      ? `sha256:${effectDigest}`
      : effectDigest,
    observedStateDigest: digestFor(index * 3 + 3)
  };
}

function fixturePrepareFacts(plan: ReviewedFixturePlan, step: FixturePlanStep) {
  const kind = step.stepId;
  if (kind === "FT-SEED-PAYMENT-APPROVE" || kind === "FT-SEED-PURCHASE") {
    return {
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
    } as const;
  }
  if (kind === "DAO-PROPOSAL") {
    return {
      kind,
      daoId: "2".repeat(64),
      schemeAddress: `ELF_${"C".repeat(48)}_tDVV`,
      voteSchemeId: "3".repeat(64),
      activeTimePeriod: "3600",
      activeStartTime: "0",
      activeEndTime: "0",
      daoContract: `ELF_${"D".repeat(48)}_tDVV`,
      proposalToken: "4".repeat(64)
    } as const;
  }
  if (kind === "DAO-VOTE") {
    return { kind, daoId: "2".repeat(64), votingItemId: "3".repeat(64), votingToken: "NYXGOV" } as const;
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
    return { kind, symbol: "NYXART-0", maxPrice: "2.5", quoteDigest: issuedQuote.quoteDigest, issuedQuote } as const;
  }
  if (kind === "NFT-COLLECTION-APPROVE" || kind === "NFT-COLLECTION-CREATE") {
    return { kind, seedSymbol: "SEED-321", maxFee: "0.1" } as const;
  }
  if (kind === "NFT-ITEM-CREATE") return { kind, symbol: "NYXART-1", maxFee: "0.1" } as const;
  if (kind === "NFT-LIST-APPROVE" || kind === "NFT-LIST") {
    return { kind, paymentAmount: "0.001", listingDurationSeconds: 3600 } as const;
  }
  if (kind === "NFT-BUY-APPROVE" || kind === "NFT-BUY") {
    return { kind, listingId: "provider-listing-18", maxPayment: "0.001" } as const;
  }
  return { kind } as const;
}

function digestFor(seed: number): string {
  return seed.toString(16).padStart(64, "0");
}

function intentCounters(intent: FakeIntent) {
  return {
    signedCount: intent.signedCount,
    broadcastCount: intent.broadcastCount,
    effectCount: intent.effectCount
  };
}

async function waitForAbort(context?: FixtureGatewayCallContext): Promise<never> {
  return await new Promise<never>((_resolve, reject) => {
    const rejectForAbort = () => reject(context?.signal.reason ?? new Error("reconciliation aborted"));
    if (context?.signal.aborted === true) {
      rejectForAbort();
      return;
    }
    context?.signal.addEventListener("abort", rejectForAbort, { once: true });
  });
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
    expiresAt: "2030-01-01T00:00:00.000Z"
  }));
}
