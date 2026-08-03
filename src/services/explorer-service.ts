import {
  createHttpAelfScanAdapterFromEnv,
  ExplorerProviderUnavailableError,
  toRedactedRecord,
  type AelfScanAdapter,
  type AelfScanAddressDetail,
  type AelfScanBlockDetail,
  type AelfScanContractEventsInput,
  type AelfScanContractEventsResponse,
  type AelfScanContractEvent,
  type AelfScanNftDetail,
  type AelfScanSearchResponse,
  type AelfScanSearchResult,
  type AelfScanStatisticsDetail,
  type AelfScanTokenDetail,
  type AelfScanTransactionDetail
} from "../adapters/aelfscan-adapter.js";
import { redactSecrets } from "../domain/secret-redaction.js";
import { chainIdValues, type ChainId } from "../schemas/common.js";
import { GatewayHttpError } from "../schemas/errors.js";

export interface ExplorerSearchInput {
  query: string;
  chainId?: ChainId;
}

export interface ExplorerAddressInput {
  address: string;
  chainId: ChainId;
}

export interface ExplorerTransactionInput {
  txId: string;
  chainId: ChainId;
}

export interface ExplorerBlockInput {
  blockId: string;
  chainId: ChainId;
}

export interface ExplorerStatisticsInput {
  chainId: ChainId;
  fromBlock?: string | number;
  toBlock?: string | number;
}

export interface ExplorerTokenInput {
  tokenId: string;
  chainId: ChainId;
}

export interface ExplorerNftInput {
  collection: string;
  tokenId: string;
  chainId: ChainId;
}

export interface ExplorerContractEventsInput {
  contractAddress: string;
  chainId: ChainId;
  eventName?: string;
  fromBlock?: string | number;
  toBlock?: string | number;
  limit?: string | number;
  offset?: string | number;
}

export class ExplorerService {
  constructor(private readonly adapter: AelfScanAdapter) {}

  async searchAelfscan(input: ExplorerSearchInput): Promise<AelfScanSearchResponse> {
    const normalized: ExplorerSearchInput = {
      query: normalizeSearchQuery(input.query)
    };
    const chainId = normalizeOptionalChainId(input.chainId);
    if (chainId !== undefined) {
      normalized.chainId = chainId;
    }

    try {
      const result = await this.adapter.search(normalized);
      return redactSearchResponse(result);
    } catch (error) {
      throw mapExplorerProviderError(error);
    }
  }

  async getAelfscanAddressDetail(input: ExplorerAddressInput): Promise<AelfScanAddressDetail> {
    const chainId = normalizeRequiredChainId(input.chainId);
    const address = normalizeAddress(input.address, chainId);

    try {
      const result = await this.adapter.getAddressDetail({ address, chainId });
      return redactAddressDetail(result);
    } catch (error) {
      throw mapExplorerProviderError(error);
    }
  }

  async getAelfscanTransactionDetail(input: ExplorerTransactionInput): Promise<AelfScanTransactionDetail> {
    const chainId = normalizeRequiredChainId(input.chainId);
    const txId = normalizeTxId(input.txId);

    try {
      const result = await this.adapter.getTransactionDetail({ txId, chainId });
      return redactTransactionDetail(result);
    } catch (error) {
      throw mapExplorerProviderError(error);
    }
  }

  async getAelfscanBlockDetail(input: ExplorerBlockInput): Promise<AelfScanBlockDetail> {
    const chainId = normalizeRequiredChainId(input.chainId);
    const blockId = normalizeBlockId(input.blockId);

    try {
      if (this.adapter.getBlockDetail === undefined) {
        throw new ExplorerProviderUnavailableError("AelfScan provider unavailable");
      }
      const result = await this.adapter.getBlockDetail({ blockId, chainId });
      return redactBlockDetail(result);
    } catch (error) {
      throw mapExplorerProviderError(error);
    }
  }

  async getAelfscanStatistics(input: ExplorerStatisticsInput): Promise<AelfScanStatisticsDetail> {
    const chainId = normalizeRequiredChainId(input.chainId);
    const range = normalizeBlockRange(input.fromBlock, input.toBlock);

    try {
      if (this.adapter.getStatistics === undefined) {
        throw new ExplorerProviderUnavailableError("AelfScan provider unavailable");
      }
      const result = await this.adapter.getStatistics({
        chainId,
        ...range
      });
      return redactStatisticsDetail(result);
    } catch (error) {
      throw mapExplorerProviderError(error);
    }
  }

  async getAelfscanTokenDetail(input: ExplorerTokenInput): Promise<AelfScanTokenDetail> {
    const chainId = normalizeRequiredChainId(input.chainId);
    const tokenId = normalizePublicIdentifier(input.tokenId, "Token identifier", "INVALID_TOKEN");

    try {
      if (this.adapter.getTokenDetail === undefined) {
        throw new ExplorerProviderUnavailableError("AelfScan provider unavailable");
      }
      const result = await this.adapter.getTokenDetail({ tokenId, chainId });
      return redactTokenDetail(result);
    } catch (error) {
      throw mapExplorerProviderError(error);
    }
  }

  async getAelfscanNftDetail(input: ExplorerNftInput): Promise<AelfScanNftDetail> {
    const chainId = normalizeRequiredChainId(input.chainId);
    const collection = normalizePublicIdentifier(input.collection, "NFT collection", "INVALID_NFT");
    const tokenId = normalizePublicIdentifier(input.tokenId, "NFT tokenId", "INVALID_NFT");

    try {
      if (this.adapter.getNftDetail === undefined) {
        throw new ExplorerProviderUnavailableError("AelfScan provider unavailable");
      }
      const result = await this.adapter.getNftDetail({ collection, tokenId, chainId });
      return redactNftDetail(result);
    } catch (error) {
      throw mapExplorerProviderError(error);
    }
  }

  async listAelfscanContractEvents(input: ExplorerContractEventsInput): Promise<AelfScanContractEventsResponse> {
    const chainId = normalizeRequiredChainId(input.chainId);
    const contractAddress = normalizeAddress(input.contractAddress, chainId);
    const eventName = normalizeOptionalEventName(input.eventName);
    const range = normalizeBlockRange(input.fromBlock, input.toBlock);
    const limit = normalizeBoundedInteger(input.limit, {
      fieldName: "limit",
      code: "INVALID_EXPLORER_LIMIT",
      defaultValue: 50,
      minimum: 1,
      maximum: 100
    });
    const offset = normalizeBoundedInteger(input.offset, {
      fieldName: "offset",
      code: "INVALID_EXPLORER_OFFSET",
      defaultValue: 0,
      minimum: 0
    });

    const adapterInput: AelfScanContractEventsInput = {
      contractAddress,
      chainId,
      ...range,
      limit,
      offset
    };
    assignIfPresent(adapterInput, "eventName", eventName);

    try {
      if (this.adapter.listContractEvents === undefined) {
        throw new ExplorerProviderUnavailableError("AelfScan provider unavailable");
      }
      const result = await this.adapter.listContractEvents(adapterInput);
      return redactContractEventsResponse(result);
    } catch (error) {
      throw mapExplorerProviderError(error);
    }
  }
}

export function createExplorerService(adapter: AelfScanAdapter = createHttpAelfScanAdapterFromEnv()): ExplorerService {
  return new ExplorerService(adapter);
}

function normalizeSearchQuery(value: string): string {
  const trimmed = value.trim();

  if (trimmed.length === 0 || trimmed.length > 128) {
    throw new GatewayHttpError("Explorer search query must be between 1 and 128 characters", {
      code: "INVALID_QUERY",
      statusCode: 400,
      retriable: false
    });
  }

  return trimmed;
}

function normalizeOptionalChainId(value: ChainId | undefined): ChainId | undefined {
  if (value === undefined) {
    return undefined;
  }

  return normalizeRequiredChainId(value);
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

function normalizeAddress(value: string, chainId: ChainId): string {
  const address = value.trim();
  const suffixedMatch = /^ELF_[A-Za-z0-9]{10,100}_(AELF|tDVV)$/u.exec(address);

  if (suffixedMatch !== null) {
    const suffix = suffixedMatch[1];
    if (suffix === chainId) {
      return address;
    }

    throw new GatewayHttpError("Address chain suffix does not match chainId", {
      code: "INVALID_ADDRESS",
      statusCode: 400,
      retriable: false
    });
  }

  if (/^[A-Za-z0-9]{30,100}$/u.test(address)) {
    return address;
  }

  throw new GatewayHttpError("Invalid aelf address", {
    code: "INVALID_ADDRESS",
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

function normalizeBlockId(value: string): string {
  const blockId = value.trim();

  if (/^(0|[1-9][0-9]{0,15})$/u.test(blockId) || /^[A-Fa-f0-9]{64}$/u.test(blockId)) {
    return blockId;
  }

  throw new GatewayHttpError("Invalid AelfScan block identifier", {
    code: "INVALID_BLOCK",
    statusCode: 400,
    retriable: false
  });
}

function normalizePublicIdentifier(value: string, fieldName: string, code: string): string {
  const normalized = value.trim();

  if (/^[A-Za-z0-9._:-]{1,128}$/u.test(normalized)) {
    return normalized;
  }

  throw new GatewayHttpError(`${fieldName} is invalid`, {
    code,
    statusCode: 400,
    retriable: false
  });
}

function normalizeOptionalEventName(value: string | undefined): string | undefined {
  if (value === undefined || value.trim().length === 0) {
    return undefined;
  }

  const eventName = value.trim();
  if (/^[A-Za-z_][A-Za-z0-9_]{0,63}$/u.test(eventName)) {
    return eventName;
  }

  throw new GatewayHttpError("Event name is invalid", {
    code: "INVALID_EVENT_NAME",
    statusCode: 400,
    retriable: false
  });
}

function normalizeBlockRange(
  fromBlockInput: string | number | undefined,
  toBlockInput: string | number | undefined
): { fromBlock?: number; toBlock?: number } {
  const fromBlock = normalizeOptionalBlockHeight(fromBlockInput, "fromBlock");
  const toBlock = normalizeOptionalBlockHeight(toBlockInput, "toBlock");

  if (fromBlock !== undefined && toBlock !== undefined) {
    if (fromBlock > toBlock) {
      throwInvalidBlockRange();
    }
    if (toBlock - fromBlock > 100_000) {
      throwInvalidBlockRange();
    }
  }

  const range: { fromBlock?: number; toBlock?: number } = {};
  assignIfPresent(range, "fromBlock", fromBlock);
  assignIfPresent(range, "toBlock", toBlock);
  return range;
}

function normalizeOptionalBlockHeight(value: string | number | undefined, fieldName: string): number | undefined {
  if (value === undefined) {
    return undefined;
  }

  return normalizeBoundedInteger(value, {
    fieldName,
    code: "INVALID_BLOCK_RANGE",
    minimum: 0,
    maximum: Number.MAX_SAFE_INTEGER
  });
}

function normalizeBoundedInteger(
  value: string | number | undefined,
  options: {
    fieldName: string;
    code: string;
    minimum: number;
    maximum?: number;
    defaultValue?: number;
  }
): number {
  if (value === undefined) {
    if (options.defaultValue !== undefined) {
      return options.defaultValue;
    }

    throw new GatewayHttpError(`${options.fieldName} is required`, {
      code: options.code,
      statusCode: 400,
      retriable: false
    });
  }

  const parsed =
    typeof value === "number" ? value : /^(0|[1-9][0-9]*)$/u.test(value.trim()) ? Number(value.trim()) : Number.NaN;
  if (
    !Number.isSafeInteger(parsed) ||
    parsed < options.minimum ||
    (options.maximum !== undefined && parsed > options.maximum)
  ) {
    throw new GatewayHttpError(`${options.fieldName} is out of bounds`, {
      code: options.code,
      statusCode: 400,
      retriable: false
    });
  }

  return parsed;
}

function throwInvalidBlockRange(): never {
  throw new GatewayHttpError("Block range is invalid or too large", {
    code: "INVALID_BLOCK_RANGE",
    statusCode: 400,
    retriable: false
  });
}

function redactSearchResponse(result: AelfScanSearchResponse): AelfScanSearchResponse {
  const response: AelfScanSearchResponse = {
    query: result.query,
    results: result.results.map(redactSearchResult),
    rawDetails: toRedactedRecord(result.rawDetails)
  };

  if (result.chainId !== undefined) {
    response.chainId = result.chainId;
  }

  return response;
}

function redactSearchResult(result: AelfScanSearchResult): AelfScanSearchResult {
  const redacted: AelfScanSearchResult = {
    type: result.type,
    id: result.id
  };

  assignIfPresent(redacted, "label", result.label);
  assignIfPresent(redacted, "address", result.address);
  assignIfPresent(redacted, "txId", result.txId);
  assignIfPresent(redacted, "blockHeight", result.blockHeight);
  if (result.metadata !== undefined) {
    redacted.metadata = toRedactedRecord(result.metadata);
  }

  return redacted;
}

function redactAddressDetail(result: AelfScanAddressDetail): AelfScanAddressDetail {
  const detail: AelfScanAddressDetail = {
    chainId: result.chainId,
    address: result.address,
    rawDetails: toRedactedRecord(result.rawDetails)
  };

  assignIfPresent(detail, "balance", redactedString(result.balance));
  assignIfPresent(detail, "transactionCount", result.transactionCount);
  assignIfPresent(detail, "tokenCount", result.tokenCount);
  assignIfPresent(detail, "nftCount", result.nftCount);

  return detail;
}

function redactTransactionDetail(result: AelfScanTransactionDetail): AelfScanTransactionDetail {
  const detail: AelfScanTransactionDetail = {
    chainId: result.chainId,
    txId: result.txId,
    status: result.status,
    rawDetails: toRedactedRecord(result.rawDetails)
  };

  assignIfPresent(detail, "from", redactedString(result.from));
  assignIfPresent(detail, "to", redactedString(result.to));
  assignIfPresent(detail, "method", redactedString(result.method));
  assignIfPresent(detail, "blockHeight", result.blockHeight);
  assignIfPresent(detail, "timestamp", redactedString(result.timestamp));

  return detail;
}

function redactBlockDetail(result: AelfScanBlockDetail): AelfScanBlockDetail {
  const detail: AelfScanBlockDetail = {
    chainId: result.chainId,
    blockId: result.blockId,
    rawDetails: toRedactedRecord(result.rawDetails)
  };

  assignIfPresent(detail, "blockHeight", result.blockHeight);
  assignIfPresent(detail, "blockHash", redactedString(result.blockHash));
  assignIfPresent(detail, "transactionCount", result.transactionCount);
  assignIfPresent(detail, "timestamp", redactedString(result.timestamp));

  return detail;
}

function redactStatisticsDetail(result: AelfScanStatisticsDetail): AelfScanStatisticsDetail {
  const detail: AelfScanStatisticsDetail = {
    chainId: result.chainId,
    metrics: toRedactedRecord(result.metrics),
    rawDetails: toRedactedRecord(result.rawDetails)
  };

  if (result.range !== undefined) {
    detail.range = {
      ...result.range
    };
  }

  return detail;
}

function redactTokenDetail(result: AelfScanTokenDetail): AelfScanTokenDetail {
  const detail: AelfScanTokenDetail = {
    chainId: result.chainId,
    tokenId: result.tokenId,
    rawDetails: toRedactedRecord(result.rawDetails)
  };

  assignIfPresent(detail, "symbol", redactedString(result.symbol));
  assignIfPresent(detail, "name", redactedString(result.name));
  assignIfPresent(detail, "contractAddress", redactedString(result.contractAddress));
  assignIfPresent(detail, "decimals", result.decimals);
  assignIfPresent(detail, "holders", result.holders);
  assignIfPresent(detail, "totalSupply", redactedString(result.totalSupply));

  return detail;
}

function redactNftDetail(result: AelfScanNftDetail): AelfScanNftDetail {
  const detail: AelfScanNftDetail = {
    chainId: result.chainId,
    collection: result.collection,
    tokenId: result.tokenId,
    rawDetails: toRedactedRecord(result.rawDetails)
  };

  assignIfPresent(detail, "name", redactedString(result.name));
  assignIfPresent(detail, "owner", redactedString(result.owner));
  if (result.metadata !== undefined) {
    detail.metadata = toRedactedRecord(result.metadata);
  }

  return detail;
}

function redactContractEventsResponse(result: AelfScanContractEventsResponse): AelfScanContractEventsResponse {
  return {
    chainId: result.chainId,
    contractAddress: result.contractAddress,
    events: result.events.map(redactContractEvent),
    rawDetails: toRedactedRecord(result.rawDetails)
  };
}

function redactContractEvent(event: AelfScanContractEvent): AelfScanContractEvent {
  const redacted: AelfScanContractEvent = {
    chainId: event.chainId,
    contractAddress: event.contractAddress
  };

  assignIfPresent(redacted, "eventName", redactedString(event.eventName));
  assignIfPresent(redacted, "blockHeight", event.blockHeight);
  assignIfPresent(redacted, "txId", redactedString(event.txId));
  assignIfPresent(redacted, "index", event.index);
  if (event.data !== undefined) {
    redacted.data = toRedactedRecord(event.data);
  }

  return redacted;
}

function redactedString(value: string | undefined): string | undefined {
  const redacted = redactSecrets(value);
  return typeof redacted === "string" ? redacted : undefined;
}

function mapExplorerProviderError(error: unknown): GatewayHttpError {
  if (error instanceof GatewayHttpError) {
    return error;
  }

  return new GatewayHttpError(
    error instanceof ExplorerProviderUnavailableError ? error.message : "AelfScan provider unavailable",
    {
      code: "EXPLORER_UNAVAILABLE",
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
