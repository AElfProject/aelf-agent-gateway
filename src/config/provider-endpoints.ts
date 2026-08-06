import type { ChainId } from "../schemas/common.js";

export type AelfNodeRoutingMode = "strict" | "legacy-multi-chain-proxy";

export interface AelfNodeRoutingConfig {
  mode: AelfNodeRoutingMode;
  rpcUrls: Partial<Record<ChainId, string>>;
  legacyProxyUrl?: string;
}

export interface ProviderCircuitConfig {
  timeoutMs: number;
  failureThreshold: number;
  openDurationMs: number;
}

export interface ReadProviderEndpointConfig {
  node: AelfNodeRoutingConfig;
  aelfScanApiBaseUrl?: string;
  portfolioApiBaseUrl?: string;
  circuit: ProviderCircuitConfig;
}

export interface SanitizedChainReadiness {
  mode: AelfNodeRoutingMode;
  chains: Record<ChainId, { configured: boolean; status: "ready" | "degraded" }>;
}

export interface StrictChainEndpointIdentity {
  mode: "strict";
  rpcUrls: Partial<Record<ChainId, string>>;
}

const defaultTimeoutMs = 5_000;
const defaultFailureThreshold = 3;
const defaultOpenDurationMs = 30_000;

export function loadReadProviderEndpointConfig(
  env: Record<string, string | undefined> = process.env
): ReadProviderEndpointConfig {
  const config: ReadProviderEndpointConfig = {
    node: loadAelfNodeRoutingConfig(env),
    circuit: {
      timeoutMs: readPositiveInteger(env.READ_PROVIDER_TIMEOUT_MS ?? env.AELF_NODE_TIMEOUT_MS, defaultTimeoutMs),
      failureThreshold: readPositiveInteger(
        env.READ_PROVIDER_CIRCUIT_FAILURE_THRESHOLD,
        defaultFailureThreshold
      ),
      openDurationMs: readPositiveInteger(env.READ_PROVIDER_CIRCUIT_OPEN_MS, defaultOpenDurationMs)
    }
  };

  const aelfScanApiBaseUrl = normalizeHttpEndpoint(
    env.AELFSCAN_API_BASE_URL ?? env.AELFSCAN_BASE_URL,
    env.AELFSCAN_API_BASE_URL === undefined ? "AELFSCAN_BASE_URL" : "AELFSCAN_API_BASE_URL"
  );
  const portfolioApiBaseUrl = normalizeHttpEndpoint(
    env.PORTKEY_ASSET_API_BASE_URL ?? env.PORTKEY_API_URL,
    env.PORTKEY_ASSET_API_BASE_URL === undefined ? "PORTKEY_API_URL" : "PORTKEY_ASSET_API_BASE_URL"
  );
  if (aelfScanApiBaseUrl !== undefined) {
    config.aelfScanApiBaseUrl = aelfScanApiBaseUrl;
  }
  if (portfolioApiBaseUrl !== undefined) {
    config.portfolioApiBaseUrl = portfolioApiBaseUrl;
  }

  return config;
}

export function loadAelfNodeRoutingConfig(
  env: Record<string, string | undefined> = process.env
): AelfNodeRoutingConfig {
  const legacyMode = isLegacyMultiChainProxyEnabled(env);
  const legacyProxyUrl = normalizeHttpEndpoint(env.AELF_NODE_BASE_URL, "AELF_NODE_BASE_URL");

  if (legacyMode) {
    if (legacyProxyUrl === undefined) {
      throw new Error("AELF_NODE_BASE_URL is required in explicit legacy multi-chain proxy mode");
    }

    return {
      mode: "legacy-multi-chain-proxy",
      rpcUrls: {},
      legacyProxyUrl
    };
  }

  const aelfRpcUrl = normalizeHttpEndpoint(env.AELF_NODE_AELF_RPC_URL, "AELF_NODE_AELF_RPC_URL");
  const tdvvRpcUrl = normalizeHttpEndpoint(env.AELF_NODE_TDVV_RPC_URL, "AELF_NODE_TDVV_RPC_URL");
  assertDistinctOrdinaryRpcUrls(aelfRpcUrl, tdvvRpcUrl);

  const rpcUrls: Partial<Record<ChainId, string>> = {};
  if (aelfRpcUrl !== undefined) {
    rpcUrls.AELF = aelfRpcUrl;
  }
  if (tdvvRpcUrl !== undefined) {
    rpcUrls.tDVV = tdvvRpcUrl;
  }

  return {
    mode: "strict",
    rpcUrls
  };
}

export function createAelfNodeRoutingConfig(input: {
  aelfRpcUrl?: string;
  tdvvRpcUrl?: string;
  baseUrl?: string;
  legacyMultiChainProxyMode?: boolean;
}): AelfNodeRoutingConfig {
  const baseUrl = normalizeHttpEndpoint(input.baseUrl, "baseUrl");
  if (input.legacyMultiChainProxyMode === true) {
    if (baseUrl === undefined) {
      throw new Error("baseUrl is required in explicit legacy multi-chain proxy mode");
    }
    return {
      mode: "legacy-multi-chain-proxy",
      rpcUrls: {},
      legacyProxyUrl: baseUrl
    };
  }

  const aelfRpcUrl = normalizeHttpEndpoint(input.aelfRpcUrl ?? baseUrl, "aelfRpcUrl");
  const tdvvRpcUrl = normalizeHttpEndpoint(input.tdvvRpcUrl, "tdvvRpcUrl");
  assertDistinctOrdinaryRpcUrls(aelfRpcUrl, tdvvRpcUrl);

  const rpcUrls: Partial<Record<ChainId, string>> = {};
  if (aelfRpcUrl !== undefined) {
    rpcUrls.AELF = aelfRpcUrl;
  }
  if (tdvvRpcUrl !== undefined) {
    rpcUrls.tDVV = tdvvRpcUrl;
  }
  return { mode: "strict", rpcUrls };
}

export function resolveAelfNodeRpcUrl(config: AelfNodeRoutingConfig, chainId: ChainId): string | undefined {
  return config.mode === "legacy-multi-chain-proxy" ? config.legacyProxyUrl : config.rpcUrls[chainId];
}

export function toStrictChainEndpointIdentity(config: AelfNodeRoutingConfig): StrictChainEndpointIdentity {
  if (config.mode !== "strict") {
    throw new Error("Token lifecycle requires strict chain-specific RPC routing");
  }
  return {
    mode: "strict",
    rpcUrls: { ...config.rpcUrls }
  };
}

export function toSanitizedChainReadiness(config: AelfNodeRoutingConfig): SanitizedChainReadiness {
  const readinessFor = (chainId: ChainId) => {
    const configured = resolveAelfNodeRpcUrl(config, chainId) !== undefined;
    return {
      configured,
      status: configured ? ("ready" as const) : ("degraded" as const)
    };
  };

  return {
    mode: config.mode === "legacy-multi-chain-proxy" ? "legacy-multi-chain-proxy" : "strict",
    chains: {
      AELF: readinessFor("AELF"),
      tDVV: readinessFor("tDVV")
    }
  };
}

function isLegacyMultiChainProxyEnabled(env: Record<string, string | undefined>): boolean {
  const mode = env.AELF_NODE_ROUTING_MODE?.trim().toLowerCase();
  if (mode !== undefined && mode.length > 0) {
    if (["strict", "chain-specific"].includes(mode)) {
      return false;
    }
    if (["legacy", "legacy-multi-chain-proxy", "legacy_multi_chain_proxy"].includes(mode)) {
      return true;
    }
    throw new Error("AELF_NODE_ROUTING_MODE must be strict or legacy-multi-chain-proxy");
  }

  return readBoolean(
    env.AELF_NODE_LEGACY_MULTI_CHAIN_PROXY ??
      env.AELF_NODE_LEGACY_MULTI_CHAIN_PROXY_ENABLED ??
      env.AELF_NODE_LEGACY_PROXY_MODE,
    false
  );
}

function assertDistinctOrdinaryRpcUrls(aelfRpcUrl: string | undefined, tdvvRpcUrl: string | undefined): void {
  if (aelfRpcUrl !== undefined && tdvvRpcUrl !== undefined && aelfRpcUrl === tdvvRpcUrl) {
    throw new Error("AELF and tDVV ordinary RPC URLs must be distinct");
  }
}

function normalizeHttpEndpoint(value: string | undefined, settingName: string): string | undefined {
  const trimmed = value?.trim();
  if (trimmed === undefined || trimmed.length === 0) {
    return undefined;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`${settingName} must be an absolute HTTP(S) URL`);
  }
  if (!(["http:", "https:"] as const).includes(parsed.protocol as "http:" | "https:")) {
    throw new Error(`${settingName} must use HTTP(S)`);
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new Error(`${settingName} must not contain URL credentials`);
  }
  if (parsed.hash.length > 0) {
    throw new Error(`${settingName} must not contain a URL fragment`);
  }
  if (parsed.search.length > 0) {
    throw new Error(`${settingName} must not contain URL query parameters`);
  }

  parsed.pathname = `${parsed.pathname.replace(/\/+$/u, "")}/`;
  return parsed.href;
}

function readPositiveInteger(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim().length === 0) {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error("Read-provider timeout and circuit settings must be positive integers");
  }
  return parsed;
}

function readBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim().length === 0) {
    return fallback;
  }
  const normalized = value.trim().toLowerCase();
  if (
    ["true", "1", "yes", "on", "enabled", "legacy", "legacy-multi-chain-proxy", "legacy_multi_chain_proxy"].includes(
      normalized
    )
  ) {
    return true;
  }
  if (["false", "0", "no", "off", "disabled"].includes(normalized)) {
    return false;
  }
  throw new Error("Legacy multi-chain proxy setting must be a boolean or enabled/disabled");
}
