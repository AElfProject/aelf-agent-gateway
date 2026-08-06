import {
  AelfNodeProviderUnavailableError,
  createHttpAelfNodeAdapterFromEnv,
  type AelfNodeAdapter,
  type AelfTransactionResult
} from "../adapters/aelf-node-adapter.js";
import { redactSecrets } from "../domain/secret-redaction.js";
import { copyConfirmedTransactionEffect } from "../domain/transaction-effect.js";
import { chainIdValues, type ChainId } from "../schemas/common.js";
import { GatewayHttpError } from "../schemas/errors.js";

export interface TransactionResultInput {
  chainId: ChainId;
  txId: string;
}

export class ChainQueryService {
  constructor(private readonly adapter: AelfNodeAdapter) {}

  async getAelfTransactionResult(input: TransactionResultInput): Promise<AelfTransactionResult> {
    const chainId = normalizeRequiredChainId(input.chainId);
    const txId = normalizeTxId(input.txId);

    try {
      const result = await this.adapter.getTransactionResult({ chainId, txId });
      return redactTransactionResult(result);
    } catch (error) {
      throw mapNodeProviderError(error);
    }
  }
}

export function createChainQueryService(
  adapter: AelfNodeAdapter = createHttpAelfNodeAdapterFromEnv()
): ChainQueryService {
  return new ChainQueryService(adapter);
}

function normalizeRequiredChainId(value: string): ChainId {
  if ((chainIdValues as readonly string[]).includes(value)) {
    return value as ChainId;
  }

  throw new GatewayHttpError("Unsupported aelf chainId", {
    code: "INVALID_CHAIN",
    statusCode: 400,
    retriable: false
  });
}

function normalizeTxId(value: string): string {
  const txId = value.trim();

  if (/^[A-Fa-f0-9]{64}$/u.test(txId)) {
    return txId;
  }

  throw new GatewayHttpError("Invalid transaction id", {
    code: "INVALID_TX_ID",
    statusCode: 400,
    retriable: false
  });
}

function redactTransactionResult(result: AelfTransactionResult): AelfTransactionResult {
  const redacted: AelfTransactionResult = {
    chainId: result.chainId,
    txId: result.txId,
    status: result.status,
    rawDetails: toRedactedRecord(result.rawDetails)
  };

  assignIfPresent(redacted, "blockHeight", result.blockHeight);
  assignIfPresent(redacted, "blockHash", redactedString(result.blockHash));
  assignIfPresent(redacted, "from", redactedString(result.from));
  assignIfPresent(redacted, "to", redactedString(result.to));
  assignIfPresent(redacted, "errorMessage", redactedString(result.errorMessage));
  assignIfPresent(
    redacted,
    "transactionEffect",
    result.transactionEffect === undefined
      ? undefined
      : copyConfirmedTransactionEffect(result.transactionEffect)
  );

  return redacted;
}

function redactedString(value: string | undefined): string | undefined {
  const redacted = redactSecrets(value);
  return typeof redacted === "string" ? redacted : undefined;
}

function mapNodeProviderError(error: unknown): GatewayHttpError {
  if (error instanceof GatewayHttpError) {
    return error;
  }

  return new GatewayHttpError(
    error instanceof AelfNodeProviderUnavailableError ? error.message : "aelf node provider unavailable",
    {
      code: "AELF_NODE_UNAVAILABLE",
      statusCode: 503,
      retriable: true
    }
  );
}

function assignIfPresent<T extends object, K extends keyof T>(target: T, key: K, value: T[K] | undefined): void {
  if (value !== undefined) {
    target[key] = value;
  }
}

function toRedactedRecord(value: unknown): Record<string, unknown> {
  const redacted = redactSecrets(value);

  if (isRecord(redacted)) {
    return redacted;
  }

  if (Array.isArray(redacted)) {
    return { items: redacted };
  }

  return { value: redacted };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
