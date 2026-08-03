import {
  AelfNodeProviderUnavailableError,
  type AelfNodeAdapter,
  type AelfTransactionResult
} from "../adapters/aelf-node-adapter.js";
import type {
  TxIntent,
  TxIntentRepository,
  TxPollableStatus
} from "../db/repositories/tx-intent-repository.js";

export interface TxPollerRunInput {
  traceId?: string;
  batchSize?: number;
  maxAttemptsPerRun?: number;
}

export interface TxPollerRunSummary {
  traceId?: string;
  scanned: number;
  updated: number;
  confirmed: number;
  failed: number;
  stillPending: number;
  retriableErrors: number;
}

export interface TxPollerServiceOptions {
  now?: () => Date;
}

const pollableStatuses: TxPollableStatus[] = ["SENT", "TX_PENDING"];
const defaultBatchSize = 25;
const defaultMaxAttemptsPerRun = 25;

export class TxPollerService {
  private readonly now: () => Date;

  constructor(
    private readonly txIntentRepository: TxIntentRepository,
    private readonly aelfNodeAdapter: AelfNodeAdapter,
    options: TxPollerServiceOptions = {}
  ) {
    this.now = options.now ?? (() => new Date());
  }

  async runOnce(input: TxPollerRunInput = {}): Promise<TxPollerRunSummary> {
    const batchSize = normalizeBoundedLimit(input.batchSize ?? defaultBatchSize, "batchSize");
    const maxAttemptsPerRun = normalizeBoundedLimit(
      input.maxAttemptsPerRun ?? defaultMaxAttemptsPerRun,
      "maxAttemptsPerRun"
    );
    const limit = Math.min(batchSize, maxAttemptsPerRun);
    const pollable = await this.txIntentRepository.listPollable({
      statuses: pollableStatuses,
      limit
    });
    const summary: TxPollerRunSummary = {
      scanned: pollable.length,
      updated: 0,
      confirmed: 0,
      failed: 0,
      stillPending: 0,
      retriableErrors: 0
    };

    if (input.traceId !== undefined) {
      summary.traceId = input.traceId;
    }

    for (const intent of pollable) {
      await this.reconcileIntent(intent, summary);
    }

    return summary;
  }

  private async reconcileIntent(intent: TxIntent, summary: TxPollerRunSummary): Promise<void> {
    if (intent.txId === null || intent.txId === undefined) {
      return;
    }

    let result: AelfTransactionResult;
    try {
      result = await this.aelfNodeAdapter.getTransactionResult({
        chainId: intent.chainId,
        txId: intent.txId
      });
    } catch (error) {
      summary.retriableErrors += 1;
      if (error instanceof AelfNodeProviderUnavailableError) {
        return;
      }
      return;
    }

    if (result.status === "CONFIRMED") {
      await this.updateIntent(intent, {
        status: "CONFIRMED",
        txId: result.txId,
        errorCode: null,
        errorMessage: null
      });
      summary.confirmed += 1;
      summary.updated += 1;
      return;
    }

    if (result.status === "FAILED") {
      await this.updateIntent(intent, {
        status: "FAILED",
        txId: result.txId,
        errorCode: "AELF_TX_FAILED",
        errorMessage: safeErrorMessage(result.errorMessage)
      });
      summary.failed += 1;
      summary.updated += 1;
      return;
    }

    summary.stillPending += 1;
    if (intent.status !== "TX_PENDING") {
      await this.updateIntent(intent, {
        status: "TX_PENDING",
        txId: result.txId,
        errorCode: null,
        errorMessage: null
      });
      summary.updated += 1;
    }
  }

  private async updateIntent(
    intent: TxIntent,
    input: {
      status: "TX_PENDING" | "CONFIRMED" | "FAILED";
      txId: string;
      errorCode: string | null;
      errorMessage: string | null;
    }
  ): Promise<void> {
    await this.txIntentRepository.updateStatus(intent.ownerNyxUserId, intent.id, {
      ...input,
      updatedAt: this.now()
    });
  }
}

function normalizeBoundedLimit(value: number, fieldName: string): number {
  if (!Number.isInteger(value) || value < 1 || value > 100) {
    throw new Error(`Tx poller ${fieldName} must be an integer between 1 and 100`);
  }

  return value;
}

function safeErrorMessage(value: string | undefined): string | null {
  if (value === undefined) {
    return null;
  }

  return value.trim().length === 0 ? null : "aelf transaction failed";
}
