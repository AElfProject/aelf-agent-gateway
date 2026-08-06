import type { ExternalApprovalDeliveryRepository } from "../db/repositories/external-approval-delivery-repository.js";
import type { ExternalApprovalDelivery } from "../domain/external-approval.js";
import type { ApprovalCoordinatorOutcome } from "../services/approval-coordinator.js";
import type { ApprovalDeliveryService } from "../services/approval-delivery-service.js";

export interface ApprovalDeliveryWorkerConfig {
  readonly enabled: boolean;
  readonly intervalMs: number;
  readonly batchSize: number;
  readonly concurrency: number;
  readonly leaseDurationMs: number;
}

export interface ApprovalDeliveryWorker {
  readonly enabled: boolean;
  runOnce(): Promise<ApprovalCoordinatorOutcome[]>;
  stop(): Promise<void>;
}

export interface CreateApprovalDeliveryWorkerOptions {
  readonly repository: ExternalApprovalDeliveryRepository;
  readonly service: ApprovalDeliveryService;
  readonly leaseOwner: string;
  readonly config: ApprovalDeliveryWorkerConfig;
  readonly now?: () => number;
  readonly onError?: () => void;
  readonly faultInjector?: (point: "after-lease-claim") => void | Promise<void>;
}

type WorkItem =
  | { readonly kind: "DELIVERY"; readonly delivery: ExternalApprovalDelivery }
  | { readonly kind: "DECISION"; readonly delivery: ExternalApprovalDelivery };

export const defaultApprovalDeliveryWorkerConfig: ApprovalDeliveryWorkerConfig = {
  enabled: true,
  intervalMs: 5_000,
  batchSize: 25,
  concurrency: 4,
  leaseDurationMs: 30_000
};

export function createApprovalDeliveryWorker(
  options: CreateApprovalDeliveryWorkerOptions
): ApprovalDeliveryWorker {
  assertWorkerOptions(options);
  const now = options.now ?? Date.now;
  let stopped = false;
  let disposed = false;
  let inFlight: Promise<ApprovalCoordinatorOutcome[]> | undefined;

  const runOnce = (): Promise<ApprovalCoordinatorOutcome[]> => {
    if (stopped) {
      return Promise.resolve([]);
    }
    if (inFlight !== undefined) {
      return inFlight;
    }
    const current = runApprovalBatch(options, now);
    inFlight = current;
    void current.finally(() => {
      if (inFlight === current) {
        inFlight = undefined;
      }
    }).catch(() => undefined);
    return current;
  };

  const timer = options.config.enabled
    ? setInterval(() => {
        void runOnce().catch(() => options.onError?.());
      }, options.config.intervalMs)
    : undefined;
  timer?.unref();

  return {
    enabled: options.config.enabled,
    runOnce,
    async stop() {
      stopped = true;
      if (timer !== undefined) {
        clearInterval(timer);
      }
      try {
        await inFlight;
      } finally {
        if (!disposed) {
          disposed = true;
          options.service.dispose();
        }
      }
    }
  };
}

async function runApprovalBatch(
  options: CreateApprovalDeliveryWorkerOptions,
  now: () => number
): Promise<ApprovalCoordinatorOutcome[]> {
  const nowMs = now();
  const nowIso = new Date(nowMs).toISOString();
  const [deliveries, decisions] = await Promise.all([
    options.repository.listWork({ now: nowIso, limit: options.config.batchSize }),
    options.repository.listDecisionWork({ now: nowIso, limit: options.config.batchSize })
  ]);
  const items = interleaveWork(deliveries, decisions, options.config.batchSize);
  return await mapBounded(items, options.config.concurrency, async (item) => {
    const claimInput = {
      ownerNyxUserId: item.delivery.ownerNyxUserId,
      deliveryId: item.delivery.id,
      leaseOwner: options.leaseOwner,
      leaseExpiresAt: new Date(nowMs + options.config.leaseDurationMs).toISOString(),
      now: nowIso
    };
    const claimed = item.kind === "DELIVERY"
      ? await options.repository.claim(claimInput)
      : await options.repository.claimDecision(claimInput);
    if (claimed.outcome === "CONTENDED") {
      return { outcome: "CONTENDED" };
    }
    if (claimed.outcome === "NOT_FOUND") {
      return { outcome: "SKIPPED" };
    }
    await options.faultInjector?.("after-lease-claim");
    return item.kind === "DELIVERY"
      ? await options.service.processClaimedDelivery(claimed.delivery)
      : await options.service.processClaimedDecision(claimed.delivery);
  });
}

function interleaveWork(
  deliveries: readonly ExternalApprovalDelivery[],
  decisions: readonly ExternalApprovalDelivery[],
  limit: number
): WorkItem[] {
  const items: WorkItem[] = [];
  const length = Math.max(deliveries.length, decisions.length);
  for (let index = 0; index < length && items.length < limit; index += 1) {
    const delivery = deliveries[index];
    if (delivery !== undefined) {
      items.push({ kind: "DELIVERY", delivery });
    }
    const decision = decisions[index];
    if (decision !== undefined && items.length < limit) {
      items.push({ kind: "DECISION", delivery: decision });
    }
  }
  return items;
}

async function mapBounded<Input, Output>(
  inputs: readonly Input[],
  concurrency: number,
  operation: (input: Input) => Promise<Output>
): Promise<Output[]> {
  const outputs: Output[] = new Array(inputs.length);
  const failures: unknown[] = [];
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(concurrency, inputs.length) }, async () => {
    while (nextIndex < inputs.length) {
      const index = nextIndex;
      nextIndex += 1;
      try {
        outputs[index] = await operation(inputs[index] as Input);
      } catch (error) {
        failures.push(error);
      }
    }
  });
  await Promise.all(workers);
  if (failures.length > 0) {
    throw new AggregateError(failures, "Approval delivery worker failed one or more work items");
  }
  return outputs;
}

function assertWorkerOptions(options: CreateApprovalDeliveryWorkerOptions): void {
  if (
    options.leaseOwner.length === 0 ||
    !Number.isSafeInteger(options.config.intervalMs) ||
    options.config.intervalMs < 1_000 ||
    options.config.intervalMs > 3_600_000 ||
    !Number.isSafeInteger(options.config.batchSize) ||
    options.config.batchSize < 1 ||
    options.config.batchSize > 100 ||
    !Number.isSafeInteger(options.config.concurrency) ||
    options.config.concurrency < 1 ||
    options.config.concurrency > options.config.batchSize ||
    !Number.isSafeInteger(options.config.leaseDurationMs) ||
    options.config.leaseDurationMs < 1_000 ||
    options.config.leaseDurationMs > 3_600_000
  ) {
    throw new Error("Approval delivery worker configuration is invalid");
  }
}
