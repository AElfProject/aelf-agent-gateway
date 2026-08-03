import { loadReadProviderEndpointConfig } from "../config/provider-endpoints.js";
import { redactSecrets } from "../domain/secret-redaction.js";
import type { ChainId } from "../schemas/common.js";
import {
  getOfficialSkillRuntimeReadiness,
  injectedRuntimeReadiness,
  loadOfficialSkillBundle,
  runOfficialSkillWithSignal,
  type ReadProviderRuntimeReadiness
} from "./official-skill-runtime.js";
import { ProviderCircuitBreaker, providerCircuitKey } from "./provider-circuit-breaker.js";

export type AelfScanSearchResultType = "ADDRESS" | "TRANSACTION" | "BLOCK" | "TOKEN" | "UNKNOWN";
export type AelfScanTransactionStatus = "PENDING" | "CONFIRMED" | "FAILED" | "UNKNOWN";

export interface AelfScanSearchInput {
  query: string;
  chainId?: ChainId;
}

export interface AelfScanAddressInput {
  address: string;
  chainId: ChainId;
}

export interface AelfScanTransactionInput {
  txId: string;
  chainId: ChainId;
}

export interface AelfScanBlockInput {
  blockId: string;
  chainId: ChainId;
}

export interface AelfScanStatisticsInput {
  chainId: ChainId;
  fromBlock?: number;
  toBlock?: number;
}

export interface AelfScanTokenInput {
  tokenId: string;
  chainId: ChainId;
}

export interface AelfScanNftInput {
  collection: string;
  tokenId: string;
  chainId: ChainId;
}

export interface AelfScanContractEventsInput {
  contractAddress: string;
  chainId: ChainId;
  eventName?: string;
  fromBlock?: number;
  toBlock?: number;
  limit: number;
  offset: number;
}

export interface AelfScanSearchResult {
  type: AelfScanSearchResultType;
  id: string;
  label?: string;
  address?: string;
  txId?: string;
  blockHeight?: number;
  metadata?: Record<string, unknown>;
}

export interface AelfScanSearchResponse {
  query: string;
  chainId?: ChainId;
  results: AelfScanSearchResult[];
  rawDetails: Record<string, unknown>;
}

export interface AelfScanAddressDetail {
  chainId: ChainId;
  address: string;
  balance?: string;
  transactionCount?: number;
  tokenCount?: number;
  nftCount?: number;
  rawDetails: Record<string, unknown>;
}

export interface AelfScanTransactionDetail {
  chainId: ChainId;
  txId: string;
  status: AelfScanTransactionStatus;
  from?: string;
  to?: string;
  method?: string;
  blockHeight?: number;
  timestamp?: string;
  rawDetails: Record<string, unknown>;
}

export interface AelfScanBlockDetail {
  chainId: ChainId;
  blockId: string;
  blockHeight?: number;
  blockHash?: string;
  transactionCount?: number;
  timestamp?: string;
  rawDetails: Record<string, unknown>;
}

export interface AelfScanStatisticsDetail {
  chainId: ChainId;
  range?: {
    fromBlock?: number;
    toBlock?: number;
  };
  metrics: Record<string, unknown>;
  rawDetails: Record<string, unknown>;
}

export interface AelfScanTokenDetail {
  chainId: ChainId;
  tokenId: string;
  symbol?: string;
  name?: string;
  contractAddress?: string;
  decimals?: number;
  holders?: number;
  totalSupply?: string;
  rawDetails: Record<string, unknown>;
}

export interface AelfScanNftDetail {
  chainId: ChainId;
  collection: string;
  tokenId: string;
  name?: string;
  owner?: string;
  metadata?: Record<string, unknown>;
  rawDetails: Record<string, unknown>;
}

export interface AelfScanContractEvent {
  chainId: ChainId;
  contractAddress: string;
  eventName?: string;
  blockHeight?: number;
  txId?: string;
  index?: number;
  data?: Record<string, unknown>;
}

export interface AelfScanContractEventsResponse {
  chainId: ChainId;
  contractAddress: string;
  events: AelfScanContractEvent[];
  rawDetails: Record<string, unknown>;
}

export interface AelfScanAdapter {
  search(input: AelfScanSearchInput): Promise<AelfScanSearchResponse>;
  getAddressDetail(input: AelfScanAddressInput): Promise<AelfScanAddressDetail>;
  getTransactionDetail(input: AelfScanTransactionInput): Promise<AelfScanTransactionDetail>;
  getBlockDetail?(input: AelfScanBlockInput): Promise<AelfScanBlockDetail>;
  getStatistics?(input: AelfScanStatisticsInput): Promise<AelfScanStatisticsDetail>;
  getTokenDetail?(input: AelfScanTokenInput): Promise<AelfScanTokenDetail>;
  getNftDetail?(input: AelfScanNftInput): Promise<AelfScanNftDetail>;
  listContractEvents?(input: AelfScanContractEventsInput): Promise<AelfScanContractEventsResponse>;
  dispose?(): void;
}

export class ExplorerProviderUnavailableError extends Error {
  readonly details?: Record<string, unknown>;

  constructor(message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "ExplorerProviderUnavailableError";
    if (details !== undefined) {
      this.details = details;
    }
  }
}

interface AelfScanSdkResult {
  success: boolean;
  data?: unknown;
  error?: { code?: string; httpStatus?: number };
  traceId: string;
  raw?: unknown;
}

export interface AelfScanSdk {
  search(input: { chainId?: string; keyword: string; filterType?: number; searchType?: number }): Promise<AelfScanSdkResult>;
  getAddressDetail(input: { chainId?: string; address: string }): Promise<AelfScanSdkResult>;
  getTransactionDetail(input: { chainId?: string; transactionId: string; blockHeight?: number }): Promise<AelfScanSdkResult>;
  getBlockDetail(input: { chainId?: string; blockHeight: number }): Promise<AelfScanSdkResult>;
  getBlockchainOverview(input: Record<string, unknown> & { chainId?: string }): Promise<AelfScanSdkResult>;
  getTokenDetail(input: { chainId?: string; symbol: string }): Promise<AelfScanSdkResult>;
  getNftItemDetail(input: { chainId?: string; symbol: string }): Promise<AelfScanSdkResult>;
  getLogEvents(input: {
    chainId?: string;
    contractAddress: string;
    eventName?: string;
    startBlockHeight?: number;
    endBlockHeight?: number;
    maxResultCount?: number;
    skipCount?: number;
  }): Promise<AelfScanSdkResult>;
}

export interface OfficialAelfScanAdapterOptions {
  apiBaseUrl?: string;
  baseUrl?: string;
  timeoutMs?: number;
  sdk?: AelfScanSdk;
  circuitBreaker?: ProviderCircuitBreaker;
  circuitFailureThreshold?: number;
  circuitOpenDurationMs?: number;
}

export type HttpAelfScanAdapterOptions = OfficialAelfScanAdapterOptions;

let officialAelfScanSdkPromise: Promise<AelfScanSdk> | undefined;

async function loadOfficialAelfScanSdk(): Promise<AelfScanSdk> {
  officialAelfScanSdkPromise ??= loadOfficialSkillBundle("aelfscan").then((module) => {
    const requiredMethods = [
      "search",
      "getAddressDetail",
      "getTransactionDetail",
      "getBlockDetail",
      "getBlockchainOverview",
      "getTokenDetail",
      "getNftItemDetail",
      "getLogEvents"
    ] as const;
    for (const method of requiredMethods) {
      if (typeof module[method] !== "function") {
        throw new Error(`Official AelfScan SDK is missing ${method}`);
      }
    }
    return module as unknown as AelfScanSdk;
  });
  return await officialAelfScanSdkPromise;
}

function createRuntimeAelfScanSdk(): AelfScanSdk {
  const resolveSdk = async () => await loadOfficialAelfScanSdk();
  return {
    search: async (input) => await (await resolveSdk()).search(input),
    getAddressDetail: async (input) => await (await resolveSdk()).getAddressDetail(input),
    getTransactionDetail: async (input) => await (await resolveSdk()).getTransactionDetail(input),
    getBlockDetail: async (input) => await (await resolveSdk()).getBlockDetail(input),
    getBlockchainOverview: async (input) => await (await resolveSdk()).getBlockchainOverview(input),
    getTokenDetail: async (input) => await (await resolveSdk()).getTokenDetail(input),
    getNftItemDetail: async (input) => await (await resolveSdk()).getNftItemDetail(input),
    getLogEvents: async (input) => await (await resolveSdk()).getLogEvents(input)
  };
}

export class OfficialAelfScanAdapter implements AelfScanAdapter {
  private readonly apiBaseUrl: string | undefined;
  private readonly sdk: AelfScanSdk;
  private readonly circuitBreaker: ProviderCircuitBreaker;
  private readonly ownsCircuitBreaker: boolean;
  private readonly runtimeReadiness: ReadProviderRuntimeReadiness;

  constructor(options: OfficialAelfScanAdapterOptions = {}) {
    this.apiBaseUrl = normalizeBaseUrl(options.apiBaseUrl ?? options.baseUrl);
    this.sdk = options.sdk ?? createRuntimeAelfScanSdk();
    this.runtimeReadiness =
      options.sdk === undefined ? getOfficialSkillRuntimeReadiness("aelfscan") : injectedRuntimeReadiness();
    this.ownsCircuitBreaker = options.circuitBreaker === undefined;
    this.circuitBreaker =
      options.circuitBreaker ??
      new ProviderCircuitBreaker({
        timeoutMs: options.timeoutMs ?? 5_000,
        failureThreshold: options.circuitFailureThreshold ?? 3,
        openDurationMs: options.circuitOpenDurationMs ?? 30_000
      });
  }

  async search(input: AelfScanSearchInput): Promise<AelfScanSearchResponse> {
    const result = await this.callSdk("search", input.chainId ?? "all", async () =>
      await this.sdk.search({
        keyword: input.query,
        ...(input.chainId === undefined ? {} : { chainId: input.chainId })
      })
    );
    const response: AelfScanSearchResponse = {
      query: input.query,
      results: extractSearchProviderRecords(result.payload).slice(0, 50).map(mapSearchResult),
      rawDetails: providerMetadata(result.providerTraceId)
    };

    if (input.chainId !== undefined) {
      response.chainId = input.chainId;
    }

    return response;
  }

  async getAddressDetail(input: AelfScanAddressInput): Promise<AelfScanAddressDetail> {
    const result = await this.callSdk("address", input.chainId, async () =>
      await this.sdk.getAddressDetail({ chainId: input.chainId, address: input.address })
    );
    const record = toProviderRecord(result.payload);
    const detail: AelfScanAddressDetail = {
      chainId: input.chainId,
      address: readString(record, "address", "Address") ?? input.address,
      rawDetails: providerMetadata(result.providerTraceId)
    };

    assignIfPresent(detail, "balance", readString(record, "balance", "Balance", "amount", "Amount"));
    assignIfPresent(detail, "transactionCount", readNumber(record, "transactionCount", "txCount", "txns", "Transactions"));
    assignIfPresent(detail, "tokenCount", readNumber(record, "tokenCount", "TokenCount"));
    assignIfPresent(detail, "nftCount", readNumber(record, "nftCount", "NftCount", "NFTCount"));

    return detail;
  }

  async getTransactionDetail(input: AelfScanTransactionInput): Promise<AelfScanTransactionDetail> {
    const result = await this.callSdk("transaction", input.chainId, async () =>
      await this.sdk.getTransactionDetail({ chainId: input.chainId, transactionId: input.txId })
    );
    const record = toProviderRecord(result.payload);
    const detail: AelfScanTransactionDetail = {
      chainId: input.chainId,
      txId: readString(record, "txId", "transactionId", "TransactionId", "hash", "Hash") ?? input.txId,
      status: normalizeTransactionStatus(readString(record, "status", "Status", "transactionStatus", "TransactionStatus")),
      rawDetails: providerMetadata(result.providerTraceId)
    };

    assignIfPresent(detail, "from", readString(record, "from", "From"));
    assignIfPresent(detail, "to", readString(record, "to", "To"));
    assignIfPresent(detail, "method", readString(record, "method", "Method", "methodName", "functionName", "FunctionName"));
    assignIfPresent(detail, "blockHeight", readNumber(record, "blockHeight", "BlockHeight", "blockNumber", "BlockNumber"));
    assignIfPresent(detail, "timestamp", readString(record, "timestamp", "Timestamp", "blockTime", "time", "Time"));

    return detail;
  }

  async getBlockDetail(input: AelfScanBlockInput): Promise<AelfScanBlockDetail> {
    const blockHeight = Number(input.blockId);
    if (!Number.isSafeInteger(blockHeight) || blockHeight < 0) {
      throw new ExplorerProviderUnavailableError("AelfScan provider returned an invalid response");
    }
    const result = await this.callSdk("block", input.chainId, async () =>
      await this.sdk.getBlockDetail({ chainId: input.chainId, blockHeight })
    );
    const record = toProviderRecord(result.payload);
    const detail: AelfScanBlockDetail = {
      chainId: input.chainId,
      blockId: input.blockId,
      rawDetails: providerMetadata(result.providerTraceId)
    };

    assignIfPresent(detail, "blockHeight", readNumber(record, "blockHeight", "BlockHeight", "height", "Height"));
    assignIfPresent(detail, "blockHash", readString(record, "blockHash", "BlockHash", "hash", "Hash"));
    assignIfPresent(detail, "transactionCount", readNumber(record, "transactionCount", "TransactionCount", "txCount", "txns"));
    assignIfPresent(detail, "timestamp", readString(record, "timestamp", "Timestamp", "blockTime", "time", "Time"));

    return detail;
  }

  async getStatistics(input: AelfScanStatisticsInput): Promise<AelfScanStatisticsDetail> {
    const result = await this.callSdk("statistics", input.chainId, async () =>
      await this.sdk.getBlockchainOverview({
        chainId: input.chainId,
        ...(input.fromBlock === undefined ? {} : { fromBlock: input.fromBlock }),
        ...(input.toBlock === undefined ? {} : { toBlock: input.toBlock })
      })
    );
    const record = toProviderRecord(result.payload);
    const metricsSource = record.metrics ?? record.Metrics ?? record;
    const detail: AelfScanStatisticsDetail = {
      chainId: input.chainId,
      metrics: toBoundedRedactedRecord(metricsSource),
      rawDetails: providerMetadata(result.providerTraceId)
    };
    const range = buildRange(input.fromBlock, input.toBlock);
    if (range !== undefined) {
      detail.range = range;
    }

    return detail;
  }

  async getTokenDetail(input: AelfScanTokenInput): Promise<AelfScanTokenDetail> {
    const result = await this.callSdk("token", input.chainId, async () =>
      await this.sdk.getTokenDetail({ chainId: input.chainId, symbol: input.tokenId })
    );
    const record = toProviderRecord(result.payload);
    const detail: AelfScanTokenDetail = {
      chainId: input.chainId,
      tokenId: input.tokenId,
      rawDetails: providerMetadata(result.providerTraceId)
    };

    assignIfPresent(detail, "symbol", readString(record, "symbol", "Symbol"));
    assignIfPresent(detail, "name", readString(record, "name", "Name", "tokenName", "TokenName"));
    assignIfPresent(detail, "contractAddress", readString(record, "contractAddress", "ContractAddress", "address", "Address"));
    assignIfPresent(detail, "decimals", readNumber(record, "decimals", "Decimals"));
    assignIfPresent(detail, "holders", readNumber(record, "holders", "holderCount", "HolderCount"));
    assignIfPresent(detail, "totalSupply", readString(record, "totalSupply", "TotalSupply", "supply", "Supply"));

    return detail;
  }

  async getNftDetail(input: AelfScanNftInput): Promise<AelfScanNftDetail> {
    const symbol = input.tokenId.startsWith(`${input.collection}-`)
      ? input.tokenId
      : `${input.collection}-${input.tokenId}`;
    const result = await this.callSdk("nft", input.chainId, async () =>
      await this.sdk.getNftItemDetail({ chainId: input.chainId, symbol })
    );
    const record = toProviderRecord(result.payload);
    const detail: AelfScanNftDetail = {
      chainId: input.chainId,
      collection:
        readString(record, "collection", "Collection", "collectionName", "CollectionName", "collectionSymbol") ??
        input.collection,
      tokenId: readString(record, "tokenId", "TokenId", "id", "Id") ?? input.tokenId,
      rawDetails: providerMetadata(result.providerTraceId)
    };

    assignIfPresent(detail, "name", readString(record, "name", "Name", "alias", "Alias"));
    assignIfPresent(detail, "owner", readString(record, "owner", "Owner"));
    const metadata = record.metadata ?? record.Metadata;
    if (metadata !== undefined) {
      detail.metadata = toRedactedRecord(metadata);
    }

    return detail;
  }

  async listContractEvents(input: AelfScanContractEventsInput): Promise<AelfScanContractEventsResponse> {
    const result = await this.callSdk("contract-events", input.chainId, async () =>
      await this.sdk.getLogEvents({
        chainId: input.chainId,
        contractAddress: input.contractAddress,
        maxResultCount: Math.min(input.limit, 100),
        skipCount: input.offset,
        ...(input.eventName === undefined ? {} : { eventName: input.eventName }),
        ...(input.fromBlock === undefined ? {} : { startBlockHeight: input.fromBlock }),
        ...(input.toBlock === undefined ? {} : { endBlockHeight: input.toBlock })
      })
    );

    return {
      chainId: input.chainId,
      contractAddress: input.contractAddress,
      events: extractEventProviderRecords(result.payload)
        .slice(0, Math.min(input.limit, 100))
        .map((record) => mapContractEvent(record, input)),
      rawDetails: providerMetadata(result.providerTraceId)
    };
  }

  getReadiness(): {
    provider: "AelfScan";
    configured: boolean;
    status: "ready" | "degraded";
    runtime: ReadProviderRuntimeReadiness;
  } {
    const configured = this.apiBaseUrl !== undefined;
    return {
      provider: "AelfScan",
      configured,
      status: configured && this.runtimeReadiness.status === "ready" ? "ready" : "degraded",
      runtime: this.runtimeReadiness
    };
  }

  dispose(): void {
    if (this.ownsCircuitBreaker) {
      this.circuitBreaker.dispose();
    }
  }

  private async callSdk(
    capability: string,
    chainId: string,
    call: () => Promise<AelfScanSdkResult>
  ): Promise<{ payload: unknown; providerTraceId: string }> {
    if (this.apiBaseUrl === undefined) {
      throw new ExplorerProviderUnavailableError("AelfScan provider unavailable");
    }
    try {
      return await this.circuitBreaker.execute(
        providerCircuitKey("aelfscan", capability, chainId),
        async (signal) => unwrapSdkResult(await runOfficialSkillWithSignal(signal, call))
      );
    } catch (error) {
      if (error instanceof ExplorerProviderUnavailableError) {
        throw error;
      }
      throw new ExplorerProviderUnavailableError("AelfScan provider unavailable", safeErrorDetails(error));
    }
  }
}

/** @deprecated Kept as a source-compatible name; runtime calls use the official AelfScan SDK. */
export class HttpAelfScanAdapter extends OfficialAelfScanAdapter {}

function mapContractEvent(
  record: Record<string, unknown>,
  input: AelfScanContractEventsInput
): AelfScanContractEvent {
  const event: AelfScanContractEvent = {
    chainId: input.chainId,
    contractAddress: readString(record, "contractAddress", "ContractAddress") ?? input.contractAddress
  };

  assignIfPresent(event, "eventName", readString(record, "eventName", "EventName", "name", "Name") ?? input.eventName);
  assignIfPresent(event, "blockHeight", readNumber(record, "blockHeight", "BlockHeight", "height", "Height"));
  assignIfPresent(event, "txId", readString(record, "txId", "transactionId", "TransactionId", "hash", "Hash"));
  assignIfPresent(event, "index", readNumber(record, "index", "Index", "logIndex", "LogIndex"));
  const data =
    record.data ??
    record.Data ??
    record.args ??
    record.Args ??
    buildEventData(record.indexed, record.nonIndexed);
  if (data !== undefined) {
    event.data = toBoundedRedactedRecord(data);
  }

  return event;
}

function buildRange(
  fromBlock: number | undefined,
  toBlock: number | undefined
): { fromBlock?: number; toBlock?: number } | undefined {
  const range: { fromBlock?: number; toBlock?: number } = {};
  assignIfPresent(range, "fromBlock", fromBlock);
  assignIfPresent(range, "toBlock", toBlock);
  return Object.keys(range).length > 0 ? range : undefined;
}

export function createHttpAelfScanAdapterFromEnv(
  env: Record<string, string | undefined> = process.env
): HttpAelfScanAdapter {
  const config = loadReadProviderEndpointConfig(env);
  return new HttpAelfScanAdapter({
    ...(config.aelfScanApiBaseUrl === undefined ? {} : { apiBaseUrl: config.aelfScanApiBaseUrl }),
    timeoutMs: parsePositiveInteger(env.AELFSCAN_TIMEOUT_MS) ?? config.circuit.timeoutMs,
    circuitFailureThreshold: config.circuit.failureThreshold,
    circuitOpenDurationMs: config.circuit.openDurationMs
  });
}

export function toRedactedRecord(value: unknown): Record<string, unknown> {
  return toBoundedRedactedRecord(value);
}

function mapSearchResult(record: Record<string, unknown>): AelfScanSearchResult {
  const explicitType = readString(record, "type", "Type", "category", "Category");
  const address = readString(record, "address", "Address", "account", "Account");
  const txId = readString(record, "txId", "transactionId", "TransactionId", "hash", "Hash");
  const blockHeight = readNumber(record, "blockHeight", "BlockHeight", "blockNumber", "BlockNumber");
  const id =
    readString(record, "id", "Id", "value", "Value", "symbol", "Symbol") ??
    address ??
    txId ??
    (blockHeight === undefined ? undefined : String(blockHeight)) ??
    "unknown";
  const type = normalizeSearchResultType(explicitType, address, txId);
  const result: AelfScanSearchResult = {
    type,
    id
  };

  assignIfPresent(
    result,
    "label",
    readString(record, "label", "Label", "name", "Name", "title", "Title", "tokenName", "collectionName", "contractName")
  );
  assignIfPresent(result, "address", address);
  assignIfPresent(result, "txId", txId);
  assignIfPresent(result, "blockHeight", blockHeight);

  const metadata = buildMetadata(record, ["symbol", "Symbol", "network", "Network", "contractName", "ContractName"]);
  if (Object.keys(metadata).length > 0) {
    result.metadata = metadata;
  }

  return result;
}

function normalizeSearchResultType(
  value: string | undefined,
  address: string | undefined,
  txId: string | undefined
): AelfScanSearchResultType {
  const normalized = value?.trim().toUpperCase();

  if (normalized?.includes("ADDRESS") === true || address !== undefined) {
    return "ADDRESS";
  }
  if (normalized?.includes("TRANSACTION") === true || normalized === "TX" || txId !== undefined) {
    return "TRANSACTION";
  }
  if (normalized?.includes("BLOCK") === true) {
    return "BLOCK";
  }
  if (normalized?.includes("TOKEN") === true || normalized?.includes("NFT") === true) {
    return "TOKEN";
  }

  return "UNKNOWN";
}

function normalizeTransactionStatus(value: string | undefined): AelfScanTransactionStatus {
  const normalized = value?.trim().toUpperCase();

  if (normalized === undefined || normalized.length === 0) {
    return "UNKNOWN";
  }
  if (["MINED", "CONFIRMED", "SUCCESS", "SUCCESSFUL"].includes(normalized)) {
    return "CONFIRMED";
  }
  if (["FAILED", "FAIL", "ERROR", "NODE_VALIDATION_FAILED", "NODEVALIDATIONFAILED"].includes(normalized)) {
    return "FAILED";
  }
  if (["PENDING", "NOTEXISTED", "NOT_EXISTED", "QUEUED"].includes(normalized)) {
    return "PENDING";
  }

  return "UNKNOWN";
}

function extractProviderRecords(payload: unknown): Record<string, unknown>[] {
  if (Array.isArray(payload)) {
    return payload.filter(isRecord);
  }

  const record = toProviderRecord(payload);
  const nested = readArray(record, "data", "Data", "items", "Items", "results", "Results");
  return nested?.filter(isRecord) ?? [];
}

function extractSearchProviderRecords(payload: unknown): Record<string, unknown>[] {
  const record = toProviderRecord(payload);
  const records: Record<string, unknown>[] = [];
  appendTypedRecords(records, record, "accounts", "ADDRESS");
  appendTypedRecords(records, record, "contracts", "ADDRESS");
  appendTypedRecords(records, record, "tokens", "TOKEN");
  appendTypedRecords(records, record, "nfts", "TOKEN");
  appendTypedRecords(records, record, "blocks", "BLOCK");

  const block = record.block;
  if (isRecord(block)) {
    records.push({ ...block, type: "BLOCK" });
  }
  const transaction = record.transaction;
  if (isRecord(transaction)) {
    records.push({ ...transaction, type: "TRANSACTION" });
  }

  return records.length > 0 ? records : extractProviderRecords(payload);
}

function appendTypedRecords(
  target: Record<string, unknown>[],
  source: Record<string, unknown>,
  key: string,
  type: AelfScanSearchResultType
): void {
  const values = source[key];
  if (!Array.isArray(values)) {
    return;
  }
  for (const value of values) {
    if (isRecord(value)) {
      target.push({ ...value, type });
    }
  }
}

function extractEventProviderRecords(payload: unknown): Record<string, unknown>[] {
  const record = toProviderRecord(payload);
  const events = readArray(record, "logEvents", "LogEvents", "events", "Events", "items", "Items");
  return events?.filter(isRecord) ?? extractProviderRecords(payload);
}

function toProviderRecord(payload: unknown): Record<string, unknown> {
  if (isRecord(payload)) {
    const data = payload.data ?? payload.Data ?? payload.result ?? payload.Result;
    return isRecord(data) ? data : payload;
  }

  return {};
}

function readArray(record: Record<string, unknown>, ...keys: string[]): unknown[] | undefined {
  for (const key of keys) {
    const value = record[key];
    if (Array.isArray(value)) {
      return value;
    }
  }

  return undefined;
}

function readString(record: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
    if (typeof value === "number" && Number.isFinite(value)) {
      return String(value);
    }
  }

  return undefined;
}

function readNumber(record: Record<string, unknown>, ...keys: string[]): number | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === "string" && value.trim().length > 0) {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }

  return undefined;
}

function buildMetadata(record: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  const metadata: Record<string, unknown> = {};

  for (const key of keys) {
    const value = record[key];
    if (value !== undefined) {
      metadata[key] = redactSecrets(value);
    }
  }

  return metadata;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function assignIfPresent<T extends object, K extends keyof T>(target: T, key: K, value: T[K] | undefined): void {
  if (value !== undefined) {
    target[key] = value;
  }
}

function normalizeBaseUrl(value: string | undefined): string | undefined {
  const trimmed = value?.trim();

  if (trimmed === undefined || trimmed.length === 0) {
    return undefined;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("AelfScan apiBaseUrl must be an absolute HTTP(S) URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("AelfScan apiBaseUrl must use HTTP(S)");
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new Error("AelfScan apiBaseUrl must not contain URL credentials");
  }
  if (parsed.search.length > 0 || parsed.hash.length > 0) {
    throw new Error("AelfScan apiBaseUrl must not contain query parameters or fragments");
  }

  parsed.pathname = `${parsed.pathname.replace(/\/+$/u, "")}/`;
  return parsed.href;
}

function parsePositiveInteger(value: string | undefined): number | undefined {
  if (value === undefined) {
    return undefined;
  }

  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function safeErrorDetails(error: unknown): Record<string, unknown> | undefined {
  if (error instanceof Error) {
    return { cause: error.name };
  }

  return undefined;
}

function unwrapSdkResult(result: AelfScanSdkResult): { payload: unknown; providerTraceId: string } {
  if (result.success !== true) {
    throw new ExplorerProviderUnavailableError("AelfScan provider unavailable", {
      providerCode: result.error?.code ?? "AELFSCAN_SDK_ERROR"
    });
  }
  if (!isRecord(result.data)) {
    throw new ExplorerProviderUnavailableError("AelfScan provider returned an invalid response");
  }
  return {
    payload: result.data,
    providerTraceId: normalizeProviderTraceId(result.traceId)
  };
}

function normalizeProviderTraceId(value: string): string {
  const normalized = value.trim();
  if (!/^[A-Za-z0-9._:-]{1,128}$/u.test(normalized)) {
    return "unavailable";
  }
  return normalized;
}

function providerMetadata(providerTraceId: string): Record<string, unknown> {
  return {
    provider: "AelfScan",
    providerTraceId
  };
}

function buildEventData(indexed: unknown, nonIndexed: unknown): Record<string, unknown> | undefined {
  const data: Record<string, unknown> = {};
  if (indexed !== undefined) {
    data.indexed = indexed;
  }
  if (nonIndexed !== undefined) {
    data.nonIndexed = nonIndexed;
  }
  return Object.keys(data).length > 0 ? data : undefined;
}

function toBoundedRedactedRecord(value: unknown): Record<string, unknown> {
  const bounded = boundValue(redactSecrets(value), 0);
  if (isRecord(bounded)) {
    return bounded;
  }
  if (Array.isArray(bounded)) {
    return { items: bounded };
  }
  return { value: bounded };
}

function boundValue(value: unknown, depth: number): unknown {
  if (depth >= 5) {
    return "[TRUNCATED]";
  }
  if (typeof value === "string") {
    return value.length > 2_048 ? `${value.slice(0, 2_048)}[TRUNCATED]` : value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 100).map((entry) => boundValue(entry, depth + 1));
  }
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value)
        .slice(0, 100)
        .map(([key, entry]) => [key.slice(0, 128), boundValue(entry, depth + 1)])
    );
  }
  if (value === null || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  return String(value);
}
