import type {
  FixtureConfirmedEffectObservation,
  FixtureGatewayCallContext,
  FixtureGatewayBoundary,
  FixtureIntentRecovery,
  FixturePreparedIntent,
  FixtureReconciliation
} from "../adapters/fixture-gateway-client.js";
import {
  FixtureClosureError,
  bindFixturePredecessors,
  bindFixturePersistedIntent,
  bindFixtureResolvedPrepare,
  clearFixtureLedgerStop,
  createInitialFixtureLedger,
  fixtureDigest,
  fixtureResolvedRequestHash,
  parseFixturePublicObservation,
  projectPublicFixtureEvidence,
  releaseFixtureExposure,
  reserveFixtureExposure,
  settleFixtureExposure,
  transitionFixtureStep,
  updateFixtureLedger,
  type FixtureDomain,
  type FixtureExposureInput,
  type FixturePlanStep,
  type FixturePredecessorBinding,
  type PrivateFixtureLedger,
  type PrivateFixtureStep,
  type PublicFixtureEvidence,
  type ReviewedFixturePlan,
  type FixtureStepId
} from "../domain/fixture-closure.js";
import { resolveFixturePrepareRequest } from "./fixture-prepare-resolver.js";
import type {
  FixtureExposureForecastBoundary,
  FixtureExposureForecastResult,
  FixtureReadinessBoundary,
  FixtureReadinessPhase,
  FixturePredecessorPublicFact,
  FixtureReadinessResult
} from "./fixture-readiness-service.js";

const maximumRunnerTimeoutMs = 15_000;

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
  readonly exposureForecast?: FixtureExposureForecastBoundary;
  readonly repository: FixtureLedgerRepository;
  readonly clock?: FixtureRunnerClock;
  readonly timeoutMs?: number;
  readonly failpoint?: (
    point: FixtureRunnerFailpoint,
    step: FixturePlanStep
  ) => void | Promise<void>;
}

interface StepOutcome {
  readonly ledger: PrivateFixtureLedger;
  readonly stopCode?: string;
}

interface ReconciliationCounters {
  readonly signedCount: number;
  readonly broadcastCount: number;
  readonly effectCount: number;
}

export class FixtureRunnerService {
  private readonly clock: FixtureRunnerClock;
  private readonly timeoutMs: number;

  constructor(private readonly dependencies: FixtureRunnerDependencies) {
    this.clock = dependencies.clock ?? { now: () => new Date() };
    this.timeoutMs = dependencies.timeoutMs ?? maximumRunnerTimeoutMs;
    if (!Number.isInteger(this.timeoutMs) || this.timeoutMs < 1 || this.timeoutMs > maximumRunnerTimeoutMs) {
      throw new Error("Fixture runner timeout must be between 1 and 15000 milliseconds");
    }
  }

  async run(input: {
    readonly plan: ReviewedFixturePlan;
    readonly execute: boolean;
  }): Promise<FixtureRunnerResult> {
    let ledger = await this.loadOrCreate(input.plan);
    let stopCode: string | undefined;
    let lifecycleError = false;
    try {
      const openingPosture = await this.bounded(
        "GATEWAY_POSTURE_TIMEOUT",
        async (context) => await this.dependencies.gateway.readPosture(context)
      );
      if (!isDisabledPosture(openingPosture)) {
        stopCode = "WRITES_NOT_DISABLED_AT_START";
      } else {
        ledger = await this.persist(updateFixtureLedger(ledger, {
          postureChecks: Object.freeze({ ...ledger.postureChecks, startDisabled: true })
        }));
      }

      if (stopCode === undefined && !input.execute) {
        const outcome = await this.preflight(input.plan, ledger);
        ledger = outcome.ledger;
        stopCode = outcome.stopCode;
        if (stopCode === undefined) {
          ledger = await this.persist(updateFixtureLedger(ledger, { mode: "PREFLIGHT" }));
        }
      } else if (stopCode === undefined) {
        ledger = await this.persist(updateFixtureLedger(clearFixtureLedgerStop(ledger), {
          mode: "EXECUTING"
        }));
        for (const step of input.plan.steps) {
          const outcome = await this.executeStep(input.plan, ledger, step);
          ledger = outcome.ledger;
          stopCode = outcome.stopCode;
          if (stopCode !== undefined) break;
        }
        if (
          stopCode === undefined && ledger.steps.every(({ state }) => state === "CONFIRMED") &&
          !fixtureRunIsComplete(input.plan, ledger)
        ) {
          stopCode = "TERMINAL_EFFECT_INVALID";
        }
      }
    } catch (error) {
      lifecycleError = true;
      stopCode = timeoutStopCode(error) ?? "RUNNER_ERROR";
    } finally {
      const durableLedger = await this.dependencies.repository.load().catch(() => undefined);
      if (
        durableLedger !== undefined && durableLedger.runId === input.plan.runId &&
        durableLedger.planDigest === fixtureDigest(input.plan)
      ) {
        ledger = durableLedger;
      }
      let shutdown = false;
      let shutdownStopCode: string | undefined;
      try {
        shutdown = await this.disableAndVerify();
      } catch (error) {
        shutdownStopCode = timeoutStopCode(error) ?? "WRITE_SHUTDOWN_FAILED";
      }
      const checks = {
        ...ledger.postureChecks,
        ...(lifecycleError ? { errorDisabled: shutdown } : {}),
        exitDisabled: shutdown
      };
      if (!shutdown) stopCode = shutdownStopCode ?? "WRITE_SHUTDOWN_FAILED";
      const complete = stopCode === undefined && input.execute && fixtureRunIsComplete(input.plan, ledger);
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

  private async preflight(
    plan: ReviewedFixturePlan,
    ledger: PrivateFixtureLedger
  ): Promise<StepOutcome> {
    let projection = createInitialFixtureLedger(plan, now(this.clock));
    const forecastByStep = new Map<string, ReadyFixtureExposureForecast>();
    const consumedApprovalStepIds = new Set<string>();
    for (const [stepIndex, step] of plan.steps.entries()) {
      const recovered = await this.findIntent(step, ledger);
      if (recovered.status !== "NOT_FOUND") {
        if (["SENT", "PENDING", "UNKNOWN"].includes(recovered.status)) {
          return { ledger, stopCode: "TRANSACTION_UNCERTAIN" };
        }
        if (!recoveryMatches(requirePrivateStep(ledger, step.stepId), recovered)) {
          return { ledger, stopCode: "IMMUTABLE_INTENT_DRIFT" };
        }
        if (recovered.status === "FAILED") return { ledger, stopCode: "INTENT_FAILED" };
        if (recovered.status === "QUARANTINED") return { ledger, stopCode: "INTENT_QUARANTINED" };
        return { ledger, stopCode: "IMMUTABLE_INTENT_PRESENT" };
      }
      const predecessorProjection = durablePredecessorProjection(ledger, step);
      const readiness = await this.readFresh(
        plan,
        step,
        "PREFLIGHT",
        predecessorProjection,
        durablePredecessorPublicFacts(ledger, step)
      );
      if (readiness.status === "BLOCKED") return { ledger, stopCode: readiness.blockerCode };
      if (
        readiness.status === "DEFERRED"
          ? !validDeferredReadiness(step, predecessorProjection, readiness)
          : predecessorProjection.length !== step.predecessorStepIds.length ||
            !preflightReadinessMatches(plan, step, readiness) ||
            !readinessMatchesProjection(readiness, predecessorProjection)
      ) {
        return { ledger, stopCode: "READINESS_DRIFT" };
      }
      const forecast = await this.forecastExposure(plan, step);
      if (forecast.status === "BLOCKED") return { ledger, stopCode: forecast.blockerCode };
      if (!preflightForecastMatches(step, forecast)) return { ledger, stopCode: "READINESS_DRIFT" };
      try {
        const adjacentApprovalStep = plan.steps[stepIndex - 1];
        const projectedExposure = projectFixturePreflightExposure({
          adjacentApprovalStep,
          adjacentApprovalReadiness: adjacentApprovalStep === undefined
            ? undefined
            : forecastByStep.get(adjacentApprovalStep.stepId),
          consumerStep: step,
          consumerReadiness: forecast,
          approvalAlreadyConsumed: adjacentApprovalStep === undefined
            ? false
            : consumedApprovalStepIds.has(adjacentApprovalStep.stepId)
        });
        projection = reserveFixtureExposure(
          projection,
          step.stepId,
          projectedExposure.exposure
        );
        if (projectedExposure.consumedApprovalStepId !== undefined) {
          consumedApprovalStepIds.add(projectedExposure.consumedApprovalStepId);
        }
        forecastByStep.set(step.stepId, forecast);
      } catch (error) {
        if (!(error instanceof FixtureClosureError) || error.code !== "FIXTURE_CAP_EXCEEDED") throw error;
        return { ledger, stopCode: "CAP_EXCEEDED" };
      }
    }
    return { ledger };
  }

  private async executeStep(
    plan: ReviewedFixturePlan,
    ledger: PrivateFixtureLedger,
    step: FixturePlanStep
  ): Promise<StepOutcome> {
    const recovered = await this.findIntent(step, ledger);
    const current = requirePrivateStep(ledger, step.stepId);
    if (!recoveryMatches(current, recovered)) {
      return { ledger, stopCode: "IMMUTABLE_INTENT_DRIFT" };
    }
    if (current.state === "CONFIRMED") {
      if (recovered.status === "NOT_FOUND") return { ledger, stopCode: "MISSING_DURABLE_INTENT" };
      if (recovered.status !== "CONFIRMED") return { ledger, stopCode: "IMMUTABLE_INTENT_DRIFT" };
      return await this.confirmRecovered(plan, ledger, step, recovered);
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
    if (
      recovered.status === "NOT_FOUND" &&
      ["PREPARED", "APPROVED", "SENT", "RECONCILING"].includes(current.state)
    ) {
      return { ledger, stopCode: "MISSING_DURABLE_INTENT" };
    }

    const predecessorProjection = durablePredecessorProjection(ledger, step);
    const predecessorPublicFacts = durablePredecessorPublicFacts(ledger, step);
    const firstRead = await this.readFresh(
      plan,
      step,
      "PREPARE_FRONTIER",
      predecessorProjection,
      predecessorPublicFacts
    );
    if (firstRead.status === "BLOCKED") {
      return await this.stopBeforePrepare(ledger, step, firstRead.blockerCode);
    }
    if (firstRead.status !== "READY" || !readinessMatches(plan, step, firstRead, ledger)) {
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

    const enabled = await this.enableAndVerify(step.domain);
    if (!enabled) return { ledger, stopCode: "DOMAIN_ENABLE_FAILED" };
    ledger = await this.persist(updateFixtureLedger(ledger, {
      activeDomain: step.domain,
      updatedAt: now(this.clock)
    }));

    const finalRead = await this.readFresh(
      plan,
      step,
      "PREPARE_FRONTIER",
      predecessorProjection,
      predecessorPublicFacts
    );
    if (
      finalRead.status !== "READY" ||
      !readinessMatches(plan, step, finalRead, ledger) ||
      !sameFreshRead(firstRead, finalRead)
    ) {
      if (recovered.status === "NOT_FOUND") ledger = releaseFixtureExposure(ledger, step.stepId);
      return { ledger: await this.persist(withTimestamp(ledger, this.clock)), stopCode: "PREDECESSOR_OR_READINESS_DRIFT" };
    }

    const resolved = resolveFixturePrepareRequest({
      plan,
      ledger,
      stepId: step.stepId as FixtureStepId,
      prepareFacts: finalRead.prepareFacts,
      predecessorBindings: finalRead.predecessorBindings
    });
    ledger = bindFixtureResolvedPrepare(ledger, resolved);
    ledger = await this.persist(withTimestamp(ledger, this.clock));

    let prepared: FixturePreparedIntent;
    const resolvedStep = requirePrivateStep(ledger, step.stepId);
    if (recovered.status === "PREPARED" || recovered.status === "APPROVED") {
      prepared = {
        prepareId: recovered.prepareId,
        previewDigest: recovered.previewDigest,
        operation: recovered.operation,
        preparePath: recovered.preparePath,
        persistedIntentPayloadHash: recovered.persistedIntentPayloadHash,
        workflowId: recovered.workflowId,
        idempotencyKey: recovered.idempotencyKey
      };
      assertPreparedBinding(resolvedStep, prepared);
      ledger = hydrateRecoveredState(ledger, step, recovered);
      ledger = await this.persist(withTimestamp(ledger, this.clock));
    } else {
      await this.trigger("BEFORE_PREPARE", step);
      prepared = await this.bounded("GATEWAY_PREPARE_TIMEOUT", async (context) =>
        await this.dependencies.gateway.prepare({
          stepId: step.stepId,
          operation: step.operation,
          chainId: step.chainId,
          domain: step.domain,
          walletRole: step.walletRole,
          walletId: plan.wallets[step.walletRole].walletId,
          preparePath: resolved.preparePath,
          logicalWorkflowId: resolved.logicalWorkflowId,
          ...(resolved.expectedWorkflowId === undefined
            ? {}
            : { expectedWorkflowId: resolved.expectedWorkflowId }),
          idempotencyKey: resolved.idempotencyKey,
          reviewedRequestDigest: resolved.reviewedRequestDigest,
          resolvedRequestHash: resolved.resolvedRequestHash,
          body: resolved.body,
          predecessorBindings: resolved.predecessorBindings
        }, context));
      await this.trigger("AFTER_PREPARE", step);
      assertPreparedBinding(resolvedStep, prepared);
      ledger = bindFixturePersistedIntent(ledger, step.stepId, {
        resolvedWorkflowId: prepared.workflowId,
        persistedIntentPayloadHash: prepared.persistedIntentPayloadHash
      });
      ledger = transitionFixtureStep(ledger, step.stepId, "PREPARED", {
        prepareId: prepared.prepareId,
        previewDigest: prepared.previewDigest,
        resolvedWorkflowId: prepared.workflowId,
        persistedIntentPayloadHash: prepared.persistedIntentPayloadHash
      });
      ledger = await this.persist(withTimestamp(ledger, this.clock));
    }

    let approvalDigest = recovered.status === "APPROVED" ? recovered.approvalDigest : undefined;
    if (approvalDigest === undefined) {
      await this.trigger("BEFORE_APPROVAL", step);
      const approval = await this.bounded("GATEWAY_APPROVAL_TIMEOUT", async (context) =>
        await this.dependencies.gateway.approveLocal({
          prepareId: prepared.prepareId,
          previewDigest: prepared.previewDigest,
          decisionOwner: plan.wallets[step.walletRole].ownerNyxUserId
        }, context));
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
    const sent = await this.bounded(
      "GATEWAY_SEND_TIMEOUT",
      async (context) => await this.dependencies.gateway.send({ prepareId: prepared.prepareId }, context)
    );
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
    return await this.reconcilePrepared(plan, ledger, step, recovery.prepareId, {
      signedCount: recovery.signedCount,
      broadcastCount: recovery.broadcastCount,
      effectCount: recovery.effectCount
    });
  }

  private async reconcilePrepared(
    plan: ReviewedFixturePlan,
    ledger: PrivateFixtureLedger,
    step: FixturePlanStep,
    prepareId: string,
    recoveryBaseline?: ReconciliationCounters
  ): Promise<StepOutcome> {
    const preReconcile = await this.findIntent(step, ledger);
    if (preReconcile.status === "NOT_FOUND") {
      return { ledger, stopCode: "MISSING_DURABLE_INTENT" };
    }
    if (!recoveryMatches(requirePrivateStep(ledger, step.stepId), preReconcile)) {
      return { ledger, stopCode: "IMMUTABLE_INTENT_DRIFT" };
    }
    if (recoveryBaseline !== undefined) {
      if (countersIncreased(recoveryBaseline, preReconcile)) {
        return { ledger, stopCode: "RECONCILIATION_SIDE_EFFECT" };
      }
      if (!sameCounters(recoveryBaseline, preReconcile)) {
        return { ledger, stopCode: "IMMUTABLE_INTENT_DRIFT" };
      }
    }
    const reconciliationBaseline: ReconciliationCounters = {
      signedCount: preReconcile.signedCount,
      broadcastCount: preReconcile.broadcastCount,
      effectCount: preReconcile.effectCount
    };
    let reconciled: FixtureReconciliation | undefined;
    let reconciliationError: unknown;
    try {
      await this.trigger("BEFORE_RECONCILE", step);
      reconciled = await this.bounded(
        "GATEWAY_RECONCILE_TIMEOUT",
        async (context) => await this.dependencies.gateway.reconcile({ prepareId, stepId: step.stepId }, context)
      );
      await this.trigger("AFTER_RECONCILE", step);
    } catch (error) {
      reconciliationError = error;
    }
    const authoritative = await this.findIntent(step, ledger);
    if (
      countersIncreased(reconciliationBaseline, reconciled) ||
      countersIncreased(reconciliationBaseline, authoritative)
    ) {
      return { ledger, stopCode: "RECONCILIATION_SIDE_EFFECT" };
    }
    if (
      (reconciled !== undefined && !sameCounters(reconciliationBaseline, reconciled)) ||
      authoritative.status === "NOT_FOUND" || !sameCounters(reconciliationBaseline, authoritative) ||
      !recoveryMatches(requirePrivateStep(ledger, step.stepId), authoritative)
    ) {
      return { ledger, stopCode: "IMMUTABLE_INTENT_DRIFT" };
    }
    if (reconciliationError !== undefined) throw reconciliationError;
    if (reconciled === undefined) throw new Error("Fixture reconciliation returned no result");
    if (
      reconciled.status === "CONFIRMED" &&
      (authoritative.status !== "CONFIRMED" ||
        canonicalRunnerTransactionId(authoritative.transactionId) !==
          canonicalRunnerTransactionId(reconciled.transactionId))
    ) {
      return { ledger, stopCode: "IMMUTABLE_INTENT_DRIFT" };
    }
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
      transactionId: recovery.transactionId,
      signedCount: recovery.signedCount,
      broadcastCount: recovery.broadcastCount,
      effectCount: 1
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
      reconciled.prepareId !== current.prepareId || reconciled.signedCount > 1 ||
      reconciled.broadcastCount > 1 || reconciled.effectCount !== 1 ||
      current.prepareId === undefined || current.previewDigest === undefined ||
      current.approvalDigest === undefined
    ) {
      return { ledger, stopCode: "EXACTLY_ONCE_VIOLATION" };
    }
    let confirmedEffect: FixtureConfirmedEffectObservation;
    try {
      if (typeof this.dependencies.gateway.observeConfirmedEffect !== "function") {
        return { ledger, stopCode: "CONFIRMED_EFFECT_INVALID" };
      }
      confirmedEffect = await this.bounded(
        "CONFIRMED_EFFECT_TIMEOUT",
        async (context) => await this.dependencies.gateway.observeConfirmedEffect({
          prepareId: current.prepareId!,
          stepId: step.stepId,
          transactionId: reconciled.transactionId
        }, context)
      );
    } catch (error) {
      if (error instanceof FixtureRunnerTimeoutError) throw error;
      return { ledger, stopCode: "CONFIRMED_EFFECT_INVALID" };
    }
    const parsed = parseConfirmedEffect(confirmedEffect, reconciled, step);
    if (parsed.status === "INVALID") return { ledger, stopCode: parsed.stopCode };
    const { observation, confirmedExposure } = parsed;
    if (observation.effectKind !== step.expectedEffectKind) {
      return { ledger, stopCode: "EXPECTED_EFFECT_MISMATCH" };
    }
    if (hasDuplicateEffectIdentity(ledger, step.stepId, observation)) {
      return { ledger, stopCode: "DUPLICATE_EFFECT_IDENTITY" };
    }
    if (current.state === "CONFIRMED") {
      return confirmedLedgerMatches(ledger, current, observation, confirmedExposure)
        ? { ledger }
        : { ledger, stopCode: "CONFIRMED_EFFECT_INVALID" };
    }
    ledger = settleFixtureExposure(ledger, step.stepId, {
      ...confirmedExposure,
      transactionId: observation.transactionId,
      effectDigest: observation.effectDigest
    });
    ledger = transitionFixtureStep(ledger, step.stepId, "CONFIRMED", {
      prepareId: current.prepareId,
      previewDigest: current.previewDigest,
      approvalDigest: current.approvalDigest,
      publicObservation: observation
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

  private async findIntent(
    step: FixturePlanStep,
    ledger: PrivateFixtureLedger
  ): Promise<FixtureIntentRecovery> {
    const current = requirePrivateStep(ledger, step.stepId);
    return await this.bounded("GATEWAY_FIND_INTENT_TIMEOUT", async (context) =>
      await this.dependencies.gateway.findIntent({
        operation: step.operation,
        preparePath: step.preparePath,
        logicalWorkflowId: step.workflowId,
        ...(current.expectedWorkflowId === undefined
          ? {}
          : { expectedWorkflowId: current.expectedWorkflowId }),
        idempotencyKey: step.idempotencyKey,
        ...(current.resolvedRequestHash === undefined
          ? {}
          : { resolvedRequestHash: current.resolvedRequestHash })
      }, context));
  }

  private async readFresh(
    plan: ReviewedFixturePlan,
    step: FixturePlanStep,
    phase: FixtureReadinessPhase,
    predecessorProjection: readonly FixturePredecessorBinding[],
    predecessorPublicFacts: readonly FixturePredecessorPublicFact[]
  ): Promise<FixtureReadinessResult> {
    const checkedAt = now(this.clock);
    if (Date.parse(checkedAt) >= Date.parse(step.expiresAt)) {
      return Object.freeze({ status: "BLOCKED", blockerCode: "FRESHNESS_EXPIRED" });
    }
    return await this.bounded("READINESS_TIMEOUT", async () =>
      await this.dependencies.readiness.evaluate({
        plan,
        step,
        checkedAt,
        phase,
        predecessorProjection,
        predecessorPublicFacts
      }));
  }

  private async forecastExposure(
    plan: ReviewedFixturePlan,
    step: FixturePlanStep
  ): Promise<FixtureExposureForecastResult> {
    if (this.dependencies.exposureForecast === undefined) {
      return Object.freeze({ status: "BLOCKED", blockerCode: "ENDPOINT" });
    }
    const checkedAt = now(this.clock);
    if (Date.parse(checkedAt) >= Date.parse(step.expiresAt)) {
      return Object.freeze({ status: "BLOCKED", blockerCode: "FRESHNESS_EXPIRED" });
    }
    return await this.bounded("EXPOSURE_FORECAST_TIMEOUT", async () =>
      await this.dependencies.exposureForecast!.forecast({ plan, step, checkedAt }));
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
    await this.bounded(
      "GATEWAY_SET_DOMAIN_TIMEOUT",
      async (context) => await this.dependencies.gateway.setActiveDomain(domain, context)
    );
    const posture = await this.bounded(
      "GATEWAY_POSTURE_TIMEOUT",
      async (context) => await this.dependencies.gateway.readPosture(context)
    );
    return posture.writeMode === "enabled" && posture.approvalProvider === "LOCAL" &&
      posture.mobileDeliveryCount === 0 && posture.enabledDomains.length === 1 &&
      posture.enabledDomains[0] === domain;
  }

  private async disableAndVerify(): Promise<boolean> {
    await this.bounded(
      "WRITE_SHUTDOWN_TIMEOUT",
      async (context) => await this.dependencies.gateway.setActiveDomain(null, context)
    );
    return isDisabledPosture(await this.bounded(
      "WRITE_SHUTDOWN_TIMEOUT",
      async (context) => await this.dependencies.gateway.readPosture(context)
    ));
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

  private async bounded<Result>(
    stopCode: string,
    operation: (context: FixtureGatewayCallContext) => Promise<Result>
  ): Promise<Result> {
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<never>((_resolve, reject) => {
      timeout = setTimeout(() => {
        const error = new FixtureRunnerTimeoutError(stopCode);
        controller.abort(error);
        reject(error);
      }, this.timeoutMs);
    });
    try {
      return await Promise.race([operation({ signal: controller.signal }), timedOut]);
    } finally {
      if (timeout !== undefined) clearTimeout(timeout);
    }
  }
}

type ReadyFixtureReadiness = Extract<FixtureReadinessResult, { readonly status: "READY" }>;
type DeferredFixtureReadiness = Extract<FixtureReadinessResult, { readonly status: "DEFERRED" }>;
type ReadyFixtureExposureForecast = Extract<FixtureExposureForecastResult, { readonly status: "FORECAST" }>;

const exactElfAllowanceConsumerByApproval = Object.freeze({
  TOKEN_SEED_PAYMENT_APPROVE: "TOKEN_SEED_PURCHASE",
  NFT_SEED_PAYMENT_APPROVE: "TOKEN_SEED_PURCHASE",
  NFT_BUY_APPROVE: "NFT_BUY"
} as const);

export interface FixturePreflightExposureInput {
  readonly adjacentApprovalStep: FixturePlanStep | undefined;
  readonly adjacentApprovalReadiness: FixtureExposureInput | undefined;
  readonly consumerStep: FixturePlanStep;
  readonly consumerReadiness: FixtureExposureInput;
  readonly approvalAlreadyConsumed: boolean;
}

export interface FixturePreflightExposureProjection {
  readonly exposure: FixtureExposureInput;
  readonly consumedApprovalStepId?: string;
}

export function projectFixturePreflightExposure(
  input: FixturePreflightExposureInput
): FixturePreflightExposureProjection {
  const { adjacentApprovalStep, adjacentApprovalReadiness, consumerStep, consumerReadiness } = input;
  let valueRaw = BigInt(consumerReadiness.valueRaw);
  const consumesExactElfAllowance =
    !input.approvalAlreadyConsumed && adjacentApprovalStep !== undefined &&
    adjacentApprovalReadiness !== undefined &&
    consumerStep.predecessorStepIds.includes(adjacentApprovalStep.stepId) &&
    exactElfAllowanceConsumerByApproval[
      adjacentApprovalStep.operation as keyof typeof exactElfAllowanceConsumerByApproval
    ] === consumerStep.operation &&
    adjacentApprovalStep.chainId === consumerStep.chainId &&
    adjacentApprovalStep.walletRole === consumerStep.walletRole;

  // The full-graph projection counts an exact payment allowance until its reviewed spend consumes it.
  if (consumesExactElfAllowance) {
    const allowanceRaw = BigInt(adjacentApprovalReadiness.newAllowanceRaw);
    valueRaw = valueRaw > allowanceRaw ? valueRaw - allowanceRaw : 0n;
  }
  return Object.freeze({
    exposure: Object.freeze({
      valueRaw: valueRaw.toString(),
      newAllowanceRaw: consumerReadiness.newAllowanceRaw,
      feeReserveRaw: consumerReadiness.feeReserveRaw
    }),
    ...(consumesExactElfAllowance
      ? { consumedApprovalStepId: adjacentApprovalStep.stepId }
      : {})
  });
}

function durablePredecessorProjection(
  ledger: PrivateFixtureLedger,
  step: FixturePlanStep
): readonly FixturePredecessorBinding[] {
  const projection: FixturePredecessorBinding[] = [];
  for (const predecessorStepId of step.predecessorStepIds) {
    const predecessor = ledger.steps.find(({ stepId }) => stepId === predecessorStepId);
    if (predecessor?.state !== "CONFIRMED" || predecessor.publicObservation === undefined) break;
    projection.push(Object.freeze({
      stepId: predecessorStepId,
      effectDigest: predecessor.publicObservation.effectDigest,
      stateDigest: predecessor.publicObservation.observedStateDigest
    }));
  }
  return Object.freeze(projection);
}

function durablePredecessorPublicFacts(
  ledger: PrivateFixtureLedger,
  step: FixturePlanStep
): readonly FixturePredecessorPublicFact[] {
  const facts: FixturePredecessorPublicFact[] = [];
  for (const predecessorStepId of step.predecessorStepIds) {
    const predecessor = ledger.steps.find(({ stepId }) => stepId === predecessorStepId);
    if (predecessor?.state !== "CONFIRMED" || predecessor.publicObservation === undefined) break;
    const observation = predecessor.publicObservation;
    facts.push(Object.freeze({
      stepId: predecessorStepId,
      transactionId: observation.transactionId,
      effectDigest: observation.effectDigest,
      observedStateDigest: observation.observedStateDigest,
      ...(observation.symbol === undefined ? {} : { symbol: observation.symbol }),
      ...(observation.publicId === undefined ? {} : { publicId: observation.publicId }),
      ...(observation.amountRaw === undefined ? {} : { amountRaw: observation.amountRaw }),
      ...(observation.quantity === undefined ? {} : { quantity: observation.quantity }),
      ...(typeof predecessor.resolvedPrepareBody?.listingId !== "string"
        ? {}
        : { listingId: predecessor.resolvedPrepareBody.listingId })
    }));
  }
  return Object.freeze(facts);
}

function validDeferredReadiness(
  step: FixturePlanStep,
  predecessorProjection: readonly FixturePredecessorBinding[],
  readiness: DeferredFixtureReadiness
): boolean {
  return predecessorProjection.length < step.predecessorStepIds.length &&
    readiness.reason === "PREDECESSOR_UNCONFIRMED" &&
    readiness.predecessorStepIds.length === step.predecessorStepIds.length &&
    readiness.predecessorStepIds.every((stepId, index) => stepId === step.predecessorStepIds[index]);
}

function readinessMatchesProjection(
  readiness: ReadyFixtureReadiness,
  predecessorProjection: readonly FixturePredecessorBinding[]
): boolean {
  return readiness.predecessorBindings.length === predecessorProjection.length &&
    readiness.predecessorBindings.every((binding, index) => {
      const expected = predecessorProjection[index];
      return expected !== undefined && binding.stepId === expected.stepId &&
        binding.effectDigest === expected.effectDigest && binding.stateDigest === expected.stateDigest;
    });
}

function preflightForecastMatches(
  step: FixturePlanStep,
  forecast: ReadyFixtureExposureForecast
): boolean {
  return forecast.stepId === step.stepId && forecast.chainId === step.chainId &&
    Number.isFinite(Date.parse(forecast.checkedAt)) && Number.isFinite(Date.parse(forecast.expiresAt)) &&
    Date.parse(forecast.expiresAt) > Date.parse(forecast.checkedAt) &&
    Date.parse(forecast.checkedAt) < Date.parse(step.expiresAt) &&
    Date.parse(forecast.expiresAt) <= Date.parse(step.expiresAt) &&
    validExposure(forecast);
}

function parseConfirmedEffect(
  confirmedEffect: FixtureConfirmedEffectObservation,
  reconciliation: Extract<FixtureReconciliation, { readonly status: "CONFIRMED" }>,
  step: FixturePlanStep
):
  | {
      readonly status: "VALID";
      readonly observation: ReturnType<typeof parseFixturePublicObservation>;
      readonly confirmedExposure: FixtureExposureInput;
    }
  | {
      readonly status: "INVALID";
      readonly stopCode: "PUBLIC_OBSERVATION_INVALID" | "CONFIRMED_EFFECT_INVALID";
    } {
  if (confirmedEffect === null || typeof confirmedEffect !== "object") {
    return { status: "INVALID", stopCode: "CONFIRMED_EFFECT_INVALID" };
  }
  let observation: ReturnType<typeof parseFixturePublicObservation>;
  try {
    observation = parseFixturePublicObservation(confirmedEffect.observation, step.chainId);
  } catch (error) {
    if (!(error instanceof FixtureClosureError)) throw error;
    return { status: "INVALID", stopCode: "PUBLIC_OBSERVATION_INVALID" };
  }
  const reconciledTransactionId = canonicalRunnerTransactionId(reconciliation.transactionId);
  const observedTransactionId = canonicalRunnerTransactionId(confirmedEffect.transactionId);
  if (
    confirmedEffect.prepareId !== reconciliation.prepareId || confirmedEffect.stepId !== step.stepId ||
    !confirmedEffect.publicNodeConfirmed || reconciledTransactionId === undefined ||
    observedTransactionId !== reconciledTransactionId || observation.transactionId !== reconciledTransactionId ||
    confirmedEffect.observedStateDigest !== observation.observedStateDigest ||
    !validExposure(confirmedEffect.confirmedExposure)
  ) return { status: "INVALID", stopCode: "CONFIRMED_EFFECT_INVALID" };
  return Object.freeze({
    status: "VALID",
    observation,
    confirmedExposure: Object.freeze({ ...confirmedEffect.confirmedExposure })
  });
}

function confirmedLedgerMatches(
  ledger: PrivateFixtureLedger,
  step: PrivateFixtureStep,
  observation: ReturnType<typeof parseFixturePublicObservation>,
  exposure: FixtureExposureInput
): boolean {
  const confirmation = ledger.exposures[step.chainId].confirmations.find(({ stepId }) => stepId === step.stepId);
  return step.publicObservation !== undefined && fixtureDigest(step.publicObservation) === fixtureDigest(observation) &&
    confirmation !== undefined && confirmation.transactionId === observation.transactionId &&
    confirmation.effectDigest === observation.effectDigest && confirmation.valueRaw === exposure.valueRaw &&
    confirmation.newAllowanceRaw === exposure.newAllowanceRaw && confirmation.feeReserveRaw === exposure.feeReserveRaw;
}

function canonicalRunnerTransactionId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const match = /^(?:tx:)?([0-9a-f]{64})$/iu.exec(value);
  if (match?.[1] === undefined || (value.includes(":") && !value.startsWith("tx:"))) return undefined;
  return match[1].toLowerCase();
}

function validExposure(exposure: FixtureExposureInput): boolean {
  return [exposure.valueRaw, exposure.newAllowanceRaw, exposure.feeReserveRaw].every((value) =>
    /^(0|[1-9][0-9]*)$/u.test(value) && BigInt(value) <= 9_223_372_036_854_775_807n);
}

function recoveryMatches(step: PrivateFixtureStep, recovery: FixtureIntentRecovery): boolean {
  if (recovery.status === "NOT_FOUND") return true;
  return resolvedRequestMatchesLedger(step) &&
    recovery.operation === step.operation && recovery.preparePath === step.resolvedPreparePath &&
    (step.expectedWorkflowId === undefined || recovery.workflowId === step.expectedWorkflowId) &&
    (step.resolvedWorkflowId === undefined || recovery.workflowId === step.resolvedWorkflowId) &&
    recovery.idempotencyKey === step.idempotencyKey &&
    /^[0-9a-f]{64}$/u.test(recovery.persistedIntentPayloadHash) &&
    (step.persistedIntentPayloadHash === undefined ||
      recovery.persistedIntentPayloadHash === step.persistedIntentPayloadHash) &&
    recovery.signedCount <= 1 &&
    recovery.broadcastCount <= 1 && recovery.effectCount <= 1;
}

function countersIncreased(
  baseline: ReconciliationCounters,
  candidate: FixtureReconciliation | FixtureIntentRecovery | undefined
): boolean {
  const counters = reconciliationCounters(candidate);
  return counters !== undefined && (
    counters.signedCount > baseline.signedCount ||
    counters.broadcastCount > baseline.broadcastCount ||
    counters.effectCount > baseline.effectCount
  );
}

function sameCounters(
  baseline: ReconciliationCounters,
  candidate: FixtureReconciliation | FixtureIntentRecovery | undefined
): boolean {
  const counters = reconciliationCounters(candidate);
  return counters !== undefined && counters.signedCount === baseline.signedCount &&
    counters.broadcastCount === baseline.broadcastCount && counters.effectCount === baseline.effectCount;
}

function reconciliationCounters(
  candidate: FixtureReconciliation | FixtureIntentRecovery | undefined
): ReconciliationCounters | undefined {
  if (candidate === undefined || candidate.status === "NOT_FOUND") return undefined;
  return candidate;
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
    ledger = bindFixturePersistedIntent(ledger, step.stepId, {
      resolvedWorkflowId: recovery.workflowId,
      persistedIntentPayloadHash: recovery.persistedIntentPayloadHash
    });
    ledger = transitionFixtureStep(ledger, step.stepId, "PREPARED", {
      prepareId: recovery.prepareId,
      previewDigest: recovery.previewDigest,
      resolvedWorkflowId: recovery.workflowId,
      persistedIntentPayloadHash: recovery.persistedIntentPayloadHash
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
  if (!preflightReadinessMatches(plan, step, readiness)) return false;
  return readiness.predecessorBindings.every((binding, index) => {
    if (binding.stepId !== step.predecessorStepIds[index]) return false;
    const predecessor = ledger.steps.find(({ stepId }) => stepId === binding.stepId);
    return predecessor?.state === "CONFIRMED" &&
      predecessor.publicObservation?.effectDigest === binding.effectDigest &&
      predecessor.publicObservation.observedStateDigest === binding.stateDigest;
  });
}

function preflightReadinessMatches(
  plan: ReviewedFixturePlan,
  step: FixturePlanStep,
  readiness: Extract<FixtureReadinessResult, { readonly status: "READY" }>
): boolean {
  const wallet = plan.wallets[step.walletRole];
  if (
    readiness.walletRole !== step.walletRole || readiness.walletAddress !== wallet.address ||
    readiness.ownerNyxUserId !== wallet.ownerNyxUserId || readiness.chainId !== step.chainId ||
    readiness.domain !== step.domain || readiness.contractSetHash !== plan.contractSetHashes[step.chainId] ||
    readiness.descriptorHash !== plan.descriptorHashes[step.domain] ||
    !Number.isFinite(Date.parse(readiness.checkedAt)) || !Number.isFinite(Date.parse(readiness.expiresAt)) ||
    Date.parse(readiness.expiresAt) <= Date.parse(readiness.checkedAt) ||
    Date.parse(readiness.checkedAt) >= Date.parse(step.expiresAt) ||
    Date.parse(readiness.expiresAt) > Date.parse(step.expiresAt) ||
    readiness.predecessorBindings.length !== step.predecessorStepIds.length
  ) {
    return false;
  }
  return readiness.predecessorBindings.every((binding, index) =>
    binding.stepId === step.predecessorStepIds[index] &&
    /^[0-9a-f]{64}$/u.test(binding.effectDigest) && /^[0-9a-f]{64}$/u.test(binding.stateDigest));
}

function sameFreshRead(
  first: Extract<FixtureReadinessResult, { readonly status: "READY" }>,
  second: Extract<FixtureReadinessResult, { readonly status: "READY" }>
): boolean {
  return first.walletRole === second.walletRole && first.walletAddress === second.walletAddress &&
    first.ownerNyxUserId === second.ownerNyxUserId && first.chainId === second.chainId &&
    first.domain === second.domain && first.valueRaw === second.valueRaw &&
    first.newAllowanceRaw === second.newAllowanceRaw && first.feeReserveRaw === second.feeReserveRaw &&
    first.expiresAt === second.expiresAt &&
    first.contractSetHash === second.contractSetHash && first.descriptorHash === second.descriptorHash &&
    first.observedStateDigest === second.observedStateDigest &&
    fixtureDigest(first.prepareFacts) === fixtureDigest(second.prepareFacts) &&
    first.predecessorBindings.length === second.predecessorBindings.length &&
    first.predecessorBindings.every((binding, index) => {
      const other = second.predecessorBindings[index];
      return other !== undefined && binding.stepId === other.stepId &&
        binding.effectDigest === other.effectDigest && binding.stateDigest === other.stateDigest;
    });
}

function hasDuplicateEffectIdentity(
  ledger: PrivateFixtureLedger,
  stepId: string,
  observation: { readonly transactionId: string; readonly effectDigest: string }
): boolean {
  return ledger.steps.some((entry) =>
    entry.stepId !== stepId && entry.state === "CONFIRMED" && entry.publicObservation !== undefined &&
    (entry.publicObservation.transactionId === observation.transactionId ||
      entry.publicObservation.effectDigest === observation.effectDigest));
}

function fixtureRunIsComplete(plan: ReviewedFixturePlan, ledger: PrivateFixtureLedger): boolean {
  if (ledger.steps.length !== plan.steps.length) return false;
  const observations = ledger.steps.map((step, index) => {
    const reviewed = plan.steps[index];
    if (
      reviewed === undefined || step.stepId !== reviewed.stepId || step.state !== "CONFIRMED" ||
      step.publicObservation === undefined || step.publicObservation.effectKind !== reviewed.expectedEffectKind
    ) return undefined;
    return step.publicObservation;
  });
  if (observations.some((observation) => observation === undefined)) return false;
  const transactionIds = observations.map((observation) => observation!.transactionId);
  const effectDigests = observations.map((observation) => observation!.effectDigest);
  return new Set(transactionIds).size === transactionIds.length &&
    new Set(effectDigests).size === effectDigests.length;
}

class FixtureRunnerTimeoutError extends Error {
  constructor(readonly stopCode: string) {
    super(stopCode);
    this.name = "FixtureRunnerTimeoutError";
  }
}

function timeoutStopCode(error: unknown): string | undefined {
  return error instanceof FixtureRunnerTimeoutError ? error.stopCode : undefined;
}

function assertPreparedBinding(step: PrivateFixtureStep, prepared: FixturePreparedIntent): void {
  const expectedWorkflowId = step.resolvedWorkflowId ?? step.expectedWorkflowId;
  if (
    !resolvedRequestMatchesLedger(step) ||
    prepared.operation !== step.operation || prepared.preparePath !== step.resolvedPreparePath ||
    prepared.idempotencyKey !== step.idempotencyKey ||
    (expectedWorkflowId !== undefined && prepared.workflowId !== expectedWorkflowId) ||
    (step.persistedIntentPayloadHash !== undefined &&
      prepared.persistedIntentPayloadHash !== step.persistedIntentPayloadHash) ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/u.test(prepared.prepareId) ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/u.test(prepared.workflowId) ||
    !/^[0-9a-f]{64}$/u.test(prepared.previewDigest) ||
    !/^[0-9a-f]{64}$/u.test(prepared.persistedIntentPayloadHash)
  ) {
    throw new Error("Fixture prepare identity drifted");
  }
}

function resolvedRequestMatchesLedger(step: PrivateFixtureStep): boolean {
  return step.resolvedPreparePath === step.preparePath && step.resolvedPrepareBody !== undefined &&
    step.resolvedRequestHash !== undefined && step.resolvedRequestHash === fixtureResolvedRequestHash(
      step,
      step.resolvedPrepareBody,
      step.predecessorBindings,
      step.expectedWorkflowId
    );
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
