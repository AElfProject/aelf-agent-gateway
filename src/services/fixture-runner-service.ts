import type {
  FixtureGatewayBoundary,
  FixtureIntentRecovery,
  FixturePreparedIntent,
  FixtureReconciliation
} from "../adapters/fixture-gateway-client.js";
import {
  FixtureClosureError,
  bindFixturePredecessors,
  clearFixtureLedgerStop,
  createInitialFixtureLedger,
  fixtureDigest,
  projectPublicFixtureEvidence,
  releaseFixtureExposure,
  reserveFixtureExposure,
  settleFixtureExposure,
  transitionFixtureStep,
  updateFixtureLedger,
  type FixtureDomain,
  type FixturePlanStep,
  type FixturePredecessorBinding,
  type PrivateFixtureLedger,
  type PrivateFixtureStep,
  type PublicFixtureEvidence,
  type ReviewedFixturePlan
} from "../domain/fixture-closure.js";
import type {
  FixtureReadinessBoundary,
  FixtureReadinessResult
} from "./fixture-readiness-service.js";

export interface FixtureLedgerRepository {
  load(): Promise<PrivateFixtureLedger | undefined>;
  create(ledger: PrivateFixtureLedger): Promise<void>;
  save(ledger: PrivateFixtureLedger): Promise<void>;
}

export interface FixtureRunnerClock {
  now(): Date;
}

export const FIXTURE_RUNNER_FAILPOINTS = [
  "BEFORE_PREPARE",
  "AFTER_PREPARE",
  "BEFORE_APPROVAL",
  "AFTER_APPROVAL",
  "BEFORE_SEND",
  "BEFORE_SIGN",
  "AFTER_SEND",
  "BEFORE_RECONCILE",
  "AFTER_RECONCILE",
  "AFTER_INTENT"
] as const;
export type FixtureRunnerFailpoint = (typeof FIXTURE_RUNNER_FAILPOINTS)[number];

export interface FixtureRunnerResult {
  readonly mode: "PREFLIGHT" | "STOPPED" | "COMPLETE";
  readonly exitCode: 0 | 1;
  readonly stopCode?: string;
  readonly publicEvidence: PublicFixtureEvidence;
}

export interface FixtureRunnerDependencies {
  readonly gateway: FixtureGatewayBoundary;
  readonly readiness: FixtureReadinessBoundary;
  readonly repository: FixtureLedgerRepository;
  readonly clock?: FixtureRunnerClock;
  readonly failpoint?: (
    point: FixtureRunnerFailpoint,
    step: FixturePlanStep
  ) => void | Promise<void>;
}

interface StepOutcome {
  readonly ledger: PrivateFixtureLedger;
  readonly stopCode?: string;
}

export class FixtureRunnerService {
  private readonly clock: FixtureRunnerClock;

  constructor(private readonly dependencies: FixtureRunnerDependencies) {
    this.clock = dependencies.clock ?? { now: () => new Date() };
  }

  async run(input: {
    readonly plan: ReviewedFixturePlan;
    readonly execute: boolean;
  }): Promise<FixtureRunnerResult> {
    let ledger = await this.loadOrCreate(input.plan);
    let stopCode: string | undefined;
    let lifecycleError = false;
    try {
      const openingPosture = await this.dependencies.gateway.readPosture();
      if (!isDisabledPosture(openingPosture)) {
        stopCode = "WRITES_NOT_DISABLED_AT_START";
      } else {
        ledger = await this.persist(updateFixtureLedger(ledger, {
          postureChecks: Object.freeze({ ...ledger.postureChecks, startDisabled: true })
        }));
      }

      if (stopCode === undefined && !input.execute) {
        ledger = await this.persist(updateFixtureLedger(ledger, { mode: "PREFLIGHT" }));
      } else if (stopCode === undefined) {
        ledger = await this.persist(updateFixtureLedger(clearFixtureLedgerStop(ledger), {
          mode: "EXECUTING"
        }));
        for (const step of input.plan.steps) {
          const current = requirePrivateStep(ledger, step.stepId);
          if (current.state === "CONFIRMED") continue;
          const outcome = await this.executeStep(input.plan, ledger, step);
          ledger = outcome.ledger;
          stopCode = outcome.stopCode;
          if (stopCode !== undefined) break;
        }
      }
    } catch {
      lifecycleError = true;
      stopCode = "RUNNER_ERROR";
    } finally {
      const durableLedger = await this.dependencies.repository.load().catch(() => undefined);
      if (
        durableLedger !== undefined && durableLedger.runId === input.plan.runId &&
        durableLedger.planDigest === fixtureDigest(input.plan)
      ) {
        ledger = durableLedger;
      }
      const shutdown = await this.disableAndVerify().catch(() => false);
      const checks = {
        ...ledger.postureChecks,
        ...(lifecycleError ? { errorDisabled: shutdown } : {}),
        exitDisabled: shutdown
      };
      if (!shutdown) stopCode = "WRITE_SHUTDOWN_FAILED";
      const complete = stopCode === undefined && input.execute &&
        ledger.steps.every(({ state }) => state === "CONFIRMED");
      ledger = updateFixtureLedger(ledger, {
        activeDomain: null,
        mode: complete ? "COMPLETE" : stopCode === undefined ? "PREFLIGHT" : "STOPPED",
        postureChecks: Object.freeze(checks),
        ...(stopCode === undefined ? {} : { stopCode }),
        updatedAt: now(this.clock)
      });
      await this.dependencies.repository.save(ledger);
    }

    return Object.freeze({
      mode: ledger.mode === "COMPLETE" ? "COMPLETE" : ledger.mode === "PREFLIGHT" ? "PREFLIGHT" : "STOPPED",
      exitCode: ledger.mode === "COMPLETE" || ledger.mode === "PREFLIGHT" ? 0 : 1,
      ...(stopCode === undefined ? {} : { stopCode }),
      publicEvidence: projectPublicFixtureEvidence(ledger)
    });
  }

  private async executeStep(
    plan: ReviewedFixturePlan,
    ledger: PrivateFixtureLedger,
    step: FixturePlanStep
  ): Promise<StepOutcome> {
    const recovered = await this.dependencies.gateway.findIntent({
      workflowId: step.workflowId,
      idempotencyKey: step.idempotencyKey,
      requestDigest: step.requestDigest
    });
    if (!recoveryMatches(step, recovered)) {
      return { ledger, stopCode: "IMMUTABLE_INTENT_DRIFT" };
    }
    if (recovered.status === "CONFIRMED") {
      return await this.confirmRecovered(plan, ledger, step, recovered);
    }
    if (
      recovered.status === "SENT" || recovered.status === "PENDING" ||
      recovered.status === "UNKNOWN"
    ) {
      return await this.reconcileOnly(plan, ledger, step, recovered);
    }
    if (recovered.status === "FAILED" || recovered.status === "QUARANTINED") {
      return { ledger, stopCode: recovered.status === "FAILED" ? "INTENT_FAILED" : "INTENT_QUARANTINED" };
    }
    const current = requirePrivateStep(ledger, step.stepId);
    if (
      recovered.status === "NOT_FOUND" &&
      ["PREPARED", "APPROVED", "SENT", "RECONCILING"].includes(current.state)
    ) {
      return { ledger, stopCode: "MISSING_DURABLE_INTENT" };
    }

    const firstRead = await this.readFresh(plan, step);
    if (firstRead.status === "BLOCKED") {
      return await this.stopBeforePrepare(ledger, step, firstRead.blockerCode);
    }
    if (!readinessMatches(plan, step, firstRead, ledger)) {
      return await this.stopBeforePrepare(ledger, step, "READINESS_DRIFT");
    }
    ledger = bindFixturePredecessors(ledger, step.stepId, firstRead.predecessorBindings);
    try {
      ledger = reserveFixtureExposure(ledger, step.stepId, {
        valueRaw: firstRead.valueRaw,
        newAllowanceRaw: firstRead.newAllowanceRaw,
        feeReserveRaw: firstRead.feeReserveRaw
      });
      ledger = await this.persist(withTimestamp(ledger, this.clock));
    } catch (error) {
      if (!(error instanceof FixtureClosureError) || error.code !== "FIXTURE_CAP_EXCEEDED") throw error;
      return { ledger, stopCode: "CAP_EXCEEDED" };
    }

    if (recovered.status === "PREPARED" || recovered.status === "APPROVED") {
      ledger = hydrateRecoveredState(ledger, step, recovered);
      ledger = await this.persist(withTimestamp(ledger, this.clock));
    }

    const enabled = await this.enableAndVerify(step.domain);
    if (!enabled) return { ledger, stopCode: "DOMAIN_ENABLE_FAILED" };
    ledger = await this.persist(updateFixtureLedger(ledger, {
      activeDomain: step.domain,
      updatedAt: now(this.clock)
    }));

    const finalRead = await this.readFresh(plan, step);
    if (
      finalRead.status === "BLOCKED" ||
      !readinessMatches(plan, step, finalRead, ledger) ||
      !sameFreshRead(firstRead, finalRead)
    ) {
      if (recovered.status === "NOT_FOUND") ledger = releaseFixtureExposure(ledger, step.stepId);
      return { ledger: await this.persist(withTimestamp(ledger, this.clock)), stopCode: "PREDECESSOR_OR_READINESS_DRIFT" };
    }

    let prepared: FixturePreparedIntent;
    const currentAfterRecovery = requirePrivateStep(ledger, step.stepId);
    if (recovered.status === "PREPARED" || recovered.status === "APPROVED") {
      prepared = {
        prepareId: recovered.prepareId,
        previewDigest: recovered.previewDigest,
        requestDigest: recovered.requestDigest,
        workflowId: recovered.workflowId,
        idempotencyKey: recovered.idempotencyKey
      };
    } else {
      await this.trigger("BEFORE_PREPARE", step);
      prepared = await this.dependencies.gateway.prepare({
        stepId: step.stepId,
        operation: step.operation,
        chainId: step.chainId,
        domain: step.domain,
        walletRole: step.walletRole,
        walletId: plan.wallets[step.walletRole].walletId,
        workflowId: step.workflowId,
        idempotencyKey: step.idempotencyKey,
        requestDigest: step.requestDigest,
        predecessorBindings: finalRead.predecessorBindings
      });
      assertPreparedBinding(step, prepared);
      await this.trigger("AFTER_PREPARE", step);
      ledger = transitionFixtureStep(ledger, step.stepId, "PREPARED", {
        prepareId: prepared.prepareId,
        previewDigest: prepared.previewDigest
      });
      ledger = await this.persist(withTimestamp(ledger, this.clock));
    }

    let approvalDigest = recovered.status === "APPROVED" ? recovered.approvalDigest : undefined;
    if (approvalDigest === undefined) {
      await this.trigger("BEFORE_APPROVAL", step);
      const approval = await this.dependencies.gateway.approveLocal({
        prepareId: prepared.prepareId,
        previewDigest: prepared.previewDigest,
        decisionOwner: plan.wallets[step.walletRole].ownerNyxUserId
      });
      if (
        approval.status !== "APPROVED" || approval.provider !== "LOCAL" || !approval.durable ||
        approval.decisionOwner !== plan.wallets[step.walletRole].ownerNyxUserId ||
        approval.mobileDeliveryCount !== 0 || approval.approvalDigest === undefined ||
        !/^[0-9a-f]{64}$/u.test(approval.approvalDigest)
      ) {
        return { ledger, stopCode: "LOCAL_APPROVAL_INVALID" };
      }
      approvalDigest = approval.approvalDigest;
      await this.trigger("AFTER_APPROVAL", step);
      ledger = transitionFixtureStep(ledger, step.stepId, "APPROVED", {
        prepareId: prepared.prepareId,
        previewDigest: prepared.previewDigest,
        approvalDigest
      });
      ledger = await this.persist(withTimestamp(ledger, this.clock));
    }

    await this.trigger("BEFORE_SEND", step);
    await this.trigger("BEFORE_SIGN", step);
    const sent = await this.dependencies.gateway.send({ prepareId: prepared.prepareId });
    if (sent.prepareId !== prepared.prepareId) return { ledger, stopCode: "SEND_IDENTITY_DRIFT" };
    ledger = transitionFixtureStep(ledger, step.stepId, "SENT", {
      prepareId: prepared.prepareId,
      previewDigest: prepared.previewDigest,
      approvalDigest
    });
    ledger = await this.persist(withTimestamp(ledger, this.clock));
    await this.trigger("AFTER_SEND", step);
    return await this.reconcilePrepared(plan, ledger, step, prepared.prepareId);
  }

  private async reconcileOnly(
    plan: ReviewedFixturePlan,
    ledger: PrivateFixtureLedger,
    step: FixturePlanStep,
    recovery: Exclude<FixtureIntentRecovery, { readonly status: "NOT_FOUND" | "CONFIRMED" }>
  ): Promise<StepOutcome> {
    const current = requirePrivateStep(ledger, step.stepId);
    if (current.reservationId === undefined) return { ledger, stopCode: "RECOVERY_RESERVATION_MISSING" };
    if (recovery.approvalDigest === undefined) return { ledger, stopCode: "IMMUTABLE_INTENT_DRIFT" };
    ledger = hydrateRecoveredState(ledger, step, recovery);
    ledger = transitionFixtureStep(ledger, step.stepId, "RECONCILING", {
      prepareId: recovery.prepareId,
      previewDigest: recovery.previewDigest,
      ...(recovery.approvalDigest === undefined ? {} : { approvalDigest: recovery.approvalDigest })
    });
    ledger = await this.persist(withTimestamp(ledger, this.clock));
    return await this.reconcilePrepared(plan, ledger, step, recovery.prepareId);
  }

  private async reconcilePrepared(
    plan: ReviewedFixturePlan,
    ledger: PrivateFixtureLedger,
    step: FixturePlanStep,
    prepareId: string
  ): Promise<StepOutcome> {
    await this.trigger("BEFORE_RECONCILE", step);
    const reconciled = await this.dependencies.gateway.reconcile({ prepareId, stepId: step.stepId });
    await this.trigger("AFTER_RECONCILE", step);
    if (reconciled.status !== "CONFIRMED") {
      if (reconciled.status === "FAILED") return { ledger, stopCode: "INTENT_FAILED" };
      if (reconciled.status === "QUARANTINED") return { ledger, stopCode: "INTENT_QUARANTINED" };
      const current = requirePrivateStep(ledger, step.stepId);
      if (
        current.previewDigest === undefined || current.approvalDigest === undefined
      ) {
        return { ledger, stopCode: "IMMUTABLE_INTENT_DRIFT" };
      }
      ledger = transitionFixtureStep(ledger, step.stepId, "RECONCILING", {
        prepareId,
        previewDigest: current.previewDigest,
        approvalDigest: current.approvalDigest
      });
      ledger = await this.persist(withTimestamp(ledger, this.clock));
      return { ledger, stopCode: reconciled.status === "UNKNOWN" ? "UNKNOWN_RECONCILIATION" : "PENDING_RECONCILIATION" };
    }
    return await this.confirmReconciliation(plan, ledger, step, reconciled);
  }

  private async confirmRecovered(
    plan: ReviewedFixturePlan,
    ledger: PrivateFixtureLedger,
    step: FixturePlanStep,
    recovery: Extract<FixtureIntentRecovery, { readonly status: "CONFIRMED" }>
  ): Promise<StepOutcome> {
    if (
      recovery.signedCount > 1 || recovery.broadcastCount > 1 || recovery.effectCount !== 1 ||
      requirePrivateStep(ledger, step.stepId).reservationId === undefined
    ) {
      return { ledger, stopCode: "EXACTLY_ONCE_VIOLATION" };
    }
    if (recovery.approvalDigest === undefined) return { ledger, stopCode: "IMMUTABLE_INTENT_DRIFT" };
    ledger = hydrateRecoveredState(ledger, step, recovery);
    const recoveredCurrent = requirePrivateStep(ledger, step.stepId);
    if (recoveredCurrent.state === "APPROVED") {
      ledger = transitionFixtureStep(ledger, step.stepId, "RECONCILING", {
        prepareId: recovery.prepareId,
        previewDigest: recovery.previewDigest,
        approvalDigest: recovery.approvalDigest
      });
    }
    const reconciled: Extract<FixtureReconciliation, { readonly status: "CONFIRMED" }> = {
      status: "CONFIRMED",
      prepareId: recovery.prepareId,
      publicNodeConfirmed: true,
      signedCount: recovery.signedCount,
      broadcastCount: recovery.broadcastCount,
      effectCount: 1,
      confirmedExposure: recovery.confirmedExposure,
      observation: recovery.observation
    };
    return await this.confirmReconciliation(plan, ledger, step, reconciled);
  }

  private async confirmReconciliation(
    plan: ReviewedFixturePlan,
    ledger: PrivateFixtureLedger,
    step: FixturePlanStep,
    reconciled: Extract<FixtureReconciliation, { readonly status: "CONFIRMED" }>
  ): Promise<StepOutcome> {
    const current = requirePrivateStep(ledger, step.stepId);
    if (
      !reconciled.publicNodeConfirmed || reconciled.prepareId !== current.prepareId ||
      reconciled.signedCount > 1 || reconciled.broadcastCount > 1 || reconciled.effectCount !== 1
    ) {
      return { ledger, stopCode: "EXACTLY_ONCE_VIOLATION" };
    }
    if (
      current.prepareId === undefined || current.previewDigest === undefined ||
      current.approvalDigest === undefined
    ) {
      return { ledger, stopCode: "IMMUTABLE_INTENT_DRIFT" };
    }
    const confirmedRead = await this.readFresh(plan, step);
    if (
      confirmedRead.status !== "READY" || !readinessMatches(plan, step, confirmedRead, ledger) ||
      confirmedRead.observedStateDigest !== reconciled.observation.observedStateDigest
    ) {
      return { ledger, stopCode: "PUBLIC_STATE_DISAGREEMENT" };
    }
    ledger = settleFixtureExposure(ledger, step.stepId, {
      ...reconciled.confirmedExposure,
      transactionId: reconciled.observation.transactionId,
      effectDigest: reconciled.observation.effectDigest
    });
    ledger = transitionFixtureStep(ledger, step.stepId, "CONFIRMED", {
      prepareId: current.prepareId,
      previewDigest: current.previewDigest,
      approvalDigest: current.approvalDigest,
      publicObservation: reconciled.observation
    });
    ledger = await this.persist(withTimestamp(ledger, this.clock));
    const disabled = await this.disableAndVerify();
    if (!disabled) return { ledger, stopCode: "WRITE_SHUTDOWN_FAILED" };
    const checks = {
      ...ledger.postureChecks,
      afterIntentDisabledCount: ledger.postureChecks.afterIntentDisabledCount + 1
    };
    ledger = await this.persist(updateFixtureLedger(ledger, {
      activeDomain: null,
      postureChecks: Object.freeze(checks),
      updatedAt: now(this.clock)
    }));
    await this.trigger("AFTER_INTENT", step);
    return { ledger };
  }

  private async readFresh(
    plan: ReviewedFixturePlan,
    step: FixturePlanStep
  ): Promise<FixtureReadinessResult> {
    return await this.dependencies.readiness.evaluate({
      plan,
      step,
      checkedAt: now(this.clock)
    });
  }

  private async stopBeforePrepare(
    ledger: PrivateFixtureLedger,
    step: FixturePlanStep,
    stopCode: string
  ): Promise<StepOutcome> {
    const current = requirePrivateStep(ledger, step.stepId);
    if (current.reservationId !== undefined && current.prepareId === undefined) {
      ledger = releaseFixtureExposure(ledger, step.stepId);
      ledger = await this.persist(withTimestamp(ledger, this.clock));
    }
    return { ledger, stopCode };
  }

  private async enableAndVerify(domain: FixtureDomain): Promise<boolean> {
    await this.dependencies.gateway.setActiveDomain(domain);
    const posture = await this.dependencies.gateway.readPosture();
    return posture.writeMode === "enabled" && posture.approvalProvider === "LOCAL" &&
      posture.mobileDeliveryCount === 0 && posture.enabledDomains.length === 1 &&
      posture.enabledDomains[0] === domain;
  }

  private async disableAndVerify(): Promise<boolean> {
    await this.dependencies.gateway.setActiveDomain(null);
    return isDisabledPosture(await this.dependencies.gateway.readPosture());
  }

  private async loadOrCreate(plan: ReviewedFixturePlan): Promise<PrivateFixtureLedger> {
    const existing = await this.dependencies.repository.load();
    if (existing !== undefined) {
      if (
        existing.runId !== plan.runId || existing.revision !== plan.revision ||
        existing.planDigest !== fixtureDigest(plan) || existing.mobileDeliveryCount !== 0
      ) {
        throw new Error("Fixture ledger does not match the reviewed plan");
      }
      return existing;
    }
    const ledger = createInitialFixtureLedger(plan, now(this.clock));
    await this.dependencies.repository.create(ledger);
    return ledger;
  }

  private async persist(ledger: PrivateFixtureLedger): Promise<PrivateFixtureLedger> {
    await this.dependencies.repository.save(ledger);
    return ledger;
  }

  private async trigger(point: FixtureRunnerFailpoint, step: FixturePlanStep): Promise<void> {
    await this.dependencies.failpoint?.(point, step);
  }
}

function recoveryMatches(step: FixturePlanStep, recovery: FixtureIntentRecovery): boolean {
  if (recovery.status === "NOT_FOUND") return true;
  return recovery.workflowId === step.workflowId && recovery.idempotencyKey === step.idempotencyKey &&
    recovery.requestDigest === step.requestDigest && recovery.signedCount <= 1 &&
    recovery.broadcastCount <= 1 && recovery.effectCount <= 1;
}

function hydrateRecoveredState(
  ledger: PrivateFixtureLedger,
  step: FixturePlanStep,
  recovery: Exclude<FixtureIntentRecovery, { readonly status: "NOT_FOUND" }>
): PrivateFixtureLedger {
  let current = requirePrivateStep(ledger, step.stepId);
  if (current.state === "PLANNED") {
    throw new Error("Recovered fixture intent is missing its durable reservation");
  }
  if (current.state === "READINESS") {
    ledger = transitionFixtureStep(ledger, step.stepId, "PREPARED", {
      prepareId: recovery.prepareId,
      previewDigest: recovery.previewDigest
    });
    current = requirePrivateStep(ledger, step.stepId);
  }
  if (
    recovery.approvalDigest !== undefined && current.state === "PREPARED"
  ) {
    ledger = transitionFixtureStep(ledger, step.stepId, "APPROVED", {
      prepareId: recovery.prepareId,
      previewDigest: recovery.previewDigest,
      approvalDigest: recovery.approvalDigest
    });
  }
  return ledger;
}

function readinessMatches(
  plan: ReviewedFixturePlan,
  step: FixturePlanStep,
  readiness: Extract<FixtureReadinessResult, { readonly status: "READY" }>,
  ledger: PrivateFixtureLedger
): boolean {
  const wallet = plan.wallets[step.walletRole];
  if (
    readiness.walletRole !== step.walletRole || readiness.walletAddress !== wallet.address ||
    readiness.ownerNyxUserId !== wallet.ownerNyxUserId || readiness.chainId !== step.chainId ||
    readiness.domain !== step.domain || readiness.contractSetHash !== plan.contractSetHashes[step.chainId] ||
    readiness.descriptorHash !== plan.descriptorHashes[step.domain] ||
    Date.parse(readiness.expiresAt) <= Date.parse(readiness.checkedAt)
  ) {
    return false;
  }
  if (readiness.predecessorBindings.length !== step.predecessorStepIds.length) return false;
  return readiness.predecessorBindings.every((binding, index) => {
    if (binding.stepId !== step.predecessorStepIds[index]) return false;
    const predecessor = ledger.steps.find(({ stepId }) => stepId === binding.stepId);
    return predecessor?.state === "CONFIRMED" &&
      predecessor.publicObservation?.effectDigest === binding.effectDigest &&
      predecessor.publicObservation.observedStateDigest === binding.stateDigest;
  });
}

function sameFreshRead(
  first: Extract<FixtureReadinessResult, { readonly status: "READY" }>,
  second: Extract<FixtureReadinessResult, { readonly status: "READY" }>
): boolean {
  return first.walletRole === second.walletRole && first.walletAddress === second.walletAddress &&
    first.ownerNyxUserId === second.ownerNyxUserId && first.chainId === second.chainId &&
    first.domain === second.domain && first.valueRaw === second.valueRaw &&
    first.newAllowanceRaw === second.newAllowanceRaw && first.feeReserveRaw === second.feeReserveRaw &&
    first.contractSetHash === second.contractSetHash && first.descriptorHash === second.descriptorHash &&
    first.observedStateDigest === second.observedStateDigest &&
    first.predecessorBindings.length === second.predecessorBindings.length &&
    first.predecessorBindings.every((binding, index) => {
      const other = second.predecessorBindings[index];
      return other !== undefined && binding.stepId === other.stepId &&
        binding.effectDigest === other.effectDigest && binding.stateDigest === other.stateDigest;
    });
}

function assertPreparedBinding(step: FixturePlanStep, prepared: FixturePreparedIntent): void {
  if (
    prepared.workflowId !== step.workflowId || prepared.idempotencyKey !== step.idempotencyKey ||
    prepared.requestDigest !== step.requestDigest || !/^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/u.test(prepared.prepareId) ||
    !/^[0-9a-f]{64}$/u.test(prepared.previewDigest)
  ) {
    throw new Error("Fixture prepare identity drifted");
  }
}

function isDisabledPosture(posture: {
  readonly writeMode: string;
  readonly enabledDomains: readonly FixtureDomain[];
  readonly mobileDeliveryCount: number;
}): boolean {
  return posture.writeMode === "disabled" && posture.enabledDomains.length === 0 &&
    posture.mobileDeliveryCount === 0;
}

function withTimestamp(ledger: PrivateFixtureLedger, clock: FixtureRunnerClock): PrivateFixtureLedger {
  return updateFixtureLedger(ledger, { updatedAt: now(clock) });
}

function now(clock: FixtureRunnerClock): string {
  const value = clock.now();
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw new Error("Fixture runner clock returned an invalid value");
  }
  return value.toISOString();
}

function requirePrivateStep(ledger: PrivateFixtureLedger, stepId: string): PrivateFixtureStep {
  const step = ledger.steps.find((entry) => entry.stepId === stepId);
  if (step === undefined) throw new Error("Fixture ledger step is missing");
  return step;
}
