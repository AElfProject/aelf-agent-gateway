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
      if (intent.operation === "NFT_BUY" && !hasSuccessfulBatchBuyNowResult(result.rawDetails)) {
        await this.updateIntent(intent, {
          status: "FAILED",
          txId: result.txId,
          errorCode: "NFT_BUY_NO_FILL",
          errorMessage: "NFT purchase was mined without a complete fill"
        });
        summary.failed += 1;
        summary.updated += 1;
        return;
      }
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

function hasSuccessfulBatchBuyNowResult(rawDetails: Record<string, unknown>): boolean {
  const result = unwrapResultRecord(rawDetails);
  const logs = result.Logs ?? result.logs;
  if (!Array.isArray(logs)) {
    return false;
  }
  const matches = logs.filter((value) => {
    const log = asRecord(value);
    return log?.Name === "BatchBuyNowResult" || log?.name === "BatchBuyNowResult";
  });
  if (matches.length !== 1) {
    return false;
  }
  const log = asRecord(matches[0]);
  const encoded = log?.NonIndexed ?? log?.nonIndexed;
  if (typeof encoded !== "string" || !isCanonicalBase64(encoded)) {
    return false;
  }
  try {
    return decodeBatchBuyNowSuccess(Buffer.from(encoded, "base64"));
  } catch {
    return false;
  }
}

function unwrapResultRecord(value: Record<string, unknown>): Record<string, unknown> {
  let current = value;
  for (let depth = 0; depth < 3; depth += 1) {
    const nested = asRecord(current.data ?? current.Data ?? current.result ?? current.Result);
    if (nested === undefined) {
      break;
    }
    current = nested;
  }
  return current;
}

function decodeBatchBuyNowSuccess(bytes: Uint8Array): boolean {
  let offset = 0;
  let success: boolean | undefined;
  while (offset < bytes.length) {
    const key = readVarint(bytes, offset);
    offset = key.offset;
    const field = Number(key.value >> 3n);
    const wireType = Number(key.value & 7n);
    if (field < 1) {
      throw new Error("Invalid protobuf field");
    }
    if (field === 2) {
      if (wireType !== 0 || success !== undefined) {
        throw new Error("Invalid BatchBuyNowResult success field");
      }
      const value = readVarint(bytes, offset);
      if (value.value !== 0n && value.value !== 1n) {
        throw new Error("Invalid BatchBuyNowResult boolean");
      }
      success = value.value === 1n;
      offset = value.offset;
      continue;
    }
    offset = skipProtobufField(bytes, offset, wireType);
  }
  return success === true;
}

function readVarint(bytes: Uint8Array, start: number): { value: bigint; offset: number } {
  let value = 0n;
  for (let index = 0; index < 10; index += 1) {
    const offset = start + index;
    const byte = bytes[offset];
    if (byte === undefined) {
      throw new Error("Truncated protobuf varint");
    }
    value |= BigInt(byte & 0x7f) << BigInt(index * 7);
    if ((byte & 0x80) === 0) {
      return { value, offset: offset + 1 };
    }
  }
  throw new Error("Oversized protobuf varint");
}

function skipProtobufField(bytes: Uint8Array, offset: number, wireType: number): number {
  if (wireType === 0) {
    return readVarint(bytes, offset).offset;
  }
  if (wireType === 1) {
    return requireOffset(bytes, offset + 8);
  }
  if (wireType === 2) {
    const length = readVarint(bytes, offset);
    if (length.value > BigInt(bytes.length)) {
      throw new Error("Oversized protobuf field");
    }
    return requireOffset(bytes, length.offset + Number(length.value));
  }
  if (wireType === 5) {
    return requireOffset(bytes, offset + 4);
  }
  throw new Error("Unsupported protobuf wire type");
}

function requireOffset(bytes: Uint8Array, offset: number): number {
  if (offset > bytes.length) {
    throw new Error("Truncated protobuf field");
  }
  return offset;
}

function isCanonicalBase64(value: string): boolean {
  return value.length > 0 &&
    value.length % 4 === 0 &&
    /^[A-Za-z0-9+/]+={0,2}$/u.test(value) &&
    Buffer.from(value, "base64").toString("base64") === value;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}
