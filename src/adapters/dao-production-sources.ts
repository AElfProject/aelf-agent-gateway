import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import type { RuntimeConfig } from "../config/env.js";
import {
  loadReadProviderEndpointConfig,
  resolveAelfNodeRpcUrl,
  type ReadProviderEndpointConfig
} from "../config/provider-endpoints.js";
import { resolveAelfAddressForChain } from "../domain/address.js";
import type { AelfNodeAdapter } from "./aelf-node-adapter.js";
import { HttpAelfNodeAdapter } from "./aelf-node-adapter.js";
import {
  ContractViewAdapter,
  OfficialAelfNodeContractViewProvider,
  type ContractViewProvider
} from "./contract-view-adapter.js";
import type { DaoCreateDescriptorSource, DaoContractSet } from "./dao-create-codec.js";
import type {
  DaoCreatedLog,
  DaoFixture,
  DaoFixtureSource,
  GovernanceTokenFixture
} from "./dao-fixture-reader.js";

type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export interface ProductionDaoSources {
  readonly daoCreateDescriptorSource?: DaoCreateDescriptorSource;
  readonly daoFixtureSource?: DaoFixtureSource;
  readonly contractViewProvider?: ContractViewProvider;
  readonly aelfNodeAdapter?: AelfNodeAdapter;
  dispose(): void;
}

export interface ProductionDaoSourceDependencies {
  readonly fetchFn?: FetchLike;
  readonly contractViewProvider?: ContractViewProvider;
  readonly aelfNodeAdapter?: AelfNodeAdapter;
  readonly now?: () => Date;
}

export function composeProductionDaoSources(
  runtimeConfig: RuntimeConfig,
  env: Record<string, string | undefined> = process.env,
  dependencies: ProductionDaoSourceDependencies = {}
): ProductionDaoSources {
  const endpoints = loadReadProviderEndpointConfig(env);
  const rpcUrl = resolveAelfNodeRpcUrl(endpoints.node, "tDVV");
  const configuredContracts = runtimeConfig.domainProviders.tomorrowDao.chains.tDVV.contracts;
  const multiToken = configuredTdvvMultiToken(runtimeConfig);
  if (rpcUrl === undefined || configuredContracts === undefined || multiToken === undefined) {
    return Object.freeze({ dispose() {} });
  }
  const contracts: DaoContractSet = {
    dao: configuredContracts.dao,
    proposal: configuredContracts.proposal,
    vote: configuredContracts.vote
  };

  const ownsContractViewProvider = dependencies.contractViewProvider === undefined;
  const contractViewProvider = dependencies.contractViewProvider ?? new OfficialAelfNodeContractViewProvider({
    routingConfig: endpoints.node,
    timeoutMs: endpoints.circuit.timeoutMs,
    circuitFailureThreshold: endpoints.circuit.failureThreshold,
    circuitOpenDurationMs: endpoints.circuit.openDurationMs
  });
  const ownsAelfNodeAdapter = dependencies.aelfNodeAdapter === undefined;
  const aelfNodeAdapter = dependencies.aelfNodeAdapter ?? new HttpAelfNodeAdapter({
    routingConfig: endpoints.node,
    timeoutMs: endpoints.circuit.timeoutMs,
    circuitFailureThreshold: endpoints.circuit.failureThreshold,
    circuitOpenDurationMs: endpoints.circuit.openDurationMs
  });
  const descriptorSource = new HttpDaoCreateDescriptorSource({
    rpcUrl,
    contractAddress: contracts.dao,
    timeoutMs: endpoints.circuit.timeoutMs,
    ...(dependencies.fetchFn === undefined ? {} : { fetchFn: dependencies.fetchFn })
  });
  const fixtureSource = new PublicNodeDaoFixtureSource({
    contracts,
    multiToken,
    descriptorSource,
    contractView: new ContractViewAdapter(contractViewProvider),
    aelfNode: aelfNodeAdapter,
    ...(dependencies.now === undefined ? {} : { now: dependencies.now })
  });
  return Object.freeze({
    daoCreateDescriptorSource: descriptorSource,
    daoFixtureSource: fixtureSource,
    contractViewProvider,
    aelfNodeAdapter,
    dispose() {
      if (ownsContractViewProvider) contractViewProvider.dispose?.();
      if (ownsAelfNodeAdapter) aelfNodeAdapter.dispose?.();
    }
  });
}

class HttpDaoCreateDescriptorSource implements DaoCreateDescriptorSource {
  private readonly fetchFn: FetchLike;

  constructor(private readonly options: {
    readonly rpcUrl: string;
    readonly contractAddress: string;
    readonly timeoutMs: number;
    readonly fetchFn?: FetchLike;
  }) {
    this.fetchFn = options.fetchFn ?? fetch;
  }

  async readCurrentDescriptor(input: {
    chainId: "tDVV";
    contractAddress: string;
  }): Promise<{ descriptorBytes: Uint8Array }> {
    if (input.chainId !== "tDVV" || input.contractAddress !== this.options.contractAddress) {
      throw new Error("DAO descriptor request does not match configured tDVV contract");
    }
    const url = new URL("api/blockChain/contractFileDescriptorSet", this.options.rpcUrl);
    url.searchParams.set("address", input.contractAddress);
    let response: Response;
    try {
      response = await this.fetchFn(url, {
        method: "GET",
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(this.options.timeoutMs)
      });
    } catch {
      throw new Error("DAO descriptor provider is unavailable");
    }
    if (!response.ok) throw new Error("DAO descriptor provider is unavailable");
    const contentLength = Number(response.headers.get("content-length"));
    if (Number.isFinite(contentLength) && contentLength > 1_400_000) {
      throw new Error("DAO descriptor response exceeds the bounded size");
    }
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > 1_400_000) {
      throw new Error("DAO descriptor response exceeds the bounded size");
    }
    const encoded = descriptorBase64(text);
    const descriptorBytes = Buffer.from(encoded, "base64");
    if (
      descriptorBytes.byteLength === 0 ||
      descriptorBytes.byteLength > 1_048_576 ||
      descriptorBytes.toString("base64") !== encoded
    ) {
      throw new Error("DAO descriptor provider returned an invalid response");
    }
    return Object.freeze({ descriptorBytes: new Uint8Array(descriptorBytes) });
  }
}

class PublicNodeDaoFixtureSource implements DaoFixtureSource {
  private readonly now: () => Date;

  constructor(private readonly options: {
    readonly contracts: DaoContractSet;
    readonly multiToken: string;
    readonly descriptorSource: DaoCreateDescriptorSource;
    readonly contractView: ContractViewAdapter;
    readonly aelfNode: AelfNodeAdapter;
    readonly now?: () => Date;
  }) {
    this.now = options.now ?? (() => new Date());
  }

  async readGovernanceToken(input: {
    chainId: "tDVV";
    creator: string;
    symbol: string;
  }): Promise<GovernanceTokenFixture> {
    const [tokenInfoValue, balanceValue] = await Promise.all([
      this.view(this.options.multiToken, "GetTokenInfo", { symbol: input.symbol }),
      this.view(this.options.multiToken, "GetBalance", { owner: input.creator, symbol: input.symbol })
    ]);
    const tokenInfo = unwrapRecord(tokenInfoValue);
    const balance = unwrapRecord(balanceValue);
    return Object.freeze({
      confirmed: true,
      chainId: "tDVV",
      symbol: requiredText(tokenInfo, "symbol"),
      decimals: requiredInteger(tokenInfo, "decimals", 18),
      owner: normalizedAddress(requiredText(tokenInfo, "owner")),
      issuer: normalizedAddress(requiredText(tokenInfo, "issuer")),
      balanceRaw: requiredAmount(balance, "balance", "amount"),
      tokenContract: this.options.multiToken,
      observedAt: observedAt(this.now)
    });
  }

  async readCreateLogs(input: { chainId: "tDVV"; txId: string }): Promise<readonly DaoCreatedLog[]> {
    const transaction = await this.options.aelfNode.getTransactionResult(input);
    if (transaction.status !== "CONFIRMED" || transaction.txId !== input.txId) return [];
    const logs = arrayField(transaction.rawDetails, "logs", "Logs");
    const descriptor = await this.options.descriptorSource.readCurrentDescriptor({
      chainId: "tDVV",
      contractAddress: this.options.contracts.dao
    });
    return logs.flatMap((value) => {
      const log = asRecord(value);
      if (
        optionalText(log, "name", "Name", "eventName") !== "DAOCreated" ||
        !sameConfiguredAddress(optionalText(log, "address", "Address", "contractAddress"), this.options.contracts.dao)
      ) {
        return [];
      }
      const daoId = decodedDaoId(log) ?? decodeDaoCreatedId(descriptor.descriptorBytes, log);
      return daoId === undefined ? [] : [{
        chainId: "tDVV" as const,
        txId: input.txId,
        contractAddress: this.options.contracts.dao,
        eventName: "DAOCreated" as const,
        daoId
      }];
    });
  }

  async readDaoFixture(input: { chainId: "tDVV"; daoId: string }): Promise<DaoFixture> {
    const info = unwrapRecord(await this.view(this.options.contracts.dao, "GetDAOInfo", { daoId: input.daoId }));
    const addressList = unwrapRecord(info.contractAddressList);
    const descriptor = await this.options.descriptorSource.readCurrentDescriptor({
      chainId: "tDVV",
      contractAddress: this.options.contracts.dao
    });
    return Object.freeze({
      confirmed: requiredBoolean(info, "subsistStatus"),
      chainId: "tDVV",
      daoId: requiredHash(info, "daoId"),
      creator: normalizedAddress(requiredText(info, "creator")),
      governanceToken: requiredText(info, "governanceToken"),
      governanceMechanism: requiredInteger(info, "governanceMechanism", 16) === 0 ? "REFERENDUM" : failText(),
      voteMechanism: requiredText(info, "voteMechanism") === "TOKEN_BALLOT" ? "TOKEN_BALLOT" : failText(),
      proposalTokenAmount: requiredAmount(info, "proposalThreshold"),
      voteTokenAmount: requiredAmount(info, "voteTokenAmount", "minimalVoteThreshold"),
      proposalSchemeAddress: normalizedAddress(requiredText(addressList, "governanceContractAddress")),
      voteSchemeId: requiredHash(info, "voteSchemeId"),
      proposalToken: requiredHash(info, "proposalToken"),
      contracts: this.options.contracts,
      descriptorHash: createHash("sha256").update(descriptor.descriptorBytes).digest("hex"),
      observedAt: observedAt(this.now)
    });
  }

  private async view(contractAddress: string, methodName: string, params: Record<string, unknown>): Promise<unknown> {
    try {
      return await this.options.contractView.viewContract({
        chainId: "tDVV",
        contractAddress,
        methodName,
        params
      });
    } catch {
      throw new Error("DAO public-node fixture provider is unavailable");
    }
  }
}

function configuredTdvvMultiToken(runtimeConfig: RuntimeConfig): string | undefined {
  const domainContract = runtimeConfig.domainProviders.eforest.chains.tDVV.contracts?.multiToken;
  const tokenContract = runtimeConfig.domainProviders.eforest.token?.chains.tDVV.contracts?.multiToken;
  return domainContract !== undefined && tokenContract !== undefined && domainContract !== tokenContract
    ? undefined
    : domainContract ?? tokenContract;
}

function descriptorBase64(text: string): string {
  const trimmed = text.trim();
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (typeof parsed === "string") return parsed;
    if (isRecord(parsed)) {
      const value = parsed.fileDescriptorSet ?? parsed.descriptorBase64 ?? parsed.data;
      if (typeof value === "string") return value;
    }
  } catch {
    if (/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(trimmed)) {
      return trimmed;
    }
  }
  throw new Error("DAO descriptor provider returned an invalid response");
}

function decodeDaoCreatedId(descriptorBytes: Uint8Array, log: Record<string, unknown>): string | undefined {
  try {
    const require = createRequire(import.meta.url);
    const sdk = require("aelf-sdk") as { pbjs: { Root: { fromDescriptor(value: unknown, syntax: string): unknown } } };
    const sdkRequire = createRequire(require.resolve("aelf-sdk"));
    const descriptor = sdkRequire("@aelfqueen/protobufjs/ext/descriptor") as {
      FileDescriptorSet: { decode(value: Uint8Array): unknown };
    };
    const root = sdk.pbjs.Root.fromDescriptor(descriptor.FileDescriptorSet.decode(descriptorBytes), "proto3") as {
      resolveAll(): void;
      lookupType(name: string): {
        decode(value: Uint8Array): unknown;
        toObject(value: unknown, options: Record<string, unknown>): Record<string, unknown>;
      };
    };
    root.resolveAll();
    const type = root.lookupType("DAOCreated");
    const encodedParts = [optionalText(log, "nonIndexed", "NonIndexed"), ...stringArray(log.indexed ?? log.Indexed)];
    for (const encoded of encodedParts) {
      if (encoded === undefined) continue;
      const decoded = type.toObject(type.decode(Buffer.from(encoded, "base64")), { bytes: String });
      const daoId = requiredHashOrUndefined(decoded, "daoId");
      if (daoId !== undefined) return daoId;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function decodedDaoId(log: Record<string, unknown>): string | undefined {
  const decoded = isRecord(log.decoded) ? log.decoded : isRecord(log.Decoded) ? log.Decoded : log;
  return requiredHashOrUndefined(decoded, "daoId");
}

function requiredHash(record: Record<string, unknown>, key: string): string {
  const value = requiredHashOrUndefined(record, key);
  if (value === undefined) throw new Error(`${key} is missing`);
  return value;
}

function requiredHashOrUndefined(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  if (typeof value === "string" && /^[a-f0-9]{64}$/iu.test(value)) return value.toLowerCase();
  if (typeof value === "string") {
    const bytes = Buffer.from(value, "base64");
    if (bytes.byteLength === 32 && bytes.toString("base64") === value) return bytes.toString("hex");
  }
  if (isRecord(value)) return requiredHashOrUndefined(value, "value");
  return undefined;
}

function normalizedAddress(value: string): string {
  return resolveAelfAddressForChain(value, "tDVV").address;
}

function sameConfiguredAddress(value: string | undefined, expected: string): boolean {
  if (value === undefined) return false;
  try {
    return normalizedAddress(value) === normalizedAddress(expected);
  } catch {
    return false;
  }
}

function unwrapRecord(value: unknown): Record<string, unknown> {
  const record = asRecord(value);
  return isRecord(record.value) ? record.value : record;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error("DAO public-node response is malformed");
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requiredText(record: Record<string, unknown>, ...keys: string[]): string {
  const value = optionalText(record, ...keys);
  if (value === undefined || value.length > 512) throw new Error(`${keys[0]} is missing`);
  return value;
}

function optionalText(record: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return undefined;
}

function requiredAmount(record: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = record[key];
    const text = typeof value === "number" || typeof value === "bigint" ? String(value) : value;
    if (typeof text === "string" && /^(?:0|[1-9][0-9]*)$/u.test(text)) return text;
  }
  throw new Error(`${keys[0]} is not an atomic amount`);
}

function requiredInteger(record: Record<string, unknown>, key: string, maximum: number): number {
  const value = record[key];
  const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  if (!Number.isSafeInteger(number) || number < 0 || number > maximum) throw new Error(`${key} is invalid`);
  return number;
}

function requiredBoolean(record: Record<string, unknown>, key: string): boolean {
  if (typeof record[key] !== "boolean") throw new Error(`${key} is invalid`);
  return record[key];
}

function arrayField(record: Record<string, unknown>, ...keys: string[]): unknown[] {
  for (const key of keys) if (Array.isArray(record[key])) return record[key];
  return [];
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

function observedAt(now: () => Date): string {
  const value = now();
  if (!Number.isFinite(value.getTime())) throw new Error("DAO public-node clock is invalid");
  return value.toISOString();
}

function failText(): never {
  throw new Error("DAO public-node response does not match the required governance policy");
}
