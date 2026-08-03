import { parseAelfAddress, resolveAelfAddressForChain } from "../domain/address.js";
import type { ChainId } from "../schemas/common.js";

const chainIds = ["AELF", "tDVV"] as const satisfies readonly ChainId[];
const decimalPattern = /^(?:0|[1-9]\d*)(?:\.\d+)?$/u;
const integerPattern = /^(?:0|[1-9]\d*)$/u;
const symbolPattern = /^[A-Z][A-Z0-9]{0,15}$/u;

interface ProviderCircuitConfig {
  timeoutMs: number;
  circuitFailureThreshold: number;
  circuitOpenMs: number;
}

interface DomainChainConfig<Contracts> {
  writeEnabled: boolean;
  contracts?: Contracts;
}

interface AwakenContracts {
  token: string;
  swapHook: string;
}

interface TomorrowDaoContracts {
  dao: string;
  proposal: string;
  vote: string;
}

interface EforestContracts {
  collection: string;
  multiToken: string;
  market: string;
}

export interface AwakenProviderConfig extends ProviderCircuitConfig {
  enabled: boolean;
  apiBaseUrl?: string;
  allowanceMode: "exact";
  quoteTtlMs: number;
  maxSlippageBps: number;
  maxAmountBySymbol: Readonly<Record<string, string>>;
  chains: Record<ChainId, DomainChainConfig<AwakenContracts>>;
}

export interface TomorrowDaoProviderConfig extends ProviderCircuitConfig {
  enabled: boolean;
  apiBaseUrl?: string;
  authBaseUrl?: string;
  proposalTtlMs: number;
  proposalTargetAllowlist: readonly string[];
  maxVoteAmount: string;
  chains: Record<ChainId, DomainChainConfig<TomorrowDaoContracts>>;
}

export interface EforestProviderConfig extends ProviderCircuitConfig {
  enabled: boolean;
  apiBaseUrl?: string;
  cmsBaseUrl?: string;
  quoteTtlMs: number;
  maxMetadataBytes: number;
  maxRoyaltyBps: number;
  maxSupply: string;
  maxPaymentBySymbol: Readonly<Record<string, string>>;
  allowedSymbolPrefixes: readonly string[];
  chains: Record<ChainId, DomainChainConfig<EforestContracts>>;
}

export interface DomainProviderConfig {
  awaken: AwakenProviderConfig;
  tomorrowDao: TomorrowDaoProviderConfig;
  eforest: EforestProviderConfig;
}

export function loadDomainProviderConfig(
  env: Record<string, string | undefined> = process.env
): DomainProviderConfig {
  const errors: string[] = [];
  const awaken = loadAwakenConfig(env, errors);
  const tomorrowDao = loadTomorrowDaoConfig(env, errors);
  const eforest = loadEforestConfig(env, errors);

  if (errors.length > 0) {
    throw new Error(`Invalid domain provider configuration: ${errors.join("; ")}`);
  }

  return { awaken, tomorrowDao, eforest };
}

function loadAwakenConfig(
  env: Record<string, string | undefined>,
  errors: string[]
): AwakenProviderConfig {
  const enabled = readBoolean(env, "AWAKEN_PROVIDER_ENABLED", false, errors);
  const apiBaseUrl = readEndpoint(env, "AWAKEN_API_BASE_URL", errors);
  const allowanceMode = env.AWAKEN_ALLOWANCE_MODE?.trim() || "exact";
  if (allowanceMode !== "exact") {
    errors.push("AWAKEN_ALLOWANCE_MODE must be exact");
  }
  if (enabled && apiBaseUrl === undefined) {
    errors.push("AWAKEN_API_BASE_URL is required when AWAKEN_PROVIDER_ENABLED=true");
  }

  const chains = loadChains<AwakenContracts>(env, "AWAKEN", enabled, errors, [
    ["token", "TOKEN_CONTRACT"],
    ["swapHook", "SWAP_HOOK_CONTRACT"]
  ]);
  const maxAmountBySymbol = readDecimalMap(env, "AWAKEN_MAX_AMOUNT_BY_SYMBOL_JSON", errors);
  if (hasEnabledWrite(chains) && Object.keys(maxAmountBySymbol).length === 0) {
    errors.push("AWAKEN_MAX_AMOUNT_BY_SYMBOL_JSON must define at least one positive cap when Awaken writes are enabled");
  }

  return {
    enabled,
    ...(apiBaseUrl === undefined ? {} : { apiBaseUrl }),
    allowanceMode: "exact" as const,
    quoteTtlMs: readPositiveInteger(env, "AWAKEN_QUOTE_TTL_MS", 60_000, errors),
    ...loadCircuitConfig(env, "AWAKEN", errors),
    maxSlippageBps: readBasisPoints(env, "AWAKEN_MAX_SLIPPAGE_BPS", 100, errors),
    maxAmountBySymbol,
    chains
  };
}

function loadTomorrowDaoConfig(
  env: Record<string, string | undefined>,
  errors: string[]
): TomorrowDaoProviderConfig {
  const enabled = readBoolean(env, "TOMORROWDAO_PROVIDER_ENABLED", false, errors);
  const apiBaseUrl = readEndpoint(env, "TOMORROWDAO_API_BASE_URL", errors);
  const authBaseUrl = readEndpoint(env, "TOMORROWDAO_AUTH_BASE_URL", errors);
  if (enabled && apiBaseUrl === undefined) {
    errors.push("TOMORROWDAO_API_BASE_URL is required when TOMORROWDAO_PROVIDER_ENABLED=true");
  }

  const writeRequested = isWriteRequested(env, "TOMORROWDAO");
  if (writeRequested && authBaseUrl === undefined) {
    errors.push("TOMORROWDAO_AUTH_BASE_URL is required when TomorrowDAO writes are enabled");
  }

  const chains = loadChains<TomorrowDaoContracts>(env, "TOMORROWDAO", enabled, errors, [
    ["dao", "DAO_CONTRACT"],
    ["proposal", "PROPOSAL_CONTRACT"],
    ["vote", "VOTE_CONTRACT"]
  ]);
  const proposalTargetAllowlist = readAddressList(
    env,
    "TOMORROWDAO_PROPOSAL_TARGET_ALLOWLIST",
    errors
  );
  const maxVoteAmount = readIntegerString(env, "TOMORROWDAO_MAX_VOTE_AMOUNT", "0", errors);
  if (hasEnabledWrite(chains)) {
    if (proposalTargetAllowlist.length === 0) {
      errors.push(
        "TOMORROWDAO_PROPOSAL_TARGET_ALLOWLIST must contain at least one address when TomorrowDAO writes are enabled"
      );
    }
    if (!isPositiveIntegerString(maxVoteAmount)) {
      errors.push("TOMORROWDAO_MAX_VOTE_AMOUNT must be greater than zero when TomorrowDAO writes are enabled");
    }
  }

  return {
    enabled,
    ...(apiBaseUrl === undefined ? {} : { apiBaseUrl }),
    ...(authBaseUrl === undefined ? {} : { authBaseUrl }),
    proposalTtlMs: readPositiveInteger(env, "TOMORROWDAO_PROPOSAL_TTL_MS", 300_000, errors),
    ...loadCircuitConfig(env, "TOMORROWDAO", errors),
    proposalTargetAllowlist,
    maxVoteAmount,
    chains
  };
}

function loadEforestConfig(
  env: Record<string, string | undefined>,
  errors: string[]
): EforestProviderConfig {
  const enabled = readBoolean(env, "EFOREST_PROVIDER_ENABLED", false, errors);
  const apiBaseUrl = readEndpoint(env, "EFOREST_API_BASE_URL", errors);
  const cmsBaseUrl = readEndpoint(env, "EFOREST_CMS_BASE_URL", errors);
  if (enabled && apiBaseUrl === undefined) {
    errors.push("EFOREST_API_BASE_URL is required when EFOREST_PROVIDER_ENABLED=true");
  }

  const chains = loadChains<EforestContracts>(env, "EFOREST", enabled, errors, [
    ["collection", "COLLECTION_CONTRACT"],
    ["multiToken", "MULTITOKEN_CONTRACT"],
    ["market", "MARKET_CONTRACT"]
  ]);
  if (hasEnabledWrite(chains) && cmsBaseUrl === undefined) {
    errors.push("EFOREST_CMS_BASE_URL is required when eForest writes are enabled");
  }
  const maxSupply = readIntegerString(env, "EFOREST_MAX_SUPPLY", "0", errors);
  const maxPaymentBySymbol = readDecimalMap(env, "EFOREST_MAX_PAYMENT_BY_SYMBOL_JSON", errors);
  const allowedSymbolPrefixes = readSymbolList(env, "EFOREST_ALLOWED_SYMBOL_PREFIXES", errors);
  if (hasEnabledWrite(chains)) {
    if (!isPositiveIntegerString(maxSupply)) {
      errors.push("EFOREST_MAX_SUPPLY must be greater than zero when eForest writes are enabled");
    }
    if (Object.keys(maxPaymentBySymbol).length === 0) {
      errors.push(
        "EFOREST_MAX_PAYMENT_BY_SYMBOL_JSON must define at least one positive cap when eForest writes are enabled"
      );
    }
    if (allowedSymbolPrefixes.length === 0) {
      errors.push("EFOREST_ALLOWED_SYMBOL_PREFIXES must contain at least one prefix when eForest writes are enabled");
    }
  }

  return {
    enabled,
    ...(apiBaseUrl === undefined ? {} : { apiBaseUrl }),
    ...(cmsBaseUrl === undefined ? {} : { cmsBaseUrl }),
    quoteTtlMs: readPositiveInteger(env, "EFOREST_QUOTE_TTL_MS", 60_000, errors),
    ...loadCircuitConfig(env, "EFOREST", errors),
    maxMetadataBytes: readPositiveInteger(env, "EFOREST_MAX_METADATA_BYTES", 16_384, errors),
    maxRoyaltyBps: readBasisPoints(env, "EFOREST_MAX_ROYALTY_BPS", 1_000, errors),
    maxSupply,
    maxPaymentBySymbol,
    allowedSymbolPrefixes,
    chains
  };
}

function loadCircuitConfig(
  env: Record<string, string | undefined>,
  prefix: string,
  errors: string[]
): ProviderCircuitConfig {
  return {
    timeoutMs: readPositiveInteger(env, `${prefix}_PROVIDER_TIMEOUT_MS`, 5_000, errors),
    circuitFailureThreshold: readPositiveInteger(
      env,
      `${prefix}_PROVIDER_CIRCUIT_FAILURE_THRESHOLD`,
      3,
      errors
    ),
    circuitOpenMs: readPositiveInteger(env, `${prefix}_PROVIDER_CIRCUIT_OPEN_MS`, 30_000, errors)
  };
}

function loadChains<Contracts extends object>(
  env: Record<string, string | undefined>,
  prefix: string,
  providerEnabled: boolean,
  errors: string[],
  contractFields: readonly (readonly [keyof Contracts, string])[]
): Record<ChainId, DomainChainConfig<Contracts>> {
  return Object.fromEntries(
    chainIds.map((chainId) => {
      const chainSetting = chainId.toUpperCase();
      const writeSetting = `${prefix}_WRITE_ENABLED_${chainSetting}`;
      const writeEnabled = readBoolean(env, writeSetting, false, errors);
      if (writeEnabled && !providerEnabled) {
        errors.push(`${prefix}_PROVIDER_ENABLED must be true when ${writeSetting}=true`);
      }

      const contracts: Partial<Contracts> = {};
      for (const [key, suffix] of contractFields) {
        const setting = `${prefix}_${chainSetting}_${suffix}`;
        const value = readContractAddress(env, setting, chainId, errors);
        if (value !== undefined) {
          contracts[key] = value as Contracts[keyof Contracts];
        } else if (writeEnabled) {
          errors.push(`${setting} is required when ${writeSetting}=true`);
        }
      }

      const chain: DomainChainConfig<Contracts> = { writeEnabled };
      if (Object.keys(contracts).length === contractFields.length) {
        chain.contracts = contracts as Contracts;
      }
      return [chainId, chain] as const;
    })
  ) as Record<ChainId, DomainChainConfig<Contracts>>;
}

function readBoolean(
  env: Record<string, string | undefined>,
  setting: string,
  fallback: boolean,
  errors: string[]
): boolean {
  const value = env[setting]?.trim().toLowerCase();
  if (value === undefined || value.length === 0) {
    return fallback;
  }
  if (value === "true" || value === "1") {
    return true;
  }
  if (value === "false" || value === "0") {
    return false;
  }
  errors.push(`${setting} must be true or false`);
  return fallback;
}

function readEndpoint(
  env: Record<string, string | undefined>,
  setting: string,
  errors: string[]
): string | undefined {
  const value = env[setting]?.trim();
  if (value === undefined || value.length === 0) {
    return undefined;
  }

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    errors.push(`${setting} must be an absolute HTTP(S) URL`);
    return undefined;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    errors.push(`${setting} must use HTTP(S)`);
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    errors.push(`${setting} must not contain URL credentials`);
  }
  if (parsed.search.length > 0 || parsed.hash.length > 0) {
    errors.push(`${setting} must not contain query parameters or fragments`);
  }
  if (errors.some((error) => error.startsWith(setting))) {
    return undefined;
  }
  parsed.pathname = `${parsed.pathname.replace(/\/+$/u, "")}/`;
  return parsed.href;
}

function readPositiveInteger(
  env: Record<string, string | undefined>,
  setting: string,
  fallback: number,
  errors: string[]
): number {
  const value = env[setting]?.trim();
  if (value === undefined || value.length === 0) {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    errors.push(`${setting} must be a positive integer`);
    return fallback;
  }
  return parsed;
}

function readBasisPoints(
  env: Record<string, string | undefined>,
  setting: string,
  fallback: number,
  errors: string[]
): number {
  const value = env[setting]?.trim();
  if (value === undefined || value.length === 0) {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 10_000) {
    errors.push(`${setting} must be between 0 and 10000`);
    return fallback;
  }
  return parsed;
}

function readIntegerString(
  env: Record<string, string | undefined>,
  setting: string,
  fallback: string,
  errors: string[]
): string {
  const value = env[setting]?.trim();
  if (value === undefined || value.length === 0) {
    return fallback;
  }
  if (!integerPattern.test(value)) {
    errors.push(`${setting} must be a non-negative integer string`);
    return fallback;
  }
  return value;
}

function readDecimalMap(
  env: Record<string, string | undefined>,
  setting: string,
  errors: string[]
): Readonly<Record<string, string>> {
  const value = env[setting]?.trim();
  if (value === undefined || value.length === 0) {
    return {};
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    errors.push(`${setting} must be a JSON object`);
    return {};
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    errors.push(`${setting} must be a JSON object`);
    return {};
  }

  const amounts: Record<string, string> = {};
  for (const [symbol, amount] of Object.entries(parsed)) {
    if (!symbolPattern.test(symbol)) {
      errors.push(`${setting} contains invalid token symbol ${symbol}`);
      continue;
    }
    if (typeof amount !== "string" || !decimalPattern.test(amount) || !/[1-9]/u.test(amount)) {
      errors.push(`${setting}.${symbol} must be a positive decimal string`);
      continue;
    }
    amounts[symbol] = amount;
  }
  return amounts;
}

function readAddressList(
  env: Record<string, string | undefined>,
  setting: string,
  errors: string[]
): readonly string[] {
  const values = readList(env[setting]);
  for (const value of values) {
    try {
      parseAelfAddress(value);
    } catch (error) {
      errors.push(`${setting} contains an invalid address: ${error instanceof Error ? error.message : "invalid"}`);
    }
  }
  return uniqueList(values, setting, errors);
}

function readSymbolList(
  env: Record<string, string | undefined>,
  setting: string,
  errors: string[]
): readonly string[] {
  const values = readList(env[setting]);
  const normalizedKeys = values.map((value) => value.toUpperCase());
  if (new Set(normalizedKeys).size !== normalizedKeys.length) {
    errors.push(`${setting} must not contain duplicates`);
  }
  for (const value of values) {
    if (!symbolPattern.test(value)) {
      errors.push(`${setting} contains invalid symbol prefix ${value}`);
    }
  }
  return values;
}

function readList(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function uniqueList(values: readonly string[], setting: string, errors: string[]): readonly string[] {
  if (new Set(values).size !== values.length) {
    errors.push(`${setting} must not contain duplicates`);
  }
  return values;
}

function readContractAddress(
  env: Record<string, string | undefined>,
  setting: string,
  chainId: ChainId,
  errors: string[]
): string | undefined {
  const value = env[setting]?.trim();
  if (value === undefined || value.length === 0) {
    return undefined;
  }
  try {
    return resolveAelfAddressForChain(value, chainId).address;
  } catch (error) {
    errors.push(`${setting}: ${error instanceof Error ? error.message : "invalid aelf address"}`);
    return undefined;
  }
}

function hasEnabledWrite<Contracts>(chains: Record<ChainId, DomainChainConfig<Contracts>>): boolean {
  return chainIds.some((chainId) => chains[chainId].writeEnabled);
}

function isWriteRequested(env: Record<string, string | undefined>, prefix: string): boolean {
  return chainIds.some((chainId) => {
    const value = env[`${prefix}_WRITE_ENABLED_${chainId.toUpperCase()}`]?.trim().toLowerCase();
    return value === "true" || value === "1";
  });
}

function isPositiveIntegerString(value: string): boolean {
  return integerPattern.test(value) && /[1-9]/u.test(value);
}
