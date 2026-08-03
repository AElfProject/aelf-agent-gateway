import { z } from "zod";
import {
  AdvancedApprovalPolicyConfigError,
  parseAdvancedApprovalPolicyJson,
  type AdvancedApprovalPolicyConfig
} from "../domain/advanced-approval-policy.js";
import {
  ContractAllowlistPolicyError,
  assertContractAllowlistRequest,
  parseContractAllowlistJson,
  type ContractAllowlistEntry,
  type ContractAllowlistRequest
} from "../domain/contract-allowlist.js";

type PolicyStorageBackend = "sqlite" | "postgres";

export interface GatewayPolicyConfig {
  requireGatewayBearerToken: boolean;
  portkeyCaEnabled: boolean;
  portkeyCaRecoveryEnabled: boolean;
  portkeyCaGuardianMutationEnabled: boolean;
  contractWriteEnabled: boolean;
  contractWriteAllowlist: readonly string[];
  contractAllowlist?: readonly ContractAllowlistEntry[];
  advancedApprovalPolicy?: AdvancedApprovalPolicyConfig;
  storageBackend: PolicyStorageBackend;
}

const policyEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  GATEWAY_REQUIRE_BEARER_TOKEN: z.string().optional(),
  PORTKEY_CA_ENABLED: z.string().optional(),
  PORTKEY_CA_RECOVERY_ENABLED: z.string().optional(),
  PORTKEY_CA_GUARDIAN_MUTATION_ENABLED: z.string().optional(),
  CONTRACT_WRITE_ENABLED: z.string().optional(),
  CONTRACT_WRITE_ALLOWLIST: z.string().default(""),
  CONTRACT_ALLOWLIST_JSON: z.string().default(""),
  GATEWAY_ADVANCED_APPROVAL_POLICY_JSON: z.string().default(""),
  GATEWAY_STORAGE_BACKEND: z.enum(["sqlite", "postgres"]).default("sqlite")
});

export const pinoRedactionPaths = [
  "req.headers.authorization",
  "req.headers.cookie",
  "req.headers['x-nyxid-identity-token']",
  "req.headers['x-nyxid-delegation-token']",
  "headers['x-nyxid-identity-token']",
  "headers['x-nyxid-delegation-token']",
  "headers.authorization",
  "authorization",
  "req.body.verificationCode",
  "req.body.verificationDoc",
  "req.body.verificationDocument",
  "req.body.guardianProof",
  "req.body.guardiansApproved",
  "req.body.signature",
  "body.verificationCode",
  "body.verificationDoc",
  "body.verificationDocument",
  "body.guardianProof",
  "body.guardiansApproved",
  "body.signature",
  "verificationCode",
  "verificationDoc",
  "verificationDocument",
  "guardianProof",
  "guardiansApproved",
  "signature",
  "privateKey",
  "mnemonic",
  "keystore",
  "keystorePassword",
  "rawKeystore",
  "walletPassword",
  "passwordSource",
  "walletDir",
  "walletContextPath",
  "connectionString",
  "postgres.connectionString",
  "postgres.password",
  "storage.postgres.connectionString",
  "storage.postgres.password",
  "database.postgres.connectionString",
  "database.postgres.password",
  "GATEWAY_POSTGRES_CONNECTION_STRING",
  "GATEWAY_POSTGRES_PASSWORD",
  "eoa.keystore.passwordSource",
  "eoa.keystore.walletDir",
  "eoa.keystore.walletContextPath",
  "providerSecret",
  "apiKey",
  "secret",
  "password"
] as const;

export function loadGatewayPolicyConfig(
  input: Record<string, string | undefined> = process.env
): GatewayPolicyConfig {
  const parsed = policyEnvSchema.safeParse(input);

  if (!parsed.success) {
    const reasons = parsed.error.issues
      .map((issue) => {
        const path = issue.path.length > 0 ? issue.path.join(".") : "environment";
        return `${path}: ${issue.message}`;
      })
      .join("; ");

    throw new Error(`Invalid gateway policy configuration: ${reasons}`);
  }

  const advancedApprovalPolicy = parsePolicyAdvancedApprovalPolicy(parsed.data.GATEWAY_ADVANCED_APPROVAL_POLICY_JSON);
  const config: GatewayPolicyConfig = {
    requireGatewayBearerToken:
      parseOptionalBoolean("GATEWAY_REQUIRE_BEARER_TOKEN", parsed.data.GATEWAY_REQUIRE_BEARER_TOKEN) ??
      (parsed.data.NODE_ENV === "production"),
    portkeyCaEnabled: parseBoolean("PORTKEY_CA_ENABLED", parsed.data.PORTKEY_CA_ENABLED, false),
    portkeyCaRecoveryEnabled: parseBoolean(
      "PORTKEY_CA_RECOVERY_ENABLED",
      parsed.data.PORTKEY_CA_RECOVERY_ENABLED,
      false
    ),
    portkeyCaGuardianMutationEnabled: parseBoolean(
      "PORTKEY_CA_GUARDIAN_MUTATION_ENABLED",
      parsed.data.PORTKEY_CA_GUARDIAN_MUTATION_ENABLED,
      false
    ),
    contractWriteEnabled: parseBoolean("CONTRACT_WRITE_ENABLED", parsed.data.CONTRACT_WRITE_ENABLED, false),
    contractWriteAllowlist: parseAllowlist(parsed.data.CONTRACT_WRITE_ALLOWLIST),
    contractAllowlist: parsePolicyContractAllowlist(parsed.data.CONTRACT_ALLOWLIST_JSON),
    storageBackend: parsed.data.GATEWAY_STORAGE_BACKEND
  };

  if (advancedApprovalPolicy !== undefined) {
    config.advancedApprovalPolicy = advancedApprovalPolicy;
  }

  return config;
}

export function assertPolicyContractAllowlistRequest(
  policy: GatewayPolicyConfig,
  input: ContractAllowlistRequest
): ContractAllowlistEntry {
  return assertContractAllowlistRequest(policy.contractAllowlist ?? [], input);
}

// Storage backend credentials are validated by src/db/client.ts. Policy only
// mirrors the selected backend so composed runtime config accepts production mode.
function parseAllowlist(value: string): readonly string[] {
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function parsePolicyContractAllowlist(value: string): readonly ContractAllowlistEntry[] {
  try {
    return parseContractAllowlistJson(value);
  } catch (error) {
    if (error instanceof ContractAllowlistPolicyError) {
      throw new Error(`Invalid gateway policy configuration: CONTRACT_ALLOWLIST_JSON: ${error.message}`);
    }

    throw error;
  }
}

function parsePolicyAdvancedApprovalPolicy(value: string): AdvancedApprovalPolicyConfig | undefined {
  try {
    return parseAdvancedApprovalPolicyJson(value);
  } catch (error) {
    if (error instanceof AdvancedApprovalPolicyConfigError) {
      throw new Error(
        `Invalid gateway policy configuration: GATEWAY_ADVANCED_APPROVAL_POLICY_JSON: ${error.message}`
      );
    }

    throw error;
  }
}

function parseBoolean(name: string, value: string | undefined, defaultValue: boolean): boolean {
  return parseOptionalBoolean(name, value) ?? defaultValue;
}

function parseOptionalBoolean(name: string, value: string | undefined): boolean | undefined {
  if (value === undefined || value.trim().length === 0) {
    return undefined;
  }

  const normalized = value.trim().toLowerCase();
  if (normalized === "true" || normalized === "1") {
    return true;
  }
  if (normalized === "false" || normalized === "0") {
    return false;
  }

  throw new Error(`${name} must be true, false, 1, or 0`);
}
