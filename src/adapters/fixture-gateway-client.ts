import type {
  FixtureDomain,
  FixtureExposureInput,
  FixturePlanStep,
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

interface ExistingFixtureIntent {
  readonly prepareId: string;
  readonly previewDigest: string;
  readonly requestDigest: string;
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
      readonly observation: FixturePublicObservation;
      readonly confirmedExposure: FixtureExposureInput;
    });

export interface FixturePrepareRequest {
  readonly stepId: string;
  readonly operation: string;
  readonly chainId: "AELF" | "tDVV";
  readonly domain: FixtureDomain;
  readonly walletRole: FixtureWalletRole;
  readonly walletId: string;
  readonly workflowId: string;
  readonly idempotencyKey: string;
  readonly requestDigest: string;
  readonly predecessorBindings: readonly FixturePredecessorBinding[];
}

export interface FixturePreparedIntent {
  readonly prepareId: string;
  readonly previewDigest: string;
  readonly requestDigest: string;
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

export type FixtureReconciliation =
  | { readonly status: "PREPARED" | "APPROVED" | "SENT" | "PENDING" | "UNKNOWN" | "FAILED" | "QUARANTINED" }
  | {
      readonly status: "CONFIRMED";
      readonly prepareId: string;
      readonly publicNodeConfirmed: true;
      readonly signedCount: number;
      readonly broadcastCount: number;
      readonly effectCount: 1;
      readonly confirmedExposure: FixtureExposureInput;
      readonly observation: FixturePublicObservation;
    };

export interface FixtureGatewayBoundary {
  readPosture(): Promise<FixtureGatewayPosture>;
  setActiveDomain(domain: FixtureDomain | null): Promise<void>;
  findIntent(input: Pick<FixturePlanStep, "workflowId" | "idempotencyKey" | "requestDigest">): Promise<FixtureIntentRecovery>;
  prepare(input: FixturePrepareRequest): Promise<FixturePreparedIntent>;
  approveLocal(input: {
    readonly prepareId: string;
    readonly previewDigest: string;
    readonly decisionOwner: string;
  }): Promise<FixtureLocalApproval>;
  send(input: { readonly prepareId: string }): Promise<FixtureSendResult>;
  reconcile(input: {
    readonly prepareId: string;
    readonly stepId: string;
  }): Promise<FixtureReconciliation>;
}

/**
 * Keeps the fixture runner behind an injected Gateway boundary. The adapter has
 * deliberately no HTTP, signer, worker, or broadcast dependency.
 */
export function createFixtureGatewayClient(
  injected: FixtureGatewayBoundary
): FixtureGatewayBoundary {
  const client: FixtureGatewayBoundary = {
    readPosture: async () => await injected.readPosture(),
    setActiveDomain: async (domain) => await injected.setActiveDomain(domain),
    findIntent: async (input) => await injected.findIntent(input),
    prepare: async (input) => await injected.prepare(input),
    approveLocal: async (input) => await injected.approveLocal(input),
    send: async (input) => {
      if (
        input === null || typeof input !== "object" || Array.isArray(input) ||
        Object.keys(input).length !== 1 || typeof input.prepareId !== "string"
      ) {
        throw new Error("Fixture send accepts only {prepareId}");
      }
      return await injected.send({ prepareId: input.prepareId });
    },
    reconcile: async (input) => await injected.reconcile(input)
  };
  return Object.freeze(client);
}
