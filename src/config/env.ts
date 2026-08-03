import { loadNyxIdIdentityConfig, type NyxIdIdentityConfig } from "../config/identity.js";
import { loadProviderWorkerConfig, type ProviderWorkerConfig } from "../config/provider-worker.js";
import { loadGatewayWriteMode, type GatewayWriteMode } from "../config/write-mode.js";
import { loadGatewayConfig, type GatewayConfig } from "../schemas/common.js";
import { loadEoaRuntimeConfig, type EoaRuntimeConfig } from "./eoa-runtime.js";
import { loadDomainProviderConfig, type DomainProviderConfig } from "./domain-providers.js";
import { loadGatewayPolicyConfig, type GatewayPolicyConfig } from "./policy.js";

export interface RuntimeConfig {
  gateway: GatewayConfig;
  policy: GatewayPolicyConfig;
  eoa: EoaRuntimeConfig;
  identity: NyxIdIdentityConfig;
  providerWorker: ProviderWorkerConfig;
  domainProviders: DomainProviderConfig;
  writeMode: GatewayWriteMode;
}

export function loadRuntimeConfig(input: Record<string, string | undefined> = process.env): RuntimeConfig {
  const gateway = loadGatewayConfig(input);
  const policy = loadGatewayPolicyConfig(input);
  const eoa = loadEoaRuntimeConfig(input);

  assertGatewayBearerToken(gateway, policy);

  const identity = loadNyxIdIdentityConfig(input);
  const providerWorker = loadProviderWorkerConfig(input);
  const domainProviders = loadDomainProviderConfig(input);
  const writeMode = loadGatewayWriteMode(input);

  return {
    gateway,
    policy,
    eoa,
    identity,
    providerWorker,
    domainProviders,
    writeMode
  };
}

function assertGatewayBearerToken(gateway: GatewayConfig, policy: GatewayPolicyConfig): void {
  if (policy.requireGatewayBearerToken && gateway.gatewayBearerToken === undefined) {
    throw new Error("GATEWAY_BEARER_TOKEN is required when Gateway bearer authentication is required");
  }
}
