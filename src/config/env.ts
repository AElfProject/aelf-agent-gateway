import path from "node:path";
import { loadNyxIdIdentityConfig, type NyxIdIdentityConfig } from "../config/identity.js";
import { loadProviderWorkerConfig, type ProviderWorkerConfig } from "../config/provider-worker.js";
import { loadGatewayWriteMode, type GatewayWriteMode } from "../config/write-mode.js";
import { loadGatewayConfig, type GatewayConfig } from "../schemas/common.js";
import { loadEoaRuntimeConfig, type EoaRuntimeConfig } from "./eoa-runtime.js";
import {
  loadDomainProviderConfig,
  loadFixtureOperationFoundationConfig,
  type DomainProviderConfig,
  type FixtureOperationFoundationConfig
} from "./domain-providers.js";
import { loadGatewayPolicyConfig, type GatewayPolicyConfig } from "./policy.js";
import {
  loadApprovalProviderConfig,
  type ApprovalProviderConfig
} from "./approval-provider.js";
import {
  loadTokenBudgetAuthorizationConfig,
  type TokenBudgetAuthorizationConfig
} from "./token-budget-authorization.js";
import {
  loadFixtureFeeFactsConfig,
  type FixtureFeeFactsConfig
} from "./fixture-fee-facts.js";

export interface RuntimeConfig {
  gateway: GatewayConfig;
  policy: GatewayPolicyConfig;
  eoa: EoaRuntimeConfig;
  identity: NyxIdIdentityConfig;
  providerWorker: ProviderWorkerConfig;
  domainProviders: DomainProviderConfig;
  fixtureOperations: FixtureOperationFoundationConfig;
  approval: ApprovalProviderConfig;
  tokenBudgetAuthorization: TokenBudgetAuthorizationConfig;
  fixtureFeeFacts: FixtureFeeFactsConfig;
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
  const fixtureOperations = loadFixtureOperationFoundationConfig(input);
  assertNoApprovalProfileContents(input);
  const approval = loadApprovalProviderConfig(withApprovalProfileDefault(input));
  const tokenBudgetAuthorization = loadTokenBudgetAuthorizationConfig(input);
  const fixtureFeeFacts = loadFixtureFeeFactsConfig(input);
  const writeMode = loadGatewayWriteMode(input);

  return {
    gateway,
    policy,
    eoa,
    identity,
    providerWorker,
    domainProviders,
    fixtureOperations,
    approval,
    tokenBudgetAuthorization,
    fixtureFeeFacts,
    writeMode
  };
}

const forbiddenApprovalProfileInputs = [
  "NYXID_APPROVAL_PROFILE_CONTENT",
  "NYXID_APPROVAL_PROFILE_JSON",
  "NYXID_APPROVAL_TOKEN_FILE_CONTENT"
] as const;

function assertNoApprovalProfileContents(input: Record<string, string | undefined>): void {
  for (const setting of forbiddenApprovalProfileInputs) {
    if (input[setting] !== undefined) {
      throw new Error(`${setting} is forbidden; configure only NYXID_APPROVAL_PROFILE_DIR`);
    }
  }
}

function withApprovalProfileDefault(
  input: Record<string, string | undefined>
): Record<string, string | undefined> {
  const home = input.HOME?.trim();
  if (
    input.NYXID_APPROVAL_PROFILE_DIR === undefined &&
    home !== undefined &&
    path.isAbsolute(home)
  ) {
    return {
      ...input,
      NYXID_APPROVAL_PROFILE_DIR: path.join(home, ".nyxid/profiles/aelf-gateway-approval")
    };
  }
  return input;
}

function assertGatewayBearerToken(gateway: GatewayConfig, policy: GatewayPolicyConfig): void {
  if (policy.requireGatewayBearerToken && gateway.gatewayBearerToken === undefined) {
    throw new Error("GATEWAY_BEARER_TOKEN is required when Gateway bearer authentication is required");
  }
}
