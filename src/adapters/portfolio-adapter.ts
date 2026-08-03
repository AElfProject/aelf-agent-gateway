import { loadReadProviderEndpointConfig } from "../config/provider-endpoints.js";
import type { ChainId } from "../schemas/common.js";
import {
  getOfficialSkillRuntimeReadiness,
  injectedRuntimeReadiness,
  loadOfficialSkillBundle,
  runOfficialSkillWithSignal,
  type ReadProviderRuntimeReadiness
} from "./official-skill-runtime.js";
import { ProviderCircuitBreaker, providerCircuitKey } from "./provider-circuit-breaker.js";

export interface PortfolioProviderInput {
  chainId: ChainId;
  address: string;
  walletId: string;
}

export interface PortfolioProvider {
  getPortfolio(input: PortfolioProviderInput): Promise<unknown>;
  getTokenList?(input: PortfolioProviderInput): Promise<unknown>;
  dispose?(): void;
}

interface OfficialPortfolioConfig {
  network: "mainnet";
  apiUrl: string;
}

export interface PortfolioSdk {
  getTokenList(
    config: OfficialPortfolioConfig,
    input: { address: string; chainId: string; skipCount: number; maxResultCount: number }
  ): Promise<unknown>;
  getNFTCollections(
    config: OfficialPortfolioConfig,
    input: { address: string; skipCount: number; maxResultCount: number }
  ): Promise<unknown>;
  getNFTItems(
    config: OfficialPortfolioConfig,
    input: { address: string; symbol: string; skipCount: number; maxResultCount: number }
  ): Promise<unknown>;
}

export interface OfficialPortfolioProviderOptions {
  apiBaseUrl: string;
  sdk?: PortfolioSdk;
  timeoutMs?: number;
  circuitBreaker?: ProviderCircuitBreaker;
  circuitFailureThreshold?: number;
  circuitOpenDurationMs?: number;
}

export class PortfolioProviderUnavailableError extends Error {
  readonly details?: Record<string, unknown>;

  constructor(message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "PortfolioProviderUnavailableError";
    if (details !== undefined) {
      this.details = details;
    }
  }
}

const maxPortfolioItems = 100;
const maxNftCollections = 20;

const officialPortfolioSdk: PortfolioSdk = {
  getTokenList: async (config, input) => await (await loadOfficialPortfolioSdk()).getTokenList(config, input),
  getNFTCollections: async (config, input) =>
    await (await loadOfficialPortfolioSdk()).getNFTCollections(config, input),
  getNFTItems: async (config, input) => await (await loadOfficialPortfolioSdk()).getNFTItems(config, input)
};

let officialPortfolioSdkPromise: Promise<PortfolioSdk> | undefined;

async function loadOfficialPortfolioSdk(): Promise<PortfolioSdk> {
  officialPortfolioSdkPromise ??= loadOfficialSkillBundle("portkey-eoa")
    .then((module) => {
      for (const method of ["getTokenList", "getNFTCollections", "getNFTItems"] as const) {
        if (typeof module[method] !== "function") {
          throw new Error(`Official Portkey asset SDK is missing ${method}`);
        }
      }
      return module as unknown as PortfolioSdk;
    });
  return await officialPortfolioSdkPromise;
}

export class OfficialPortfolioProvider implements PortfolioProvider {
  private readonly config: OfficialPortfolioConfig;
  private readonly sdk: PortfolioSdk;
  private readonly circuitBreaker: ProviderCircuitBreaker;
  private readonly ownsCircuitBreaker: boolean;
  private readonly runtimeReadiness: ReadProviderRuntimeReadiness;

  constructor(options: OfficialPortfolioProviderOptions) {
    this.config = {
      network: "mainnet",
      apiUrl: normalizeApiBaseUrl(options.apiBaseUrl)
    };
    this.sdk = options.sdk ?? officialPortfolioSdk;
    this.runtimeReadiness =
      options.sdk === undefined ? getOfficialSkillRuntimeReadiness("portkey-eoa") : injectedRuntimeReadiness();
    this.ownsCircuitBreaker = options.circuitBreaker === undefined;
    this.circuitBreaker =
      options.circuitBreaker ??
      new ProviderCircuitBreaker({
        timeoutMs: options.timeoutMs ?? 5_000,
        failureThreshold: options.circuitFailureThreshold ?? 3,
        openDurationMs: options.circuitOpenDurationMs ?? 30_000
      });
  }

  async getTokenList(input: PortfolioProviderInput): Promise<unknown> {
    try {
      return await this.circuitBreaker.execute(
        providerCircuitKey("portkey-assets", "token-list", input.chainId),
        async (signal) => {
          const response = await runOfficialSkillWithSignal(
            signal,
            async () =>
              await this.sdk.getTokenList(this.config, {
                address: input.address,
                chainId: input.chainId,
                skipCount: 0,
                maxResultCount: maxPortfolioItems
              })
          );
          return {
            address: input.address,
            tokens: extractItems(response)
              .filter((item) => readString(item, "chainId", "ChainId") === input.chainId)
              .slice(0, maxPortfolioItems)
              .map(projectToken)
          };
        }
      );
    } catch (error) {
      throw mapPortfolioUnavailable(error);
    }
  }

  async getPortfolio(input: PortfolioProviderInput): Promise<unknown> {
    const tokenPayload = await this.getTokenList(input);
    try {
      const nfts = await this.circuitBreaker.execute(
        providerCircuitKey("portkey-assets", "nft-portfolio", input.chainId),
        async (signal) => await runOfficialSkillWithSignal(signal, async () => await this.loadNfts(input))
      );
      return {
        address: input.address,
        tokens: readArray(toRecord(tokenPayload), "tokens"),
        nfts
      };
    } catch (error) {
      throw mapPortfolioUnavailable(error);
    }
  }

  getReadiness(): {
    provider: "portkey-assets";
    configured: true;
    status: "ready" | "degraded";
    runtime: ReadProviderRuntimeReadiness;
  } {
    return {
      provider: "portkey-assets",
      configured: true,
      status: this.runtimeReadiness.status === "ready" ? "ready" : "degraded",
      runtime: this.runtimeReadiness
    };
  }

  dispose(): void {
    if (this.ownsCircuitBreaker) {
      this.circuitBreaker.dispose();
    }
  }

  private async loadNfts(input: PortfolioProviderInput): Promise<Record<string, unknown>[]> {
    const collectionsResponse = await this.sdk.getNFTCollections(this.config, {
      address: input.address,
      skipCount: 0,
      maxResultCount: maxNftCollections
    });
    const collections = extractItems(collectionsResponse)
      .filter((collection) => {
        const chainId = readString(collection, "chainId", "ChainId");
        return chainId === undefined || chainId === input.chainId;
      })
      .slice(0, maxNftCollections);
    const itemGroups = await Promise.all(
      collections.map(async (collection) => {
        const symbol = readString(collection, "symbol", "collectionSymbol", "Symbol", "CollectionSymbol");
        if (symbol === undefined) {
          return [];
        }
        const response = await this.sdk.getNFTItems(this.config, {
          address: input.address,
          symbol,
          skipCount: 0,
          maxResultCount: maxPortfolioItems
        });
        const collectionName =
          readString(collection, "collectionName", "CollectionName", "name", "Name") ?? symbol;
        return extractItems(response)
          .filter((item) => {
            const chainId = readString(item, "chainId", "ChainId");
            return chainId === undefined || chainId === input.chainId;
          })
          .map((item) => projectNft(item, collectionName));
      })
    );

    return itemGroups.flat().slice(0, maxPortfolioItems);
  }
}

export function createOfficialPortfolioProviderFromEnv(
  env: Record<string, string | undefined> = process.env
): OfficialPortfolioProvider | undefined {
  const config = loadReadProviderEndpointConfig(env);
  if (config.portfolioApiBaseUrl === undefined) {
    return undefined;
  }
  return new OfficialPortfolioProvider({
    apiBaseUrl: config.portfolioApiBaseUrl,
    timeoutMs: config.circuit.timeoutMs,
    circuitFailureThreshold: config.circuit.failureThreshold,
    circuitOpenDurationMs: config.circuit.openDurationMs
  });
}

/**
 * Compatibility factory retained for app composition. When the official public
 * asset endpoint is configured it returns the concrete provider; otherwise it
 * preserves the stable unavailable error contract.
 */
export function createUnavailablePortfolioProvider(
  env: Record<string, string | undefined> = process.env
): PortfolioProvider {
  const configured = createOfficialPortfolioProviderFromEnv(env);
  if (configured !== undefined) {
    return configured;
  }
  return {
    async getPortfolio() {
      throw new PortfolioProviderUnavailableError("Portfolio provider unavailable");
    },
    async getTokenList() {
      throw new PortfolioProviderUnavailableError("Portfolio provider unavailable");
    }
  };
}

function projectToken(value: Record<string, unknown>): Record<string, unknown> {
  return {
    symbol: readString(value, "symbol", "Symbol"),
    balanceRaw: readString(value, "balance", "balanceRaw", "Balance", "BalanceRaw"),
    decimals: readNumber(value, "decimals", "Decimals"),
    tokenContractAddress: readString(
      value,
      "tokenContractAddress",
      "TokenContractAddress",
      "contractAddress",
      "ContractAddress"
    )
  };
}

function projectNft(value: Record<string, unknown>, collection: string): Record<string, unknown> {
  const symbol = readString(value, "symbol", "Symbol");
  return {
    collection,
    tokenId: readString(value, "tokenId", "TokenId", "id", "Id") ?? readNftTokenId(symbol),
    amountRaw: readString(value, "balance", "amountRaw", "Balance", "AmountRaw")
  };
}

function readNftTokenId(symbol: string | undefined): string | undefined {
  if (symbol === undefined) {
    return undefined;
  }
  const separator = symbol.lastIndexOf("-");
  return separator >= 0 && separator < symbol.length - 1 ? symbol.slice(separator + 1) : symbol;
}

function extractItems(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) {
    return value.filter(isRecord);
  }
  const record = toRecord(value);
  const data = record.data ?? record.Data;
  if (Array.isArray(data)) {
    return data.filter(isRecord);
  }
  if (isRecord(data)) {
    return readArray(data, "data", "items", "Items", "list", "List").filter(isRecord);
  }
  return readArray(record, "items", "Items", "list", "List").filter(isRecord);
}

function readArray(record: Record<string, unknown>, ...keys: string[]): unknown[] {
  for (const key of keys) {
    const value = record[key];
    if (Array.isArray(value)) {
      return value;
    }
  }
  return [];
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

function toRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeApiBaseUrl(value: string): string {
  const trimmed = value.trim();
  const parsed = new URL(trimmed);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Portfolio apiBaseUrl must use HTTP(S)");
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new Error("Portfolio apiBaseUrl must not contain URL credentials");
  }
  if (parsed.search.length > 0 || parsed.hash.length > 0) {
    throw new Error("Portfolio apiBaseUrl must not contain query parameters or fragments");
  }
  parsed.pathname = parsed.pathname.replace(/\/+$/u, "");
  return parsed.href.replace(/\/+$/u, "");
}

function mapPortfolioUnavailable(error: unknown): PortfolioProviderUnavailableError {
  if (error instanceof PortfolioProviderUnavailableError) {
    return error;
  }
  return new PortfolioProviderUnavailableError("Portfolio provider unavailable", safeErrorDetails(error));
}

function safeErrorDetails(error: unknown): Record<string, unknown> | undefined {
  return error instanceof Error ? { cause: error.name } : undefined;
}
