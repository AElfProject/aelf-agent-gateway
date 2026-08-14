import { parseAelfAddress, resolveAelfAddressForChain } from "../domain/address.js";
import type { ChainId } from "../schemas/common.js";
import {
  loadAelfNodeRoutingConfig,
  toStrictChainEndpointIdentity
} from "./provider-endpoints.js";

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

export interface EforestTokenAelfContracts {
  multiToken: string;
  symbolRegister: string;
  tokenAdapter: string;
  proxy: string;
}

export interface EforestTokenTdvvContracts {
  multiToken: string;
  proxy: string;
}

export interface EforestTokenContractSet {
  schemaVersion: 1;
  provider: "eforest";
  providerPackageVersion: "0.4.3";
  apiBaseUrl: string;
  tokenType: "FT";
  paymentSymbol: "ELF";
  quoteTtlMs: number;
  chains: {
    AELF: { rpcUrl: string; contracts: EforestTokenAelfContracts };
    tDVV: { rpcUrl: string; contracts: EforestTokenTdvvContracts };
  };
}

export interface EforestTokenLifecycleConfig {
  quoteEnabled: boolean;
  tokenType: "FT";
  paymentSymbol: "ELF";
  quoteTtlMs: number;
  providerPackageVersion: "0.4.3";
  chains: {
    AELF: DomainChainConfig<EforestTokenAelfContracts>;
    tDVV: DomainChainConfig<EforestTokenTdvvContracts>;
  };
  contractSet?: EforestTokenContractSet;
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
  token?: EforestTokenLifecycleConfig;
}

export interface DomainProviderConfig {
  awaken: AwakenProviderConfig;
  tomorrowDao: TomorrowDaoProviderConfig;
  eforest: EforestProviderConfig;
}

export type LoadedEforestProviderConfig = EforestProviderConfig & {
  token: EforestTokenLifecycleConfig;
};

export type LoadedDomainProviderConfig = Omit<DomainProviderConfig, "eforest"> & {
  eforest: LoadedEforestProviderConfig;
};

export const fixtureFoundationOperations = [
  "DAO_CREATE",
  "NFT_SEED_PAYMENT_APPROVE",
  "TOKEN_SEED_PURCHASE"
] as const;
export type FixtureFoundationOperation = (typeof fixtureFoundationOperations)[number];
export type FixtureAssetType = "FT" | "NFT_COLLECTION";
export type FixtureProviderTokenType = "FT" | "NFT";

export const assetTypeToProviderTokenType = {
  FT: "FT",
  NFT_COLLECTION: "NFT"
} as const satisfies Readonly<Record<FixtureAssetType, FixtureProviderTokenType>>;

export interface FixtureOperationFoundationInput {
  readonly operation: FixtureFoundationOperation;
  readonly assetType?: FixtureAssetType;
  readonly providerTokenType?: FixtureProviderTokenType;
  readonly chainId: ChainId;
  readonly workflowStage: "PREREQUISITE" | "TARGET";
  readonly atomicAmount: string;
  readonly decimals: number;
  readonly allowanceAmount: string;
  readonly maxAmount: string;
  readonly capRaw: string;
}

export interface FixtureOperationFoundationConfig {
  readonly daoCreateWriteEnabled: boolean;
  readonly nftSeedQuoteEnabled: boolean;
  readonly nftSeedWriteEnabled: boolean;
  readonly allowanceMode: "exact";
  readonly capRawByChain: Readonly<Record<ChainId, string>>;
}

const signedInt64Max = 9_223_372_036_854_775_807n;
const fixtureCapMaximums = {
  AELF: 475_000_000n,
  tDVV: 25_000_000n
} as const satisfies Readonly<Record<ChainId, bigint>>;
const fixtureOperationPlacement = {
  DAO_CREATE: { chainId: "tDVV", workflowStage: "TARGET" },
  NFT_SEED_PAYMENT_APPROVE: { chainId: "AELF", workflowStage: "PREREQUISITE" },
  TOKEN_SEED_PURCHASE: { chainId: "AELF", workflowStage: "TARGET" }
} as const satisfies Readonly<Record<
  FixtureFoundationOperation,
  { chainId: ChainId; workflowStage: "PREREQUISITE" | "TARGET" }
>>;

export function assertFixtureOperationFoundation(
  value: unknown
): asserts value is FixtureOperationFoundationInput {
  if (!isPlainRecord(value)) {
    throw new Error("Fixture operation foundation must be a plain object");
  }
  if (!isFixtureFoundationOperation(value.operation)) {
    throw new Error("Unsupported fixture operation");
  }

  const operation = value.operation;
  const hasAssetType = Object.hasOwn(value, "assetType");
  const hasProviderTokenType = Object.hasOwn(value, "providerTokenType");
  const assetKeys = operation === "DAO_CREATE" || (
    operation === "TOKEN_SEED_PURCHASE" && !hasAssetType && !hasProviderTokenType
  )
    ? []
    : ["assetType", "providerTokenType"];
  assertExactFixtureKeys(value, [
    "allowanceAmount",
    "atomicAmount",
    ...assetKeys,
    "capRaw",
    "chainId",
    "decimals",
    "maxAmount",
    "operation",
    "workflowStage"
  ]);

  const placement = fixtureOperationPlacement[operation];
  if (value.chainId !== placement.chainId || value.workflowStage !== placement.workflowStage) {
    throw new Error(
      `${operation} must use ${placement.chainId}/${placement.workflowStage} placement`
    );
  }

  if (
    operation !== "DAO_CREATE" &&
    !(operation === "TOKEN_SEED_PURCHASE" && !hasAssetType && !hasProviderTokenType)
  ) {
    if (
      value.assetType !== "NFT_COLLECTION" ||
      value.providerTokenType !== assetTypeToProviderTokenType.NFT_COLLECTION
    ) {
      throw new Error(
        "NFT collection SEED requires assetType=NFT_COLLECTION and providerTokenType=NFT binding"
      );
    }
  }
  if (
    typeof value.decimals !== "number" ||
    !Number.isInteger(value.decimals) ||
    value.decimals < 0 ||
    value.decimals > 18
  ) {
    throw new Error("Fixture operation decimals must be an integer between 0 and 18");
  }

  const atomicAmount = parseFixtureAtomic("atomicAmount", value.atomicAmount);
  const allowanceAmount = parseFixtureAtomic("allowanceAmount", value.allowanceAmount);
  const maxAmount = parseFixtureAtomic("maxAmount", value.maxAmount);
  const capRaw = parseFixtureAtomic("capRaw", value.capRaw);

  if (operation === "DAO_CREATE") {
    if (atomicAmount !== 0n || allowanceAmount !== 0n || maxAmount !== 0n) {
      throw new Error("DAO_CREATE does not authorize an asset amount or allowance");
    }
    return;
  }

  if (atomicAmount === 0n || maxAmount === 0n) {
    throw new Error(`${operation} atomic amount and maximum must be greater than zero`);
  }
  if (atomicAmount !== maxAmount) {
    throw new Error(`${operation} atomic amount must exactly equal its reviewed maximum`);
  }
  if (operation === "NFT_SEED_PAYMENT_APPROVE") {
    if (allowanceAmount !== atomicAmount) {
      throw new Error("NFT SEED payment allowance must exactly equal the reviewed maximum");
    }
  } else if (allowanceAmount !== 0n) {
    throw new Error("TOKEN_SEED_PURCHASE cannot carry a separate allowance amount");
  }
  if (atomicAmount > capRaw) {
    throw new Error(`${operation} atomic amount must not exceed its chain cap`);
  }
}

export function loadFixtureOperationFoundationConfig(
  env: Record<string, string | undefined> = process.env
): FixtureOperationFoundationConfig {
  const errors: string[] = [];
  const daoCreateWriteEnabled = readFixtureBoolean(
    env,
    "FIXTURE_DAO_CREATE_WRITE_ENABLED",
    errors
  );
  const nftSeedQuoteEnabled = readFixtureBoolean(
    env,
    "FIXTURE_NFT_SEED_QUOTE_ENABLED",
    errors
  );
  const nftSeedWriteEnabled = readFixtureBoolean(
    env,
    "FIXTURE_NFT_SEED_WRITE_ENABLED",
    errors
  );
  const allowanceMode = env.FIXTURE_ALLOWANCE_MODE;
  if (allowanceMode !== undefined && allowanceMode.trim() !== "exact") {
    errors.push("FIXTURE_ALLOWANCE_MODE must be exact");
  }
  const aelfCapRaw = readFixtureCap(
    env,
    "FIXTURE_AELF_CAP_RAW",
    fixtureCapMaximums.AELF,
    errors
  );
  const tdvvCapRaw = readFixtureCap(
    env,
    "FIXTURE_TDVV_CAP_RAW",
    fixtureCapMaximums.tDVV,
    errors
  );

  if (nftSeedWriteEnabled && !nftSeedQuoteEnabled) {
    errors.push(
      "FIXTURE_NFT_SEED_QUOTE_ENABLED must be true when NFT SEED writes are enabled"
    );
  }
  if (nftSeedWriteEnabled && aelfCapRaw === "0") {
    errors.push("FIXTURE_AELF_CAP_RAW must be greater than zero when NFT SEED writes are enabled");
  }
  if (daoCreateWriteEnabled && tdvvCapRaw === "0") {
    errors.push("FIXTURE_TDVV_CAP_RAW must be greater than zero when DAO create writes are enabled");
  }
  if (errors.length > 0) {
    throw new Error(`Invalid fixture operation foundation configuration: ${errors.join("; ")}`);
  }

  return {
    daoCreateWriteEnabled,
    nftSeedQuoteEnabled,
    nftSeedWriteEnabled,
    allowanceMode: "exact",
    capRawByChain: { AELF: aelfCapRaw, tDVV: tdvvCapRaw }
  };
}

export function loadDomainProviderConfig(
  env: Record<string, string | undefined> = process.env
): LoadedDomainProviderConfig {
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
): LoadedEforestProviderConfig {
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

  const token = loadEforestTokenLifecycleConfig(env, enabled, apiBaseUrl, errors);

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
    chains,
    token
  };
}

function loadEforestTokenLifecycleConfig(
  env: Record<string, string | undefined>,
  providerEnabled: boolean,
  apiBaseUrl: string | undefined,
  errors: string[]
): EforestTokenLifecycleConfig {
  const quoteEnabled = readBoolean(env, "EFOREST_TOKEN_QUOTE_ENABLED", false, errors);
  const aelfWriteEnabled = readBoolean(env, "EFOREST_TOKEN_WRITE_ENABLED_AELF", false, errors);
  const tdvvWriteEnabled = readBoolean(env, "EFOREST_TOKEN_WRITE_ENABLED_TDVV", false, errors);
  const writeEnabled = aelfWriteEnabled || tdvvWriteEnabled;
  const active = quoteEnabled || writeEnabled;

  if (active && !providerEnabled) {
    errors.push("EFOREST_PROVIDER_ENABLED must be true when the Token lifecycle is enabled");
  }
  if (quoteEnabled && apiBaseUrl === undefined) {
    errors.push("EFOREST_API_BASE_URL is required when EFOREST_TOKEN_QUOTE_ENABLED=true");
  }
  if (writeEnabled && !quoteEnabled) {
    errors.push("EFOREST_TOKEN_QUOTE_ENABLED must be true when Token writes are enabled");
  }

  const tokenType = readFixedValue(env, "EFOREST_TOKEN_TYPE", "FT", errors);
  const paymentSymbol = readFixedValue(env, "EFOREST_TOKEN_PAYMENT_SYMBOL", "ELF", errors);
  const quoteTtlMs = readIntegerInRange(
    env,
    "EFOREST_TOKEN_QUOTE_TTL_MS",
    60_000,
    1_000,
    300_000,
    errors
  );
  const rpcUrls = active ? loadTokenRpcUrls(env, errors) : undefined;

  const aelfContracts = loadEforestTokenAelfContracts(env, active, errors);
  const tdvvContracts = loadEforestTokenTdvvContracts(env, active, errors);
  const chains: EforestTokenLifecycleConfig["chains"] = {
    AELF: {
      writeEnabled: aelfWriteEnabled,
      ...(aelfContracts === undefined ? {} : { contracts: aelfContracts })
    },
    tDVV: {
      writeEnabled: tdvvWriteEnabled,
      ...(tdvvContracts === undefined ? {} : { contracts: tdvvContracts })
    }
  };

  const contractSet = active && apiBaseUrl !== undefined && rpcUrls !== undefined &&
    aelfContracts !== undefined && tdvvContracts !== undefined
    ? {
        schemaVersion: 1 as const,
        provider: "eforest" as const,
        providerPackageVersion: "0.4.3" as const,
        apiBaseUrl,
        tokenType,
        paymentSymbol,
        quoteTtlMs,
        chains: {
          AELF: { rpcUrl: rpcUrls.AELF, contracts: aelfContracts },
          tDVV: { rpcUrl: rpcUrls.tDVV, contracts: tdvvContracts }
        }
      }
    : undefined;

  return {
    quoteEnabled,
    tokenType,
    paymentSymbol,
    quoteTtlMs,
    providerPackageVersion: "0.4.3",
    chains,
    ...(contractSet === undefined ? {} : { contractSet })
  };
}

function loadTokenRpcUrls(
  env: Record<string, string | undefined>,
  errors: string[]
): Record<ChainId, string> | undefined {
  let identity;
  try {
    identity = toStrictChainEndpointIdentity(loadAelfNodeRoutingConfig(env));
  } catch (error) {
    errors.push(error instanceof Error ? error.message : "Invalid Token chain endpoint configuration");
    return undefined;
  }

  const aelfRpcUrl = identity.rpcUrls.AELF;
  const tdvvRpcUrl = identity.rpcUrls.tDVV;
  if (aelfRpcUrl === undefined) {
    errors.push("AELF_NODE_AELF_RPC_URL is required when the Token lifecycle is enabled");
  }
  if (tdvvRpcUrl === undefined) {
    errors.push("AELF_NODE_TDVV_RPC_URL is required when the Token lifecycle is enabled");
  }
  return aelfRpcUrl === undefined || tdvvRpcUrl === undefined
    ? undefined
    : { AELF: aelfRpcUrl, tDVV: tdvvRpcUrl };
}

function loadEforestTokenAelfContracts(
  env: Record<string, string | undefined>,
  required: boolean,
  errors: string[]
): EforestTokenAelfContracts | undefined {
  const fields = {
    multiToken: readContractAddress(env, "EFOREST_TOKEN_AELF_MULTITOKEN_CONTRACT", "AELF", errors),
    symbolRegister: readContractAddress(env, "EFOREST_TOKEN_AELF_SYMBOL_REGISTER_CONTRACT", "AELF", errors),
    tokenAdapter: readContractAddress(env, "EFOREST_TOKEN_AELF_TOKEN_ADAPTER_CONTRACT", "AELF", errors),
    proxy: readContractAddress(env, "EFOREST_TOKEN_AELF_PROXY_CONTRACT", "AELF", errors)
  };
  if (required) pushMissingContractErrors(fields, "EFOREST_TOKEN_AELF", errors);
  return allDefined(fields) ? fields as EforestTokenAelfContracts : undefined;
}

function loadEforestTokenTdvvContracts(
  env: Record<string, string | undefined>,
  required: boolean,
  errors: string[]
): EforestTokenTdvvContracts | undefined {
  const fields = {
    multiToken: readContractAddress(env, "EFOREST_TOKEN_TDVV_MULTITOKEN_CONTRACT", "tDVV", errors),
    proxy: readContractAddress(env, "EFOREST_TOKEN_TDVV_PROXY_CONTRACT", "tDVV", errors)
  };
  if (required) pushMissingContractErrors(fields, "EFOREST_TOKEN_TDVV", errors);
  return allDefined(fields) ? fields as EforestTokenTdvvContracts : undefined;
}

function pushMissingContractErrors(
  fields: Record<string, string | undefined>,
  prefix: string,
  errors: string[]
): void {
  const suffixByKey: Record<string, string> = {
    multiToken: "MULTITOKEN_CONTRACT",
    symbolRegister: "SYMBOL_REGISTER_CONTRACT",
    tokenAdapter: "TOKEN_ADAPTER_CONTRACT",
    proxy: "PROXY_CONTRACT"
  };
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) errors.push(`${prefix}_${suffixByKey[key]} is required when the Token lifecycle is enabled`);
  }
}

function allDefined<T extends Record<string, string | undefined>>(
  value: T
): value is T & Record<keyof T, string> {
  return Object.values(value).every((entry) => entry !== undefined);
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

function readIntegerInRange(
  env: Record<string, string | undefined>,
  setting: string,
  fallback: number,
  minimum: number,
  maximum: number,
  errors: string[]
): number {
  const value = env[setting]?.trim();
  if (value === undefined || value.length === 0) {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
    errors.push(`${setting} must be between ${minimum} and ${maximum}`);
    return fallback;
  }
  return parsed;
}

function readFixedValue<const Value extends string>(
  env: Record<string, string | undefined>,
  setting: string,
  expected: Value,
  errors: string[]
): Value {
  const value = env[setting]?.trim() || expected;
  if (value !== expected) {
    errors.push(`${setting} must be ${expected}`);
  }
  return expected;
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

function parseFixtureAtomic(field: string, value: unknown): bigint {
  if (typeof value !== "string" || !integerPattern.test(value)) {
    throw new Error(`${field} must be a canonical non-negative atomic integer string`);
  }
  const parsed = BigInt(value);
  if (parsed > signedInt64Max) {
    throw new Error(`${field} must fit signed int64`);
  }
  return parsed;
}

function readFixtureBoolean(
  env: Record<string, string | undefined>,
  setting: string,
  errors: string[]
): boolean {
  const raw = env[setting];
  if (raw === undefined) {
    return false;
  }
  const value = raw.trim().toLowerCase();
  if (value === "true" || value === "1") {
    return true;
  }
  if (value === "false" || value === "0") {
    return false;
  }
  errors.push(`${setting} must be true or false`);
  return false;
}

function readFixtureCap(
  env: Record<string, string | undefined>,
  setting: string,
  maximum: bigint,
  errors: string[]
): string {
  const raw = env[setting];
  if (raw === undefined) {
    return "0";
  }
  const value = raw.trim();
  if (!integerPattern.test(value)) {
    errors.push(`${setting} must be a canonical non-negative atomic integer string`);
    return "0";
  }
  const parsed = BigInt(value);
  if (parsed > signedInt64Max || parsed > maximum) {
    errors.push(`${setting} must not exceed ${maximum.toString()}`);
    return "0";
  }
  return parsed.toString();
}

function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isFixtureFoundationOperation(value: unknown): value is FixtureFoundationOperation {
  return typeof value === "string" &&
    fixtureFoundationOperations.some((operation) => operation === value);
}

function assertExactFixtureKeys(
  value: Readonly<Record<string, unknown>>,
  expectedKeys: readonly string[]
): void {
  const actual = Object.keys(value).sort();
  const expected = [...expectedKeys].sort();
  if (
    actual.length !== expected.length ||
    actual.some((key, index) => key !== expected[index])
  ) {
    throw new Error(`Fixture operation foundation requires exact keys: ${expected.join(", ")}`);
  }
}
