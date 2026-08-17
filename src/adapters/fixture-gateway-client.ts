import type {
  FixtureDomain,
  FixtureExposureInput,
  FixturePrepareBody,
  FixturePredecessorBinding,
  FixturePublicObservation,
  FixtureWalletRole
} from "../domain/fixture-closure.js";

export interface FixtureGatewayPosture {
  readonly writeMode: "enabled" | "disabled";
  readonly enabledDomains: readonly FixtureDomain[];
  readonly approvalProvider: "LOCAL" | "NYXID";
  readonly mobileDeliveryCount: number;
}

export interface FixtureGatewayCallContext {
  readonly signal: AbortSignal;
}

interface ExistingFixtureIntent {
  readonly operation: string;
  readonly preparePath: string;
  readonly prepareId: string;
  readonly previewDigest: string;
  readonly persistedIntentPayloadHash: string;
  readonly workflowId: string;
  readonly idempotencyKey: string;
  readonly approvalDigest?: string;
  readonly signedCount: number;
  readonly broadcastCount: number;
  readonly effectCount: number;
}

export type FixtureIntentRecovery =
  | { readonly status: "NOT_FOUND" }
  | (ExistingFixtureIntent & {
      readonly status: "PREPARED" | "APPROVED" | "SENT" | "PENDING" | "UNKNOWN" | "FAILED" | "QUARANTINED";
    })
  | (ExistingFixtureIntent & {
      readonly status: "CONFIRMED";
      readonly transactionId: string;
    });

export interface FixturePrepareRequest {
  readonly stepId: string;
  readonly operation: string;
  readonly chainId: "AELF" | "tDVV";
  readonly domain: FixtureDomain;
  readonly walletRole: FixtureWalletRole;
  readonly walletId: string;
  readonly preparePath: string;
  readonly logicalWorkflowId: string;
  readonly expectedWorkflowId?: string;
  readonly idempotencyKey: string;
  readonly reviewedRequestDigest: string;
  readonly resolvedRequestHash: string;
  readonly body: FixturePrepareBody;
  readonly predecessorBindings: readonly FixturePredecessorBinding[];
}

export interface FixturePreparedIntent {
  readonly prepareId: string;
  readonly previewDigest: string;
  readonly operation: string;
  readonly preparePath: string;
  readonly persistedIntentPayloadHash: string;
  readonly workflowId: string;
  readonly idempotencyKey: string;
}

export interface FixtureLocalApproval {
  readonly status: "APPROVED" | "REJECTED";
  readonly provider: "LOCAL";
  readonly durable: boolean;
  readonly decisionOwner: string;
  readonly mobileDeliveryCount: number;
  readonly approvalDigest?: string;
}

export interface FixtureSendResult {
  readonly prepareId: string;
  readonly status: "SENT" | "PENDING" | "UNKNOWN" | "CONFIRMED";
}

export interface FixtureReconciliationCounters {
  readonly signedCount: number;
  readonly broadcastCount: number;
  readonly effectCount: number;
}

export type FixtureReconciliation = FixtureReconciliationCounters & (
  | { readonly status: "PREPARED" | "APPROVED" | "SENT" | "PENDING" | "UNKNOWN" | "FAILED" | "QUARANTINED" }
  | {
      readonly status: "CONFIRMED";
      readonly prepareId: string;
      readonly transactionId: string;
      readonly effectCount: 1;
    }
);

export interface FixtureConfirmedEffectObservation {
  readonly prepareId: string;
  readonly stepId: string;
  readonly transactionId: string;
  readonly observedStateDigest: string;
  readonly publicNodeConfirmed: true;
  readonly confirmedExposure: FixtureExposureInput;
  readonly observation: FixturePublicObservation;
}

export interface FixtureGatewayBoundary {
  readPosture(context?: FixtureGatewayCallContext): Promise<FixtureGatewayPosture>;
  setActiveDomain(domain: FixtureDomain | null, context?: FixtureGatewayCallContext): Promise<void>;
  findIntent(
    input: {
      readonly operation: string;
      readonly preparePath: string;
      readonly logicalWorkflowId: string;
      readonly expectedWorkflowId?: string;
      readonly idempotencyKey: string;
      readonly resolvedRequestHash?: string;
    },
    context?: FixtureGatewayCallContext
  ): Promise<FixtureIntentRecovery>;
  prepare(input: FixturePrepareRequest, context?: FixtureGatewayCallContext): Promise<FixturePreparedIntent>;
  approveLocal(input: {
    readonly prepareId: string;
    readonly previewDigest: string;
    readonly decisionOwner: string;
  }, context?: FixtureGatewayCallContext): Promise<FixtureLocalApproval>;
  send(input: { readonly prepareId: string }, context?: FixtureGatewayCallContext): Promise<FixtureSendResult>;
  reconcile(input: {
    readonly prepareId: string;
    readonly stepId: string;
  }, context?: FixtureGatewayCallContext): Promise<FixtureReconciliation>;
  observeConfirmedEffect(input: {
    readonly prepareId: string;
    readonly stepId: string;
    readonly transactionId: string;
  }, context?: FixtureGatewayCallContext): Promise<FixtureConfirmedEffectObservation>;
}

/**
 * Keeps the fixture runner behind an injected Gateway boundary. The adapter has
 * deliberately no HTTP, signer, worker, or broadcast dependency.
 */
export function createFixtureGatewayClient(
  injected: FixtureGatewayBoundary
): FixtureGatewayBoundary {
  const client: FixtureGatewayBoundary = {
    readPosture: async (context) => await injected.readPosture(context),
    setActiveDomain: async (domain, context) => await injected.setActiveDomain(domain, context),
    findIntent: async (input, context) => await injected.findIntent(input, context),
    prepare: async (input, context) => await injected.prepare(input, context),
    approveLocal: async (input, context) => await injected.approveLocal(input, context),
    send: async (input, context) => {
      if (
        input === null || typeof input !== "object" || Array.isArray(input) ||
        Object.keys(input).length !== 1 || typeof input.prepareId !== "string"
      ) {
        throw new Error("Fixture send accepts only {prepareId}");
      }
      return await injected.send({ prepareId: input.prepareId }, context);
    },
    reconcile: async (input, context) => await injected.reconcile(input, context),
    observeConfirmedEffect: async (input, context) => await injected.observeConfirmedEffect(input, context)
  };
  return Object.freeze(client);
}
